import { describe, expect, it } from "vitest";
import { CATEGORY_PRESENTATIONS, pickPresentation, PRESENTATION_LIMITS, presentationValid, type PresentationContext } from "../presentation";

const ctx = (o: Partial<PresentationContext> = {}): PresentationContext => ({ maskOk: true, productPx: 1200, sharpness: 0.4, view: "eye", bestScene: null, sceneMin: 0.62, flat: false, ...o });

describe("presentation type (A7.5): AI suggests, code decides", () => {
  it("validation: on_model is never possible now; studio/lifestyle/flat lay need a clean cut-out; a close-up needs a large, sharp product; full photo always", () => {
    expect(presentationValid("on_model", ctx()).ok).toBe(false);
    expect(presentationValid("studio", ctx({ maskOk: false })).ok).toBe(false);
    expect(presentationValid("lifestyle", ctx({ maskOk: false })).ok).toBe(false);
    expect(presentationValid("closeup", ctx({ productPx: PRESENTATION_LIMITS.closeupPx - 1 })).ok).toBe(false);
    expect(presentationValid("closeup", ctx({ sharpness: 0.1 })).ok).toBe(false);
    expect(presentationValid("closeup", ctx()).ok).toBe(true);
    // a tight crop needs the product's own box (a clean cut-out) and room to crop
    expect(presentationValid("closeup", ctx({ maskOk: false })).why).toMatch(/cut-out isn't clean/);
    expect(presentationValid("closeup", ctx({ boxMax: 0.9 })).why).toMatch(/already fills 90 %/);
    expect(presentationValid("closeup", ctx({ boxMax: 0.5 })).ok).toBe(true);
    expect(presentationValid("flat_lay", ctx()).ok).toBe(false);
    expect(presentationValid("flat_lay", ctx({ view: "top" })).ok).toBe(true);
    expect(presentationValid("flat_lay", ctx({ flat: true })).ok).toBe(true);
    expect(presentationValid("full_photo", ctx({ maskOk: false, productPx: 10, sharpness: 0 })).ok).toBe(true);
  });
  it("valid vision suggestions are used (best first); invalid ones are dropped with the reason", () => {
    const p = pickPresentation({ suggestions: [{ type: "on_model", reason: "worn" }, { type: "closeup", reason: "the dial" }, { type: "studio", reason: "clean" }], category: "fashion", ctx: ctx(), seed: 1, recent: [] });
    expect(p.source).toBe("vision");
    expect(p.options).toEqual(["closeup", "studio"]);
    expect(p.type).not.toBe("on_model");
    expect(p.why.join(" ")).toMatch(/on_model.*later chunk/);
  });
  it("AI off or no usable suggestion: the category's rule table, still validated", () => {
    const p = pickPresentation({ suggestions: null, category: "home", ctx: ctx(), seed: 5, recent: [] });
    expect(p.source).toBe("rules");
    expect(CATEGORY_PRESENTATIONS.home).toContain(p.type);
    const poor = pickPresentation({ suggestions: [{ type: "studio", reason: "x" }], category: "beauty", ctx: ctx({ maskOk: false, productPx: 100 }), seed: 5, recent: [] });
    expect(poor.type).toBe("full_photo");
    const unknown = pickPresentation({ suggestions: [], category: "something-else", ctx: ctx(), seed: 2, recent: [] });
    expect(CATEGORY_PRESENTATIONS.default).toContain(unknown.type);
  });
  it("rotates across posts: never the last one while another valid option exists; a kept one stays", () => {
    const s = [{ type: "closeup" as const, reason: "a" }, { type: "studio" as const, reason: "b" }];
    for (let seed = 0; seed < 30; seed++) expect(pickPresentation({ suggestions: s, category: null, ctx: ctx(), seed, recent: ["closeup"] }).type).toBe("studio");
    const seen = new Set(Array.from({ length: 30 }, (_, seed) => pickPresentation({ suggestions: s, category: null, ctx: ctx(), seed: seed * 997, recent: [] }).type));
    expect(seen).toEqual(new Set(["closeup", "studio"]));
    expect(pickPresentation({ suggestions: s, category: null, ctx: ctx(), seed: 3, recent: ["lifestyle"], kept: "lifestyle" })).toMatchObject({ type: "lifestyle", source: "kept" });
    // one usable suggestion: the table's next valid type joins it, so a poor cut-out's photo still alternates
    const poor = ctx({ maskOk: false });
    const one = [{ type: "closeup" as const, reason: "the texture" }];
    expect(pickPresentation({ suggestions: one, category: "food", ctx: poor, seed: 1, recent: ["closeup"] }).type).toBe("full_photo");
  });
});
