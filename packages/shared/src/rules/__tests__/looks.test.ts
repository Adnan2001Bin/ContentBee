import { describe, expect, it } from "vitest";
import {
  contrastRatio, EXPOSURE_MATCH, exposureGain, gainAllowed, gained, hexToRgb, labelColours, LOOK_FAMILIES, LOOK_STYLES, LOOK_TRAITS, LOOKS, lookPalette, materialsOf, MIN_CONTRAST, parseLookId, pickLook, priceTier,
  readableInk, scoreLooks, shapeOf, stylesFor, variantsFor, type LookInput, type ProductLookFacts,
} from "../looks";
import { languageFacts } from "../../markets/language-facts";
import { headlineNear, cameraMove, plateProduct, VIDEO_ZONES } from "../video";

const P = (o: Partial<ProductLookFacts> & { hex: string }): ProductLookFacts => ({ colours: [{ hex: o.hex, share: 0.7 }, { hex: "#808080", share: 0.3 }], lightness: 0.5, saturation: 0.3, shine: 0.02, aspect: 1, view: "eye", texture: 0.06, fill: 0.75, size: 0.3, ...o });

/** Synthetic products, many outside the test categories. */
const PRODUCTS: Record<string, { facts: ProductLookFacts; words: string; category: string }> = {
  amberPerfume: { facts: P({ hex: "#c88a3a", lightness: 0.55, saturation: 0.55, shine: 0.12, aspect: 1.3, texture: 0.03 }), words: "Amber perfume in a glass bottle", category: "beauty" },
  whiteSneaker: { facts: P({ hex: "#f2f2f2", lightness: 0.88, saturation: 0.05, shine: 0.03, aspect: 0.55, texture: 0.08 }), words: "White leather sneaker", category: "fashion" },
  houseplant: { facts: P({ hex: "#3f8a3a", lightness: 0.4, saturation: 0.5, aspect: 1.4, texture: 0.22, fill: 0.4 }), words: "Monstera plant in a pot", category: "other" },
  honeyJar: { facts: P({ hex: "#d9941f", lightness: 0.5, saturation: 0.75, shine: 0.07, aspect: 1.1, texture: 0.05, fill: 0.8 }), words: "Raw honey in a glass jar", category: "food" },
  powerTool: { facts: P({ hex: "#e0b41c", lightness: 0.42, saturation: 0.7, shine: 0.03, aspect: 0.8, texture: 0.09, fill: 0.55 }), words: "Cordless drill, plastic and metal", category: "other" },
  book: { facts: P({ hex: "#2a3f6e", lightness: 0.3, saturation: 0.45, shine: 0.0, aspect: 1.45, texture: 0.04, fill: 0.97 }), words: "Hardcover book", category: "other" },
  toy: { facts: P({ hex: "#e23b3b", lightness: 0.5, saturation: 0.8, shine: 0.04, aspect: 1, texture: 0.05, fill: 0.7 }), words: "Plastic toy car", category: "other" },
  bikePart: { facts: P({ hex: "#2b2b2b", lightness: 0.2, saturation: 0.05, shine: 0.08, aspect: 0.9, texture: 0.1, fill: 0.3 }), words: "Aluminium bicycle crank", category: "zzz-unknown" },
};
const en = languageFacts("en")?.materialWords ?? {};
const input = (k: string, o: Partial<LookInput> = {}): LookInput => {
  const p = PRODUCTS[k];
  return { product: p.facts, materials: materialsOf(p.facts, p.words, en), category: p.category, tone: "", tier: "mid", photoScenes: false, seed: 1234, recent: [], ...o };
};

describe("looks: a registry of data", () => {
  it("every family has variants, a style word, traits and the bundled type", () => {
    for (const f of LOOK_FAMILIES) {
      expect(LOOKS[f].variants.length).toBeGreaterThan(0);
      expect(LOOK_STYLES as readonly string[]).toContain(LOOKS[f].style);
      expect(LOOK_TRAITS[f]).toBeTruthy();
    }
    expect(LOOK_FAMILIES.filter((f) => f !== "photo_scene").length).toBeGreaterThanOrEqual(8);
  });
});

describe("looks: any product, from its own properties", () => {
  it("reads shapes and materials from pixels and words", () => {
    expect(shapeOf({ aspect: 1.8, fill: 0.8 })).toBe("tall");
    expect(shapeOf({ aspect: 0.5, fill: 0.8 })).toBe("wide");
    expect(shapeOf({ aspect: 1, fill: 0.78 })).toBe("round");
    expect(shapeOf({ aspect: 1, fill: 0.3 })).toBe("irregular");
    expect(materialsOf(PRODUCTS.amberPerfume.facts, PRODUCTS.amberPerfume.words, en)).toEqual(expect.arrayContaining(["glossy", "transparent"]));
    expect(materialsOf(PRODUCTS.honeyJar.facts, PRODUCTS.honeyJar.words, en)).toEqual(expect.arrayContaining(["food", "transparent"]));
    expect(materialsOf(PRODUCTS.bikePart.facts, PRODUCTS.bikePart.words, en)).toContain("metal");
    // (A8.5 fix 1) fabric and organic need words: green pixels alone are not a plant
    expect(materialsOf(PRODUCTS.houseplant.facts, "", {})).not.toContain("organic");
    expect(materialsOf(PRODUCTS.houseplant.facts, PRODUCTS.houseplant.words, en)).toContain("organic");
    // whole words only
    expect(materialsOf(null, "goldfish bowl", en)).not.toContain("metal");
  });

  it("works for unknown categories and with nothing known (a sensible, varied default)", () => {
    const blank = scoreLooks({ product: null, category: "something-new", tone: null, tier: "mid", photoScenes: false });
    expect(blank.length).toBe(8);
    const picks = new Set(Array.from({ length: 30 }, (_, k) => pickLook({ product: null, category: null, tone: null, tier: "mid", photoScenes: false, seed: 7919 * k + 3, recent: [] }).family));
    expect(picks.size).toBeGreaterThanOrEqual(3);
    expect(pickLook(input("bikePart")).family).toBeTruthy();
  });

  it("different products get different looks and palettes", () => {
    const keys = Object.keys(PRODUCTS);
    const picks = keys.map((k) => pickLook(input(k)));
    expect(new Set(picks.map((p) => p.family)).size).toBeGreaterThanOrEqual(4);
    const walls = keys.map((k, i) => lookPalette(picks[i].family, picks[i].variant, PRODUCTS[k].facts, "#3d5a80").wall.join());
    expect(new Set(walls).size).toBe(keys.length);
    // the same look in two products' colours differs
    expect(lookPalette("soft_pastel", 0, PRODUCTS.toy.facts, "#000").accent).not.toBe(lookPalette("soft_pastel", 0, PRODUCTS.book.facts, "#000").accent);
  });

  it("a bright product is not put on a dark stage; a glassy expensive one leans luxe; a vivid cheap toy leans pop", () => {
    const white = scoreLooks(input("whiteSneaker"));
    expect(white.findIndex((r) => r.family === "luxe_dark")).toBeGreaterThan(white.findIndex((r) => r.family === "clean_minimal"));
    const perfume = scoreLooks(input("amberPerfume", { tier: "high" }));
    expect(perfume.slice(0, 2).map((r) => r.family)).toContain("luxe_dark");
    const toy = scoreLooks(input("toy", { tier: "low" }));
    expect(toy[0].family).toBe("bold_pop");
    const honey = scoreLooks(input("honeyJar"));
    expect(honey.slice(0, 3).map((r) => r.family)).toContain("warm_cosy");
  });

  it("the category only nudges: the same pixels under another category stay close", () => {
    const a = scoreLooks(input("book", { category: "electronics" }));
    const b = scoreLooks(input("book", { category: "food" }));
    for (const r of a) expect(Math.abs(r.score - b.find((x) => x.family === r.family)!.score)).toBeLessThanOrEqual(0.4 * 0.7 + 1e-9);
  });

  it("the AI's style suggestion only counts when allowed, and only adds a little", () => {
    const base = scoreLooks(input("book"));
    const sug = scoreLooks(input("book", { suggested: "festive" }));
    const d = sug.find((r) => r.family === "festive")!.score - base.find((r) => r.family === "festive")!.score;
    expect(d).toBeCloseTo(0.2, 5);
    expect(scoreLooks(input("book", { suggested: "nonsense" }))).toEqual(base);
    expect(stylesFor("food", "friendly").length).toBe(5);
  });
});

describe("looks: deterministic, rotating", () => {
  it("the same inputs give the same look (a re-render keeps it)", () => {
    expect(pickLook(input("honeyJar"))).toEqual(pickLook(input("honeyJar")));
  });
  it("New video never repeats the last video's family; the workspace's recent looks are avoided", () => {
    for (const k of Object.keys(PRODUCTS)) {
      let last: string | null = null;
      const recent: string[] = [];
      for (let attempt = 1; attempt <= 6; attempt++) {
        const p = pickLook(input(k, { seed: 1000 + attempt * 7777, recent: [last, ...recent] }));
        if (last) expect(p.family).not.toBe(parseLookId(last)!.family);
        recent.unshift(p.id);
        last = p.id;
      }
    }
  });
  it("two products of the same shop in a row differ", () => {
    const first = pickLook(input("book"));
    const second = pickLook(input("toy", { recent: [first.id] }));
    expect(second.family).not.toBe(first.family);
  });
  it("a photo from above only gets a floorless variant", () => {
    for (const f of LOOK_FAMILIES) {
      const none = LOOKS[f].variants.map((v, i) => ({ v, i })).filter((x) => x.v.floor === "none").map((x) => x.i);
      if (none.length) expect(variantsFor(f, "top")).toEqual(none);
    }
  });
  it("price tier from the shop's range", () => {
    expect(priceTier(90, [10, 20, 30, 90])).toBe("high");
    expect(priceTier(10, [10, 20, 30, 90])).toBe("low");
    // (A8.5 fix 1) too few prices (or none) to tell: unknown, not "mid"
    expect(priceTier(10, [10])).toBe("unknown");
    expect(priceTier(null, [10, 20, 30])).toBe("unknown");
  });
});

describe("looks: readable words", () => {
  const stats = (hex: string) => ({ mean: hexToRgb(hex), light: hexToRgb(hex), dark: hexToRgb(hex) });
  it("picks an ink with at least 4.5:1, else adds the lightest scrim that gets there", () => {
    for (const bg of ["#000000", "#ffffff", "#7f7f7f", "#c88a3a", "#3355aa"]) {
      const r = readableInk(stats(bg), "#d4af37");
      expect(r.contrast).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
    // a busy background (bright and dark parts): the worst part decides
    const busy = { mean: hexToRgb("#808080"), light: hexToRgb("#f0f0f0"), dark: hexToRgb("#101010") };
    const r = readableInk(busy, "#ffffff");
    expect(r.scrim).not.toBeNull();
    expect(r.contrast).toBeGreaterThanOrEqual(MIN_CONTRAST);
    // a metal fill keeps its colour: only a scrim may help
    const k = readableInk(stats("#b08a40"), "#d4af37", MIN_CONTRAST, true);
    expect(k.ink).toBe("#d4af37");
    expect(k.scrim).not.toBeNull();
  });
  it("price labels reach 4.5:1", () => {
    for (const a of ["#d4af37", "#ffd500", "#7fd1ff", "#ff6fa8", "#808080", "#2a3f6e"]) {
      const l = labelColours(a);
      expect(contrastRatio(hexToRgb(l.fill), hexToRgb(l.ink))).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
  });
});

describe("looks: the product's light match is small, uniform and capped", () => {
  it("stays inside EXPOSURE_MATCH for any product and stage", () => {
    for (const pl of [0, 0.2, 0.5, 0.8, 1]) for (const sl of [0, 0.3, 0.7, 1]) for (const key of ["#ffd9a0", "#ffffff", "#a0c8ff"]) {
      const g = exposureGain({ lightness: pl }, { lightness: sl, key });
      expect(gainAllowed(g)).toBe(true);
      const m = (g[0] + g[1] + g[2]) / 3;
      expect(m).toBeGreaterThanOrEqual(EXPOSURE_MATCH.min - 1e-6);
      expect(m).toBeLessThanOrEqual(EXPOSURE_MATCH.max + 1e-6);
    }
  });
  it("rejects a gain outside the bounds or an unbalanced white balance", () => {
    expect(gainAllowed([1.2, 1.2, 1.2])).toBe(false);
    expect(gainAllowed([0.8, 0.8, 0.8])).toBe(false);
    expect(gainAllowed([1, 1.1, 0.9])).toBe(false);
    expect(gainAllowed([0.95, 0.96, 0.97])).toBe(true);
    expect(gained(250, 1.06)).toBe(255);
    expect(gained(100, 0.9)).toBe(90);
  });
});

describe("headline close above the product (A8.5)", () => {
  it("moves down toward a short product but never into it, and never above the safe area", () => {
    const zones = VIDEO_ZONES;
    const product = plateProduct(zones);
    const short = { ...product, y: product.y + product.h * 0.5, h: product.h * 0.5 };
    const move = cameraMove("zoom_in", product, zones);
    const z = headlineNear(zones, move, short);
    expect(z.y).toBeGreaterThan(zones.headline.y);
    expect(z.y).toBeLessThanOrEqual(zones.headline.y + 0.12 + 1e-9);
    const tall = headlineNear(zones, move, product);
    expect(tall.y).toBeGreaterThanOrEqual(zones.headline.y);
  });
});
