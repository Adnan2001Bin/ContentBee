/* Onboarding rules found in the A1+A2 browser test: stock is never invented when onboarding finishes, the first plan
   counts only slots still ahead, the tone sample talks about the business's own product (or none), and the AI badge
   marks only fields the AI filled. */
import { describe, expect, it } from "vitest";
import * as F from "../../fixtures";
import type { DraftProduct, OnboardingDraft } from "../../types";
import { finishFromDraft, firstPlanFor, recognisePhotoGroups, resolveStarters, toneSamplesFor } from "../onboarding-content";
import { aiFilledFields } from "../product-ai";

const starters = resolveStarters(F.onboarding);
const k = starters.find((s) => !s.fromCatalogue) ?? starters[0];
const region = { currency: "USD", locale: "en-US" };

function product(over: Partial<DraftProduct>): DraftProduct {
  return { key: "p1", name: "Linen Shirt", category: "Top", price: 45, detail: "", color: "#cccccc", shape: "top", tags: [], confirmed: [], images: [], source: "manual", ai: null, description: "", sizes: "", colors: "", availability: "", url: "", sku: "", ...over };
}

function draft(products: DraftProduct[]): OnboardingDraft {
  return { step: 7, starterId: k.id, name: "Shop", city: "", country: "", captions: ["en"], special: [], who: "", ages: [], buyers: [], palette: [], suggested: [], logoAuto: false, tone: "Friendly", products, accounts: {}, telegram: false, modes: {} };
}

describe("finishing onboarding: stock is never invented", () => {
  const finish = (availability: DraftProduct["availability"]) =>
    finishFromDraft(draft([product({ availability })]), { name: "Shop", color: "#000000", logoOnPosts: "corner", brand: F.workspace.brand }, { ages: [], regionFor: () => null }).products[0];
  it("not set, in stock, low stock and made to order stay unknown (null), never a made-up number", () => {
    for (const a of ["", "in", "low", "made"] as const) expect(finish(a).stock, a).toBeNull();
  });
  it("only an explicit Out of stock is 0", () => {
    expect(finish("out").stock).toBe(0);
  });
});

describe("the first plan counts only what finishing creates", () => {
  const catalogue = { posts: [], products: [] };
  it("nothing is planned before `now`; today's post moves to an hour still ahead", () => {
    const today = "2026-12-15";
    const all = firstPlanFor(draft([product({})]), k, today, catalogue);
    const later = firstPlanFor(draft([product({})]), k, today, catalogue, `${today}T13:00`);
    expect(all.some((i) => i.scheduledAt.startsWith(today))).toBe(true);
    expect(later.every((i) => i.scheduledAt >= `${today}T13:00`)).toBe(true);
    expect(firstPlanFor(draft([product({})]), k, today, catalogue, `${today}T23:00`).some((i) => i.scheduledAt.startsWith(today))).toBe(false);
  });
});

/* A5 browser re-test: the first week had no reasons, every pillar "Product", repeated titles, hand-added products
   not linked although titles named them, a summer product in winter and every post at the same hour. */
describe("(A5 re-test) the rule planner's first week", () => {
  const catalogue = { posts: [], products: [] };
  const today = "2026-12-15";
  const fashion = starters.find((s) => s.id === "fashion")!;
  const d = (products: DraftProduct[], over: Partial<OnboardingDraft> = {}) => ({ ...draft(products), starterId: "fashion", country: "United States", ...over });
  const handAdded = [product({ key: "k-coat", name: "Wool Coat", tags: ["winter"] }), product({ key: "k-dress", name: "Linen Sundress", tags: ["summer", "beach"] }), product({ key: "k-scarf", name: "Mustard Scarf" })];
  const plan = firstPlanFor(d(handAdded), fashion, today, catalogue, `${today}T09:00`);

  it("one post a day, each with a reason, a pillar and the rule planner as its author", () => {
    const days = new Set(plan.map((p) => p.scheduledAt.slice(0, 10)));
    expect(days.size).toBe(plan.length);
    expect(plan.length).toBeGreaterThanOrEqual(6);
    for (const p of plan) {
      expect(p.why!.length).toBeGreaterThan(20);
      expect(p.by).toBe("rules");
    }
    expect(new Set(plan.map((p) => p.pillar)).size).toBeGreaterThan(1);
  });
  it("no two titles alike", () => {
    expect(new Set(plan.map((p) => p.title.toLowerCase())).size).toBe(plan.length);
  });
  it("a post that names a hand-added product links it by its draft key; the summer product isn't planned in a northern December", () => {
    for (const p of plan.filter((x) => x.product)) {
      const linked = handAdded.find((h) => h.key === p.productKey)!;
      expect(p.title).toContain(linked.name);
    }
    expect(plan.some((p) => p.productKey === "k-coat")).toBe(true);
    expect(plan.some((p) => p.productKey === "k-dress" || /Sundress/.test(p.title))).toBe(false);
  });
  it("times come from the starting guess for the business type (not all at one hour) and the reason says so", () => {
    expect(new Set(plan.map((p) => p.scheduledAt.slice(11))).size).toBeGreaterThan(1);
    expect(plan.every((p) => /common good time for clothing shops; we'll learn yours/.test(p.why!))).toBe(true);
  });
  it("a product out of stock is never planned", () => {
    const p2 = firstPlanFor(d([product({ key: "k-out", name: "Gone Coat", availability: "out" }), product({ key: "k-in", name: "Wool Coat" })]), fashion, today, catalogue);
    expect(p2.some((p) => p.productKey === "k-out")).toBe(false);
  });
});

describe("tone samples (a fixed example, not the AI)", () => {
  const tones = F.onboarding.tones;
  it("use the business's own first product and the price the owner typed", () => {
    const s = toneSamplesFor(k, tones, region, { name: "Linen Shirt", price: 45 });
    for (const t of s) {
      expect(t.samples.en).toContain("Linen Shirt");
      expect(t.samples.en).toContain("$45");
    }
  });
  it("without a typed price, no price at all", () => {
    for (const t of toneSamplesFor(k, tones, region, { name: "Linen Shirt", price: null })) expect(t.samples.en).not.toMatch(/\$|\d/);
  });
  it("without a product, a neutral placeholder and no price, never an example product", () => {
    const names = starters.flatMap((x) => x.products.map((p) => p.name));
    for (const t of toneSamplesFor(k, tones, region)) {
      expect(t.samples.en).toMatch(/our newest product/i);
      expect(t.samples.en).not.toMatch(/\$|\d/);
      for (const n of names) expect(t.samples.en).not.toContain(n);
    }
  });
});

describe("the AI badge only on fields the AI filled", () => {
  it("empty answers are not marked", () => {
    expect(aiFilledFields({ name: "Wrap Dress", category: "", description: "A dress.", tags: [] })).toEqual(["name", "description"]);
  });
  it("what the owner already typed is not marked", () => {
    expect(aiFilledFields({ name: "Wrap Dress", category: "Dress", description: "A dress.", tags: ["red"] }, { name: "My name", category: "", description: "", tags: [] })).toEqual(["category", "description", "tags"]);
  });
  it("the stand-in marks what it fills", () => {
    const [r] = recognisePhotoGroups(k, [{ key: "g", color: null }], 0);
    expect(r.ai.fields).toEqual(aiFilledFields(r));
  });
});
