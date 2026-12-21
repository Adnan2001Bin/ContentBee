import { describe, expect, it } from "vitest";
import { BACKOFF, backoffMs } from "../backoff";

describe("backoffMs", () => {
  it("grows exponentially from 1 s and stays within half..full of the step", () => {
    expect(backoffMs(0, () => 0)).toBe(500);
    expect(backoffMs(0, () => 1)).toBe(1000);
    expect(backoffMs(3, () => 1)).toBe(8000);
    expect(backoffMs(3, () => 0)).toBe(4000);
  });
  it("is capped at 60 s, also for huge attempt numbers", () => {
    expect(backoffMs(10, () => 1)).toBe(BACKOFF.capMs);
    expect(backoffMs(1000, () => 1)).toBe(BACKOFF.capMs);
    expect(backoffMs(1000, () => 0)).toBe(BACKOFF.capMs / 2);
  });
  it("adds jitter", () => {
    const seen = new Set(Array.from({ length: 20 }, () => backoffMs(4)));
    expect(seen.size).toBeGreaterThan(1);
  });
});
