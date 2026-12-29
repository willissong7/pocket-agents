import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { SignatureFormat } from '@pocket-agent/shared';

export interface DeviceRecord {
  deviceId: string;
  deviceName: string;
  publicKeySpki: string;
  sigFormat: SignatureFormat;
  fingerprint: string;
  pairedIp?: string;
  lastIp?: string;
  userAgent?: string;
  createdAt: number;
  lastSeenAt: number;
}

export interface DeviceAuditLog {
  id: number;
  deviceId?: string;
  action: 'pair' | 'connect' | 'revoke' | 'panic' | 'auth_fail';
  clientIp?: string;
  detail?: string;
  createdAt: number;
}

interface LegacyDevicesFilePayload {
  version?: number;
  devices?: DeviceRecord[];
}

interface DeviceRow {
  device_id: string;
  device_name: string;
  public_key_spki: string;
  sig_format: string;
  fingerprint: string;
  paired_ip: string | null;
  last_ip: string | null;
  user_agent: string | null;
  created_at: number;
  last_seen_at: number;
}

interface AuditRow {
  id: number;
  device_id: string | null;
  action: string;
  client_ip: string | null;
  detail: string | null;
  created_at: number;
}

export function summarizeUserAgent(rawUa: string | undefined): string | undefined {
  if (!rawUa || !rawUa.trim()) return undefined;
  const ua = rawUa.trim();
  const os = /iPhone|iPad|iOS/i.test(ua)
    ? 'iOS'
    : /Android/i.test(ua)
      ? 'Android'
      : /Macintosh|Mac OS/i.test(ua)
        ? 'macOS'
        : /Windows/i.test(ua)
          ? 'Windows'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Unknown';
  const browser = /HeadlessChrome/i.test(ua)
    ? 'Headless'
    : /Edg\//i.test(ua)
      ? 'Edge'
      : /Chrome\//i.test(ua)
        ? 'Chrome'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : /Firefox\//i.test(ua)
            ? 'Firefox'
            : 'Client';
  return `${os} / ${browser}`;
}

function rowToRecord(row: DeviceRow): DeviceRecord {
  return {
    deviceId: row.device_id,
    deviceName: row.device_name,
    publicKeySpki: row.public_key_spki,
    sigFormat: row.sig_format === 'der' ? 'der' : 'ieee-p1363',
    fingerprint: row.fingerprint,
    pairedIp: row.paired_ip ?? undefined,
    lastIp: row.last_ip ?? undefined,
    userAgent: row.user_agent ?? undefined,
    createdAt: Number(row.created_at),
    lastSeenAt: Number(row.last_seen_at),
  };
}

export class DeviceStore {
  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly legacyJsonPath: string;
  private db: DatabaseSync | null = null;
  private devices = new Map<string, DeviceRecord>();

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.dbPath = path.join(dataDir, 'pocket-agent.db');
    this.legacyJsonPath = path.join(dataDir, 'devices.json');
  }

  get databasePath(): string {
    return this.dbPath;
  }

  private ensureDb(): DatabaseSync {
    if (this.db) return this.db;
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(this.dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS devices (
        device_id       TEXT PRIMARY KEY,
        device_name     TEXT NOT NULL,
        public_key_spki TEXT NOT NULL,
        sig_format      TEXT NOT NULL CHECK (sig_format IN ('ieee-p1363', 'der')),
        fingerprint     TEXT NOT NULL,
        paired_ip       TEXT,
        last_ip         TEXT,
        user_agent      TEXT,
        created_at      INTEGER NOT NULL,
        last_seen_at    INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_devices_last_seen ON devices (last_seen_at DESC);
      CREATE TABLE IF NOT EXISTS device_audit_logs (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id       TEXT,
        action          TEXT NOT NULL,
        client_ip       TEXT,
        detail          TEXT,
        created_at      INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON device_audit_logs (created_at DESC);
    `);
    try {
      fs.chmodSync(this.dbPath, 0o600);
    } catch {
      // ignore chmod issues on non-POSIX filesystems
    }
    this.db = db;
    return db;
  }

  private async migrateLegacyJsonIfNeeded(db: DatabaseSync): Promise<void> {
    if (!fs.existsSync(this.legacyJsonPath)) return;
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM devices').get() as
      | { cnt: number }
      | undefined;
    if ((countRow?.cnt ?? 0) > 0) return;

    try {
      const raw = await fsp.readFile(this.legacyJsonPath, 'utf8');
      const parsed = JSON.parse(raw) as LegacyDevicesFilePayload;
      const list = Array.isArray(parsed.devices) ? parsed.devices : [];
      const insert = db.prepare(`
        INSERT OR IGNORE INTO devices (
          device_id, device_name, public_key_spki, sig_format, fingerprint,
          paired_ip, last_ip, user_agent, created_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const item of list) {
        if (!item?.deviceId || !item.publicKeySpki) continue;
        insert.run(
          item.deviceId,
          item.deviceName ?? 'Pocket-Web',
          item.publicKeySpki,
          item.sigFormat === 'der' ? 'der' : 'ieee-p1363',
          item.fingerprint ?? '',
          item.pairedIp ?? null,
          item.lastIp ?? null,
          item.userAgent ?? null,
          Number(item.createdAt) || Date.now(),
          Number(item.lastSeenAt) || Date.now(),
        );
      }
      await fsp.rename(this.legacyJsonPath, `${this.legacyJsonPath}.migrated.bak`).catch(() => undefined);
    } catch {
      // keep legacy json untouched if unreadable
    }
  }

  private refreshCache(): void {
    const db = this.ensureDb();
    const rows = db
      .prepare('SELECT * FROM devices ORDER BY last_seen_at DESC, created_at DESC')
      .all() as unknown as DeviceRow[];
    this.devices = new Map(rows.map((row) => [row.device_id, rowToRecord(row)]));
  }

  async load(): Promise<void> {
    const db = this.ensureDb();
    await this.migrateLegacyJsonIfNeeded(db);
    this.refreshCache();
  }

  recordAudit(
    action: DeviceAuditLog['action'],
    opts?: { deviceId?: string; clientIp?: string; detail?: string },
  ): void {
    try {
      const db = this.ensureDb();
      db.prepare(
        'INSERT INTO device_audit_logs (device_id, action, client_ip, detail, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run(
        opts?.deviceId ?? null,
        action,
        opts?.clientIp ?? null,
        opts?.detail ?? null,
        Date.now(),
      );
    } catch {
      // audit logging must never crash auth path
    }
  }

  listAuditLogs(limit = 30): DeviceAuditLog[] {
    const db = this.ensureDb();
    const rows = db
      .prepare('SELECT * FROM device_audit_logs ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(limit) as unknown as AuditRow[];
    return rows.map((row) => ({
      id: Number(row.id),
      deviceId: row.device_id ?? undefined,
      action: (row.action as DeviceAuditLog['action']) ?? 'connect',
      clientIp: row.client_ip ?? undefined,
      detail: row.detail ?? undefined,
      createdAt: Number(row.created_at),
    }));
  }

  async addDevice(input: {
    deviceName: string;
    publicKeySpki: string;
    sigFormat: SignatureFormat;
    fingerprint: string;
    pairedIp?: string;
    userAgent?: string;
  }): Promise<DeviceRecord> {
    const db = this.ensureDb();
    const now = Date.now();
    const record: DeviceRecord = {
      deviceId: `dev-${crypto.randomBytes(4).toString('hex')}`,
      deviceName: input.deviceName,
      publicKeySpki: input.publicKeySpki,
      sigFormat: input.sigFormat,
      fingerprint: input.fingerprint,
      pairedIp: input.pairedIp,
      lastIp: input.pairedIp,
      userAgent: input.userAgent,
      createdAt: now,
      lastSeenAt: now,
    };

    db.prepare(`
      INSERT INTO devices (
        device_id, device_name, public_key_spki, sig_format, fingerprint,
        paired_ip, last_ip, user_agent, created_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.deviceId,
      record.deviceName,
      record.publicKeySpki,
      record.sigFormat,
      record.fingerprint,
      record.pairedIp ?? null,
      record.lastIp ?? null,
      record.userAgent ?? null,
      record.createdAt,
      record.lastSeenAt,
    );

    this.devices.set(record.deviceId, record);
    this.recordAudit('pair', {
      deviceId: record.deviceId,
      clientIp: record.pairedIp,
      detail: record.deviceName,
    });
    return record;
  }

  getDevice(deviceId: string): DeviceRecord | undefined {
    return this.devices.get(deviceId);
  }

  listDevices(): DeviceRecord[] {
    return Array.from(this.devices.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  async touch(deviceId: string, lastIp?: string): Promise<void> {
    const device = this.devices.get(deviceId);
    if (!device) return;
    const now = Date.now();
    const nextIp = lastIp || device.lastIp;
    device.lastSeenAt = now;
    if (nextIp) device.lastIp = nextIp;

    const db = this.ensureDb();
    db.prepare('UPDATE devices SET last_seen_at = ?, last_ip = ? WHERE device_id = ?').run(
      now,
      nextIp ?? null,
      deviceId,
    );
    this.recordAudit('connect', { deviceId, clientIp: nextIp });
  }

  async revokeDevice(deviceId: string, detail?: string): Promise<boolean> {
    const db = this.ensureDb();
    const result = db.prepare('DELETE FROM devices WHERE device_id = ?').run(deviceId);
    const removed = Number(result.changes) > 0;
    this.devices.delete(deviceId);
    if (removed) {
      this.recordAudit('revoke', { deviceId, detail });
    }
    return removed;
  }

  async revokeDevices(deviceIds: string[], detail?: string): Promise<string[]> {
    const uniqueIds = Array.from(new Set(deviceIds.filter(Boolean)));
    if (uniqueIds.length === 0) return [];
    const db = this.ensureDb();
    const stmt = db.prepare('DELETE FROM devices WHERE device_id = ?');
    const removed: string[] = [];
    for (const id of uniqueIds) {
      const res = stmt.run(id);
      if (Number(res.changes) > 0) {
        removed.push(id);
        this.devices.delete(id);
        this.recordAudit('revoke', { deviceId: id, detail });
      }
    }
    return removed;
  }

  async pruneInactive(days: number): Promise<string[]> {
    const cutoff = Date.now() - Math.max(0, days) * 24 * 60 * 60 * 1000;
    const db = this.ensureDb();
    const rows = db
      .prepare('SELECT device_id FROM devices WHERE last_seen_at < ?')
      .all(cutoff) as unknown as Array<{ device_id: string }>;
    const ids = rows.map((r) => r.device_id);
    if (ids.length === 0) return [];
    return this.revokeDevices(ids, `prune_inactive_${days}d`);
  }

  async clearAll(): Promise<number> {
    const db = this.ensureDb();
    const result = db.prepare('DELETE FROM devices').run();
    const count = Number(result.changes);
    this.devices.clear();
    this.recordAudit('panic', { detail: `cleared=${count}` });
    return count;
  }

  close(): void {
    if (!this.db) return;
    try {
      this.db.close();
    } catch {
      // ignore close errors
    }
    this.db = null;
  }
}
