/* Reconnect waits: exponential from 1 s, capped at 60 s, with "full jitter" so many browsers don't reconnect together
   after a server restart. `random` is injectable for tests. */
export const BACKOFF = { baseMs: 1_000, capMs: 60_000 } as const;

/** The wait before reconnect attempt `attempt` (0 = the first retry). Between baseMs/2 and the cap. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const exp = Math.min(BACKOFF.capMs, BACKOFF.baseMs * 2 ** Math.max(0, Math.min(attempt, 16)));
  const half = exp / 2;
  return Math.round(half + random() * half);
}
