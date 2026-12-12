/* Everything reads time from an injected Clock (specs/backend/architecture.md §4). */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

const UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** "90s", "2h", "1d", "500ms" or a number of milliseconds. */
export function parseDuration(d: string | number): number {
  if (typeof d === "number") return d;
  const m = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/.exec(d.trim());
  if (!m) throw new Error(`Bad duration "${d}" (use e.g. 90s, 2h, 1d)`);
  return Math.round(Number(m[1]) * UNITS[m[2]]);
}

/** A clock you control: frozen until you tick or set it. Used by tests, e2e and the pinned demo clock. */
export class FakeClock implements Clock {
  private ms: number;
  constructor(start: string | Date | number = "2026-04-06T10:00:00-05:00") {
    this.ms = new Date(start).getTime();
    if (Number.isNaN(this.ms)) throw new Error("FakeClock: bad start time");
  }
  now(): Date {
    return new Date(this.ms);
  }
  tick(d: string | number): this {
    this.ms += parseDuration(d);
    return this;
  }
  set(t: string | Date | number): this {
    this.ms = new Date(t).getTime();
    return this;
  }
}

/** The real clock, or a frozen one when `pinned` is set (config already refuses that in production). */
export function createClock(pinned?: string): Clock {
  return pinned ? new FakeClock(pinned) : systemClock;
}
