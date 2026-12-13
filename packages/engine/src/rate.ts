/* The platform rate gate (jobs.md §5 "Rate limits"). When a platform says "slow down" (its usage headers or a rate-limit
   error), the adapter answers `code: "rate_limited"` with how long to wait (`retryAfterMs`, read from the headers).
   The engine closes the gate for that account (or for the whole app when the platform limits the app) and every job
   for it waits, without using a try, until the gate opens. Shared by all workers through Redis. */
import type { Redis } from "ioredis";

export interface RateGate {
  /** How long the key is still closed (0 = open). */
  waitMs(key: string): Promise<number>;
  /** Closes the key for `ms` (a longer close already in place is kept). */
  close(key: string, ms: number): Promise<void>;
}

/** The keys a job checks: its account and its platform's whole app. */
export const rateKeys = (platform: string, accountId: string) => [`${platform}:acct:${accountId}`, `${platform}:app`];

export class MemoryRateGate implements RateGate {
  private until = new Map<string, number>();
  constructor(private readonly now: () => number = () => Date.now()) {}
  async waitMs(key: string) {
    return Math.max(0, (this.until.get(key) ?? 0) - this.now());
  }
  async close(key: string, ms: number) {
    const at = this.now() + ms;
    if ((this.until.get(key) ?? 0) < at) this.until.set(key, at);
  }
}

export class RedisRateGate implements RateGate {
  constructor(private readonly redis: Redis, private readonly prefix = "cb:rate:") {}
  async waitMs(key: string) {
    const ttl = await this.redis.pttl(this.prefix + key);
    return ttl > 0 ? ttl : 0;
  }
  async close(key: string, ms: number) {
    const k = this.prefix + key;
    const ttl = await this.redis.pttl(k);
    if (ttl < ms) await this.redis.set(k, "1", "PX", Math.max(1, Math.round(ms)));
  }
}
