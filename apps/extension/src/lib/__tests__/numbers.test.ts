import { describe, expect, it } from "vitest";
import { countBy, parseCount } from "../numbers";

describe("parseCount", () => {
  it.each([
    ["1,234", 1234],
    ["3,456,789", 3456789],
    ["1.2K", 1200],
    ["12.5k", 12500],
    ["3M", 3_000_000],
    ["1.1B", 1_100_000_000],
    ["42", 42],
    ["1 234", 1234],
    ["0", 0],
  ])("%s → %d", (s, n) => expect(parseCount(s)).toBe(n));
  it("is null without a number", () => {
    expect(parseCount("")).toBeNull();
    expect(parseCount(null)).toBeNull();
    expect(parseCount("no likes yet")).toBeNull();
  });
  it("reads a count out of a sentence", () => {
    expect(countBy("Liked · 1.2K comments · 34 shares", /(\d[\d.,\s]*[KMB]?)\s+comments?\b/i)).toBe(1200);
    expect(countBy("View all 1,024 comments", /view all\s+(\d[\d.,\s]*[KMB]?)\s+comments?\b/i)).toBe(1024);
    expect(countBy("nothing here", /(\d+) shares/)).toBeNull();
  });
});
