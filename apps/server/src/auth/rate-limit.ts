export interface RateLimitEntry {
  failures: number;
  blockedUntil: number;
}

export class IpRateLimiter {
  private readonly entries = new Map<string, RateLimitEntry>();
  private readonly maxFailures: number;
  private readonly blockDurationMs: number;
  private readonly now: () => number;

  constructor(options?: {
    maxFailures?: number;
    blockDurationMs?: number;
    now?: () => number;
  }) {
    this.maxFailures = options?.maxFailures ?? 5;
    this.blockDurationMs = options?.blockDurationMs ?? 15 * 60 * 1000;
    this.now = options?.now ?? (() => Date.now());
  }

  isBlocked(ip: string): boolean {
    const entry = this.entries.get(ip);
    if (!entry) return false;
    const current = this.now();
    if (entry.blockedUntil > current) {
      return true;
    }
    if (entry.blockedUntil > 0 && entry.blockedUntil <= current) {
      this.entries.delete(ip);
    }
    return false;
  }

  recordFailure(ip: string): { blocked: boolean; failures: number } {
    const current = this.now();
    const existing = this.entries.get(ip);
    if (existing && existing.blockedUntil > current) {
      return { blocked: true, failures: existing.failures };
    }

    const failures = (existing?.failures ?? 0) + 1;
    const blocked = failures >= this.maxFailures;
    this.entries.set(ip, {
      failures,
      blockedUntil: blocked ? current + this.blockDurationMs : 0,
    });
    return { blocked, failures };
  }

  reset(ip: string): void {
    this.entries.delete(ip);
  }
}
