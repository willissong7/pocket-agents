import crypto from 'node:crypto';

export interface ChallengeRecord {
  challengeId: string;
  deviceId: string;
  nonce: string;
  expiresAt: number;
}

export class ChallengeStore {
  private readonly store = new Map<string, ChallengeRecord>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options?: { ttlMs?: number; now?: () => number }) {
    this.ttlMs = options?.ttlMs ?? 10_000;
    this.now = options?.now ?? (() => Date.now());
  }

  create(deviceId: string): ChallengeRecord {
    this.pruneExpired();
    const challengeId = `ch-${crypto.randomUUID()}`;
    const nonce = crypto.randomBytes(32).toString('base64url');
    const expiresAt = this.now() + this.ttlMs;
    const record: ChallengeRecord = { challengeId, deviceId, nonce, expiresAt };
    this.store.set(challengeId, record);
    return record;
  }

  consume(challengeId: string): ChallengeRecord | null {
    const record = this.store.get(challengeId);
    // Atomic deletion on first read to prevent replay
    this.store.delete(challengeId);
    if (!record) return null;
    if (this.now() > record.expiresAt) return null;
    return record;
  }

  pruneExpired(): void {
    const current = this.now();
    for (const [id, record] of this.store.entries()) {
      if (current > record.expiresAt) {
        this.store.delete(id);
      }
    }
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
