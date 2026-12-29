import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface ActivePairing {
  codeHash: string;
  expiresAt: number;
  attemptsLeft: number;
}

export interface GeneratedPairing {
  pairingCode: string;
  expiresAt: number;
}

function hashCode(code: string): string {
  return crypto.createHash('sha256').update(code, 'utf8').digest('hex');
}

export class PairingManager {
  private active: ActivePairing | null = null;
  private readonly ttlMs: number;
  private readonly maxAttempts: number;
  private readonly pendingFilePath?: string;
  private readonly now: () => number;

  constructor(options?: {
    ttlMs?: number;
    maxAttempts?: number;
    dataDir?: string;
    now?: () => number;
  }) {
    this.ttlMs = options?.ttlMs ?? 120_000;
    this.maxAttempts = options?.maxAttempts ?? 3;
    this.pendingFilePath = options?.dataDir
      ? path.join(options.dataDir, 'pending-pair.json')
      : undefined;
    this.now = options?.now ?? (() => Date.now());
  }

  async create(persistToDisk = false): Promise<GeneratedPairing> {
    const pairingCode = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = this.now() + this.ttlMs;
    this.active = {
      codeHash: hashCode(pairingCode),
      expiresAt,
      attemptsLeft: this.maxAttempts,
    };

    if (persistToDisk && this.pendingFilePath) {
      await fs.mkdir(path.dirname(this.pendingFilePath), { recursive: true, mode: 0o700 });
      await fs.writeFile(this.pendingFilePath, JSON.stringify(this.active), { mode: 0o600 });
    }

    return { pairingCode, expiresAt };
  }

  private async loadFromDiskIfEmpty(): Promise<void> {
    if (this.active || !this.pendingFilePath) return;
    try {
      const raw = await fs.readFile(this.pendingFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ActivePairing>;
      if (
        typeof parsed.codeHash === 'string' &&
        typeof parsed.expiresAt === 'number' &&
        typeof parsed.attemptsLeft === 'number'
      ) {
        this.active = {
          codeHash: parsed.codeHash,
          expiresAt: parsed.expiresAt,
          attemptsLeft: parsed.attemptsLeft,
        };
      }
    } catch {
      // Ignore missing or malformed pending file
    }
  }

  private async clearPending(): Promise<void> {
    this.active = null;
    if (this.pendingFilePath) {
      await fs.rm(this.pendingFilePath, { force: true });
    }
  }

  private async syncDisk(): Promise<void> {
    if (!this.pendingFilePath) return;
    if (!this.active) {
      await fs.rm(this.pendingFilePath, { force: true });
      return;
    }
    try {
      await fs.access(this.pendingFilePath);
      await fs.writeFile(this.pendingFilePath, JSON.stringify(this.active), { mode: 0o600 });
    } catch {
      // File did not exist (in-memory only), nothing to update
    }
  }

  async verifyAndConsume(code: string): Promise<{ ok: boolean; reason?: string }> {
    await this.loadFromDiskIfEmpty();

    if (!this.active) {
      return { ok: false, reason: 'no_active_pairing' };
    }

    if (this.now() > this.active.expiresAt) {
      await this.clearPending();
      return { ok: false, reason: 'pairing_expired' };
    }

    if (!/^\d{6}$/.test(code)) {
      this.active.attemptsLeft -= 1;
      if (this.active.attemptsLeft <= 0) {
        await this.clearPending();
      } else {
        await this.syncDisk();
      }
      return { ok: false, reason: 'invalid_format' };
    }

    const expected = Buffer.from(this.active.codeHash, 'hex');
    const actual = Buffer.from(hashCode(code), 'hex');
    const matched =
      expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

    if (!matched) {
      this.active.attemptsLeft -= 1;
      if (this.active.attemptsLeft <= 0) {
        await this.clearPending();
        return { ok: false, reason: 'max_attempts_exceeded' };
      }
      await this.syncDisk();
      return { ok: false, reason: 'invalid_code' };
    }

    await this.clearPending();
    return { ok: true };
  }

  async cancel(): Promise<boolean> {
    await this.loadFromDiskIfEmpty();
    const hadActive = Boolean(this.active && this.now() <= this.active.expiresAt);
    await this.clearPending();
    return hadActive;
  }

  getStatus(): { active: boolean; expiresAt?: number; attemptsLeft?: number } {
    if (!this.active || this.now() > this.active.expiresAt) {
      return { active: false };
    }
    return {
      active: true,
      expiresAt: this.active.expiresAt,
      attemptsLeft: this.active.attemptsLeft,
    };
  }
}
