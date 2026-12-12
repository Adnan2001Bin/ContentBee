import { describe, expect, it } from "vitest";
import { createClock, FakeClock, parseDuration, systemClock } from "./clock";

describe("clock", () => {
  it("parses durations", () => {
    expect(parseDuration("90s")).toBe(90_000);
    expect(parseDuration("2h")).toBe(7_200_000);
    expect(parseDuration("1d")).toBe(86_400_000);
    expect(parseDuration(250)).toBe(250);
    expect(() => parseDuration("soon")).toThrow();
  });

  it("FakeClock is frozen until ticked", () => {
    const c = new FakeClock("2026-04-06T10:00:00Z");
    expect(c.now().toISOString()).toBe("2026-04-06T10:00:00.000Z");
    expect(c.now().getTime()).toBe(c.now().getTime());
    c.tick("2h");
    expect(c.now().toISOString()).toBe("2026-04-06T12:00:00.000Z");
    c.set("2027-01-01T00:00:00Z");
    expect(c.now().getUTCFullYear()).toBe(2027);
  });

  it("createClock pins when asked and is real otherwise", () => {
    expect(createClock()).toBe(systemClock);
    expect(createClock("2026-04-06T10:00:00Z").now().toISOString()).toBe("2026-04-06T10:00:00.000Z");
  });
});
