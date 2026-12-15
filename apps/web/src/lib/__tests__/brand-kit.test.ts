import { beforeEach, describe, expect, it } from "vitest";
import { mockApi as api } from "@/mocks/api";
import { resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";
import { colorsError, hoursText, isOutOfStock, normalizeTag, productError, promotable, stockLevel, tagError } from "@contentbee/shared/rules/brand-kit";

/* F6 (testing.md): brand kit validation; product CRUD. */

describe("brand kit validation", () => {
  it("hashtags get a # and must be one word", () => {
    expect(normalizeTag("hashtags", "Summer Sale")).toBe("#Summer Sale");
    expect(tagError("hashtags", "Summer Sale", [])).toMatch(/one word/);
    expect(tagError("hashtags", "summer_2026", [])).toBeNull();
    expect(tagError("hashtags", "#Été", [])).toBeNull();
  });

  it("refuses empty, duplicate (any case) and too-long words", () => {
    expect(tagError("banned", "   ", [])).toMatch(/Type something/);
    expect(tagError("banned", "Cheapest", ["cheapest"])).toMatch(/already/);
    expect(tagError("hashtags", "ootd", ["#OOTD"])).toMatch(/already/);
    expect(tagError("banned", "x".repeat(41), [])).toMatch(/40/);
    expect(tagError("banned", "free", Array.from({ length: 30 }, (_, i) => `w${i}`))).toMatch(/Up to 30/);
  });

  it("colours: 1 to 6 different hex colours", () => {
    expect(colorsError(["#C2477A"])).toBeNull();
    expect(colorsError([])).toMatch(/at least one/);
    expect(colorsError(Array.from({ length: 7 }, (_, i) => `#00000${i}`))).toMatch(/Up to 6/);
    expect(colorsError(["#C2477A", "red"])).toMatch(/#A1B2C3/);
    expect(colorsError(["#C2477A", "#c2477a"])).toMatch(/already/);
  });

  it("stock levels and promotion", () => {
    expect(stockLevel({ stock: 0 })).toBe("out");
    expect(stockLevel({ stock: 3 })).toBe("low");
    expect(stockLevel({ stock: 10 })).toBe("in");
    expect(promotable({ stock: 0, promote: true })).toBe(false);
    expect(promotable({ stock: 5, promote: false })).toBe(false);
    expect(promotable({ stock: 5 })).toBe(true);
    // Three-state stock: unknown (null) is not out of stock and may be promoted; only an explicit 0 blocks it.
    expect(stockLevel({ stock: null })).toBe("unknown");
    expect(isOutOfStock({ stock: null })).toBe(false);
    expect(isOutOfStock({ stock: 0 })).toBe(true);
    expect(promotable({ stock: null })).toBe(true);
    expect(promotable({ stock: null, promote: false })).toBe(false);
  });

  it("product rules: a name, a typed price, whole stock", () => {
    expect(productError({ name: "", price: 10, stock: 1 })).toMatch(/name/);
    expect(productError({ name: "Top", price: null, stock: 1 })).toMatch(/never guess/);
    expect(productError({ name: "Top", price: -1, stock: 1 })).toMatch(/0 or more/);
    expect(productError({ name: "Top", price: 10, stock: 1.5 })).toMatch(/whole number/);
    expect(productError({ name: "Top", price: 0, stock: 0 })).toBeNull();
    expect(productError({ name: "Top", price: 10, stock: null })).toBeNull();
  });

  it("opening hours as one line, closed days left out", () => {
    expect(hoursText([
      { label: "Mon–Sat", open: "10:00", close: "19:00", isOpen: true },
      { label: "Sun", open: "12:00", close: "17:00", isOpen: false },
    ])).toBe("Mon–Sat 10:00–19:00");
  });
});

describe("products API", () => {
  beforeEach(() => resetDemo());

  it("creates, updates, removes and restores a product in place", async () => {
    const before = getDb().products.length;
    const p = await api.products.create({ name: "Linen Shirt", category: "Top", price: 45, sizes: "S–L", stock: 4, color: "#ccc", shape: "tunic", tags: ["linen"] });
    expect(getDb().products).toHaveLength(before + 1);
    const up = await api.products.update(p.id, { price: 49, stock: 0 });
    expect(up).toMatchObject({ price: 49, stock: 0 });
    await expect(api.products.update(p.id, { name: "  " })).rejects.toMatchObject({ code: "invalid" });
    await expect(api.products.update(p.id, { price: -2 })).rejects.toMatchObject({ code: "invalid" });
    const second = getDb().products[1];
    await api.products.remove(second.id);
    expect(getDb().products.some((x) => x.id === second.id)).toBe(false);
    await api.products.restore(second, 1);
    expect(getDb().products[1].id).toBe(second.id);
  });

  it("reading a photo never returns a price", async () => {
    const s = await api.products.analysePhoto(0);
    expect(s.name).toBeTruthy();
    expect("price" in s).toBe(false);
    expect((await api.products.analysePhoto(1)).name).not.toBe(s.name);
  });

  it("saves brand kit changes on the workspace", async () => {
    const ws = await api.workspace.get();
    await api.workspace.update({ brand: { ...ws.brand, hashtags: [...ws.brand.hashtags, "#New"] }, logoOnPosts: "big" });
    const after = await api.workspace.get();
    expect(after.brand.hashtags).toContain("#New");
    expect(after.logoOnPosts).toBe("big");
  });
});
