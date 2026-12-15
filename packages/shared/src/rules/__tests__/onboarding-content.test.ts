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
  it("slots already past today are left out when `now` is given", () => {
    const today = "2026-12-15";
    const all = firstPlanFor(draft([product({})]), k, today, catalogue);
    const later = firstPlanFor(draft([product({})]), k, today, catalogue, `${today}T13:00`);
    const past = all.filter((i) => i.scheduledAt < `${today}T13:00`);
    expect(past.length).toBeGreaterThan(0);
    expect(later).toHaveLength(all.length - past.length);
    expect(later.every((i) => i.scheduledAt >= `${today}T13:00`)).toBe(true);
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
