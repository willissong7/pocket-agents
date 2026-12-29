import crypto from 'node:crypto';
import type {
  PairAccessMode,
  PairApprovalStatus,
  PairClientInfo,
  PairStatusResponse,
  SignatureFormat,
} from '@pocket-agent/shared';

export interface PendingPairRecord {
  requestId: string;
  requestSecret: string;
  deviceName: string;
  publicKeySpki: string;
  sigFormat: SignatureFormat;
  fingerprint: string;
  pairedIp: string;
  userAgent?: string;
  clientInfo?: PairClientInfo;
  accessMode: PairAccessMode;
  replaceDeviceId?: string;
  status: PairApprovalStatus;
  deviceId?: string;
  createdAt: number;
  expiresAt: number;
  decidedAt?: number;
}

export interface PendingPairSummary {
  requestId: string;
  deviceName: string;
  fingerprint: string;
  pairedIp: string;
  userAgent?: string;
  clientInfo?: PairClientInfo;
  accessMode: PairAccessMode;
  createdAt: number;
  expiresAt: number;
}

export interface CreatePendingPairInput {
  deviceName: string;
  publicKeySpki: string;
  sigFormat: SignatureFormat;
  fingerprint: string;
  pairedIp: string;
  userAgent?: string;
  clientInfo?: PairClientInfo;
  accessMode: PairAccessMode;
  replaceDeviceId?: string;
}

export type ApproveDecisionResult =
  | { ok: true; deviceId: string; fingerprint: string; deviceName: string }
  | { ok: false; error: string };

export type RejectDecisionResult =
  | { ok: true; fingerprint: string; deviceName: string }
  | { ok: false; error: string };

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * 内存级首次配对人工审批队列（60 秒超时自动作废，未审批通过前严禁落库 devices 表）。
 * 所有审批指令只能经由本机 0o600 权限的 Unix Socket (admin.sock) 触发。
 */
export class PairApprovalStore {
  private readonly records = new Map<string, PendingPairRecord>();
  private readonly ttlMs: number;
  private readonly retainDecidedMs: number;
  private readonly now: () => number;

  constructor(options?: {
    ttlMs?: number;
    retainDecidedMs?: number;
    now?: () => number;
  }) {
    this.ttlMs = options?.ttlMs ?? 60_000;
    this.retainDecidedMs = options?.retainDecidedMs ?? 60_000;
    this.now = options?.now ?? (() => Date.now());
  }

  private prune(): void {
    const current = this.now();
    for (const [id, rec] of this.records.entries()) {
      if (rec.status === 'pending_approval' && current > rec.expiresAt) {
        rec.status = 'expired';
        rec.publicKeySpki = '';
        rec.decidedAt = current;
      }
      if (rec.status !== 'pending_approval') {
        const settledAt = rec.decidedAt ?? rec.expiresAt;
        if (current - settledAt > this.retainDecidedMs) {
          this.records.delete(id);
        }
      }
    }
  }

  create(input: CreatePendingPairInput): PendingPairRecord {
    this.prune();
    const current = this.now();
    const record: PendingPairRecord = {
      requestId: `req_${crypto.randomBytes(8).toString('hex')}`,
      requestSecret: crypto.randomBytes(24).toString('base64url'),
      deviceName: input.deviceName,
      publicKeySpki: input.publicKeySpki,
      sigFormat: input.sigFormat,
      fingerprint: input.fingerprint,
      pairedIp: input.pairedIp,
      userAgent: input.userAgent,
      clientInfo: input.clientInfo,
      accessMode: input.accessMode,
      replaceDeviceId: input.replaceDeviceId,
      status: 'pending_approval',
      createdAt: current,
      expiresAt: current + this.ttlMs,
    };
    this.records.set(record.requestId, record);
    return record;
  }

  getStatus(requestId: string, requestSecret: string): PairStatusResponse | null {
    this.prune();
    const rec = this.records.get(requestId);
    if (!rec || !requestSecret || !safeEqual(rec.requestSecret, requestSecret)) {
      return null;
    }

    if (rec.status === 'approved') {
      return {
        status: 'approved',
        deviceId: rec.deviceId,
        fingerprint: rec.fingerprint,
      };
    }

    if (rec.status === 'pending_approval') {
      return {
        status: 'pending_approval',
        fingerprint: rec.fingerprint,
        expiresAt: rec.expiresAt,
      };
    }

    return {
      status: rec.status,
      fingerprint: rec.fingerprint,
    };
  }

  listPending(): PendingPairSummary[] {
    this.prune();
    const pending: PendingPairSummary[] = [];
    for (const rec of this.records.values()) {
      if (rec.status !== 'pending_approval') continue;
      pending.push({
        requestId: rec.requestId,
        deviceName: rec.deviceName,
        fingerprint: rec.fingerprint,
        pairedIp: rec.pairedIp,
        userAgent: rec.userAgent,
        clientInfo: rec.clientInfo,
        accessMode: rec.accessMode,
        createdAt: rec.createdAt,
        expiresAt: rec.expiresAt,
      });
    }
    return pending.sort((a, b) => a.createdAt - b.createdAt);
  }

  async approve(
    requestId: string,
    persistDevice: (record: PendingPairRecord) => Promise<{ deviceId: string }>,
  ): Promise<ApproveDecisionResult> {
    this.prune();
    const rec = this.records.get(requestId);
    if (!rec) {
      return { ok: false, error: '配对申请不存在或已失效' };
    }
    if (rec.status !== 'pending_approval') {
      return { ok: false, error: `配对申请已结束（当前状态: ${rec.status}）` };
    }

    const persisted = await persistDevice(rec);
    rec.status = 'approved';
    rec.deviceId = persisted.deviceId;
    rec.publicKeySpki = '';
    rec.decidedAt = this.now();

    return {
      ok: true,
      deviceId: persisted.deviceId,
      fingerprint: rec.fingerprint,
      deviceName: rec.deviceName,
    };
  }

  reject(requestId: string): RejectDecisionResult {
    this.prune();
    const rec = this.records.get(requestId);
    if (!rec) {
      return { ok: false, error: '配对申请不存在或已失效' };
    }
    if (rec.status !== 'pending_approval') {
      return { ok: false, error: `配对申请已结束（当前状态: ${rec.status}）` };
    }

    rec.status = 'rejected';
    rec.publicKeySpki = '';
    rec.decidedAt = this.now();

    return {
      ok: true,
      fingerprint: rec.fingerprint,
      deviceName: rec.deviceName,
    };
  }

  cancelAllPending(): number {
    this.prune();
    const current = this.now();
    let count = 0;
    for (const rec of this.records.values()) {
      if (rec.status === 'pending_approval') {
        rec.status = 'rejected';
        rec.publicKeySpki = '';
        rec.decidedAt = current;
        count += 1;
      }
    }
    return count;
  }
}
