/* (V1, 2026-12-20) Plans count posts, AI images, workspaces and seats: no video quota (ContentBee doesn't make videos).
   Prices are unchanged, and every plan says the owner's own product videos are posted. */
import { describe, expect, it } from "vitest";
import { plans, usage } from "../fixtures";
import { PlanSchema } from "../contract/schemas";

describe("plans without a video quota", () => {
  it("keeps the prices and has no video (or AI images) field", () => {
    expect(plans.map((p) => [p.id, p.month, p.year])).toEqual([["starter", 19, 190], ["growth", 49, 490], ["agency", 129, 1290]]);
    for (const p of plans) {
      expect(Object.keys(p)).not.toContain("video");
      // (B11a) no "AI images" limit; the plan's gates instead
      expect(Object.keys(p)).toEqual(expect.arrayContaining(["posts", "workspaces", "seats", "gates"]));
      expect(Object.keys(p)).not.toContain("images");
      expect(PlanSchema.strict().parse(p)).toEqual(p);
    }
  });
  it("every plan lists posting the owner's own videos, in words with no country or currency", () => {
    for (const p of plans) expect(p.features).toContain("Your own photos and videos, posted as uploaded");
  });
  it("usage has no video credits", () => {
    expect(usage.map((u) => u.key)).not.toContainEqual(expect.stringMatching(/video/i));
  });
});
