import { describe, expect, it } from "vitest";
import { FakeClock } from "./clock";
import { UUID_RE, uuidv7 } from "./ids";

describe("uuidv7", () => {
  it("has the version 7 and variant bits", () => {
    const id = uuidv7();
    expect(id).toMatch(UUID_RE);
    expect(id[14]).toBe("7");
    expect("89ab").toContain(id[19]);
  });

  it("encodes the clock time in the first 48 bits", () => {
    const clock = new FakeClock("2030-01-01T00:00:00Z");
    const id = uuidv7(clock);
    const ms = parseInt(id.replace(/-/g, "").slice(0, 12), 16);
    expect(ms).toBeGreaterThanOrEqual(clock.now().getTime());
  });

  it("is unique and sortable, even within one millisecond", () => {
    const clock = new FakeClock("2031-01-01T00:00:00Z");
    const ids = Array.from({ length: 500 }, () => uuidv7(clock));
    expect(new Set(ids).size).toBe(500);
    expect([...ids].sort()).toEqual(ids);
  });
});
