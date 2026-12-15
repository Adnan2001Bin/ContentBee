/* "Writing… 40%" while the text engine writes (A2 browser-test fix): the job's report or a slow creep by time,
   whichever is more, never 100% before the post is back. */
import { describe, expect, it } from "vitest";
import { writingLabel, writingPct } from "../writing";

describe("write progress", () => {
  it("starts above zero and creeps by time towards 90% while the job is quiet", () => {
    expect(writingPct(0, 0)).toBe(5);
    expect(writingPct(0, 9_000, 18_000)).toBe(45);
    expect(writingPct(0, 60_000, 18_000)).toBe(90);
  });
  it("a later job report wins, and it never shows 100% before the post is back", () => {
    expect(writingPct(80, 1_000)).toBe(80);
    expect(writingPct(100, 1_000)).toBe(95);
  });
  it("the button label", () => {
    expect(writingLabel(45)).toBe("Writing… 45%");
  });
});
