import { describe, expect, it } from "vitest";
import { POST_STATUSES } from "../../types";
import { bestFreeHour, campaignProblem, canTake, combinedGrid, duplicateDates, inStock, LOCKED_STATUSES, planWeek, nextStatus, refusal, researchSlot, transitions, type PostEvent } from "../posts";

describe("the post state machine", () => {
  it("follows the lifecycle idea → draft → review → scheduled → publishing → published", () => {
    expect(nextStatus("idea", "save")).toBe("draft");
    expect(nextStatus("draft", "submit")).toBe("review");
    expect(nextStatus("review", "approve")).toBe("scheduled");
    expect(nextStatus("scheduled", "publishStart")).toBe("publishing");
    expect(nextStatus("publishing", "publishOk")).toBe("published");
    expect(nextStatus("publishing", "publishFail")).toBe("failed");
    expect(nextStatus("failed", "hold")).toBe("reconnect");
    expect(nextStatus("reconnect", "release")).toBe("scheduled");
  });

  it("approve, reject and undo only where they make sense", () => {
    expect(nextStatus("review", "reject")).toBe("draft");
    expect(nextStatus("scheduled", "unapprove")).toBe("review");
    for (const s of POST_STATUSES.filter((x) => x !== "review")) {
      expect(canTake(s, "approve"), s).toBe(false);
      expect(canTake(s, "reject"), s).toBe(false);
    }
  });

  it("a post that is going out or out can't be edited, moved or deleted", () => {
    for (const s of LOCKED_STATUSES)
      for (const e of ["save", "submit", "autoApprove", "reschedule", "remove"] as PostEvent[]) expect(nextStatus(s, e), `${s} ${e}`).toBeNull();
    expect(refusal("published", "reschedule")).toBe("This post has already gone out, so it can't move.");
  });

  it("every listed transition lands on a known status and every refusal has a sentence", () => {
    for (const t of transitions()) expect(POST_STATUSES).toContain(t.to);
    for (const s of POST_STATUSES) for (const e of ["save", "approve", "reschedule", "remove"] as PostEvent[]) if (!canTake(s, e)) expect(refusal(s, e)).toMatch(/\.$/);
  });
});

describe("planning helpers", () => {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 18 ? 9 : h === 12 ? 5 : 1)));

  it("planWeek and inStock: unknown stock counts as available, only an explicit 0 is left out", () => {
    const products = [
      { id: "unknown", name: "Unknown", stock: null, promote: true },
      { id: "out", name: "Out", stock: 0, promote: true },
      { id: "in", name: "In", stock: 4, promote: true },
    ];
    const ideas = planWeek({ date: "2026-04-06", weekStart: "monday", now: "2026-04-01T00:00", posts: [], products, grid });
    const used = new Set(ideas.map((i) => i.productId));
    expect(ideas.length).toBeGreaterThan(0);
    expect(used.has("unknown")).toBe(true);
    expect(used.has("out")).toBe(false);
    expect(inStock(["out", "unknown", "in"], products).map((p) => p.id)).toEqual(["unknown", "in"]);
  });

  it("bestFreeHour takes the best hour not taken", () => {
    expect(bestFreeHour(grid, "2026-04-07", [])).toBe(18);
    expect(bestFreeHour(grid, "2026-04-07", [18])).toBe(12);
  });

  it("combinedGrid is the mean of the platform grids (no platform preferred)", () => {
    const a = [[2, 4]];
    const b = [[4, 0]];
    const both = combinedGrid({ facebook: a, instagram: b })!;
    expect(both).toHaveLength(7);
    expect(both[0].slice(0, 2)).toEqual([3, 2]);
    expect(combinedGrid({ facebook: a })).toBe(a);
    expect(combinedGrid({})).toBeUndefined();
  });

  it("researchSlot is never in the past", () => {
    expect(researchSlot("2026-04-06T10:00", 0, grid) > "2026-04-06T10:00").toBe(true);
  });

  it("campaignProblem names the first problem", () => {
    const ok = { type: "Sale" as const, name: "Spring", goal: "", start: "2026-04-10", end: "2026-04-12", productIds: ["p"], platforms: ["facebook" as const] };
    expect(campaignProblem(ok, "2026-04-06", ["facebook"])).toBeNull();
    expect(campaignProblem({ ...ok, name: " " }, "2026-04-06", ["facebook"])).toBe("Give the campaign a name.");
    expect(campaignProblem({ ...ok, start: "2026-04-01" }, "2026-04-06", ["facebook"])).toBe("The campaign can't start in the past.");
    expect(campaignProblem(ok, "2026-04-06", [])).toBe("One of these platforms isn't available yet.");
  });

  it("a duplicate keeps a future start, else starts a week from today, with the same length", () => {
    expect(duplicateDates({ start: "2026-04-10", end: "2026-04-12" }, "2026-04-06")).toEqual({ start: "2026-04-10", end: "2026-04-12" });
    expect(duplicateDates({ start: "2026-04-01", end: "2026-04-03" }, "2026-04-06")).toEqual({ start: "2026-04-13", end: "2026-04-15" });
  });
});
