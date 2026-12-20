import { describe, expect, it } from "vitest";
import { BLOCK_RULES, blockCamera, blockMotion, blocksFor, lookParams, paramViolations, photoAdvice, photoIssues, profileFacts, STYLE_RULES, styleMotion, visualProfile, type PhotoQuality } from "../look-params";
import { hexToRgb, LOOK_FAMILIES, LOOKS, lookPalette, rgbToHsl, type ProductLookFacts } from "../looks";
import { languageFacts } from "../../markets/language-facts";
import { MOTIONS } from "../video";

const P = (o: Partial<ProductLookFacts> & { hex: string }): ProductLookFacts => ({ colours: [{ hex: o.hex, share: 0.8 }], lightness: 0.5, saturation: 0.4, shine: 0.02, aspect: 1, view: "eye", texture: 0.06, fill: 0.75, size: 0.3, ...o });
const PRODUCTS: ProductLookFacts[] = ["#c88a3a", "#f2f2f2", "#3f8a3a", "#d9941f", "#e0b41c", "#2a3f6e", "#e23b3b", "#2b2b2b", "#7fb3d5", "#f4c2c2"].map((hex, i) => P({ hex, lightness: [0.55, 0.9, 0.4, 0.5, 0.42, 0.3, 0.5, 0.2, 0.65, 0.82][i], saturation: [0.55, 0.05, 0.5, 0.75, 0.7, 0.45, 0.8, 0.05, 0.45, 0.6][i] }));
const wallL = (hex: string) => rgbToHsl(hexToRgb(hex))[2];

describe("layer 2: every generated combination keeps its style's constraints", () => {
  it("for every style, many seeds and products: inside the ranges; the drawn stage's lightness fits the style", () => {
    for (const family of LOOK_FAMILIES) {
      for (let k = 0; k < 60; k++) {
        const facts = PRODUCTS[k % PRODUCTS.length];
        const p = lookParams(family, 1 + k * 104729, { facts });
        for (let v = 0; v < LOOKS[family].variants.length; v++) {
          const pal = lookPalette(family, v, facts, "#3d5a80");
          const avgWall = (wallL(pal.wall[0]) + wallL(pal.wall[1])) / 2;
          expect(paramViolations(family, p, family === "photo_scene" ? {} : { wallLightness: avgWall }), `${family}:${v} ${JSON.stringify(p)} wall ${avgWall}`).toEqual([]);
        }
      }
    }
  });

  it("calm styles never get fast transitions; lively ones never a slow dissolve", () => {
    for (const f of ["luxe_dark", "soft_pastel", "warm_cosy"] as const) {
      expect(STYLE_RULES[f].transitions).not.toContain("zoom");
      expect(STYLE_RULES[f].transitions).not.toContain("cut");
      expect(STYLE_RULES[f].camera[1]).toBeLessThanOrEqual(0.8);
    }
    expect(STYLE_RULES.bold_pop.transitionSec[1]).toBeLessThan(STYLE_RULES.luxe_dark.transitionSec[0]);
    expect(paramViolations("luxe_dark", { ...lookParams("luxe_dark", 5), transition: "zoom" })).toContain("transition zoom not allowed");
    expect(paramViolations("soft_pastel", lookParams("soft_pastel", 5), { wallLightness: 0.1 }).some((x) => x.startsWith("wall"))).toBe(true);
  });

  it("different products and posts get different parameter sets; the same seed the same set", () => {
    const sets = new Set(Array.from({ length: 12 }, (_, k) => JSON.stringify(lookParams("fresh_daylight", 77 + k * 7919, { facts: PRODUCTS[k % PRODUCTS.length] }))));
    expect(sets.size).toBe(12);
    expect(lookParams("festive", 42)).toEqual(lookParams("festive", 42));
  });

  it("a small or blurry photo isn't blown up as far", () => {
    const q: PhotoQuality = { productPx: 300, sharpness: 0.1, exposure: "ok", clutter: 0, score: 0.5, issues: ["small", "blurry"] };
    for (let k = 0; k < 30; k++) {
      const p = lookParams("soft_pastel", 11 + k * 31, { quality: q });
      const r = STYLE_RULES.soft_pastel.scale;
      expect(p.scale).toBeLessThanOrEqual(r[0] + (r[1] - r[0]) * 0.3 + 1e-9);
    }
  });

  it("a style turns a motion it doesn't allow into an allowed one", () => {
    for (const f of LOOK_FAMILIES) for (const m of MOTIONS) expect(STYLE_RULES[f].motions).toContain(styleMotion(f, m));
  });
});

describe("layer 3: scene blocks", () => {
  it("templates are block sequences: hero first, cta last; scenes with no product photo are ambient", () => {
    expect(blocksFor("Showcase", 6)).toEqual(["hero", "reveal", "detail", "reveal", "detail", "cta"]);
    expect(blocksFor("Lookbook", 5)).toEqual(["hero", "reveal", "reveal", "reveal", "cta"]);
    expect(blocksFor("Showcase", 4, [true, false, true, true])[1]).toBe("ambient");
  });
  it("each block's move stays inside the block and the style; a detail moves closer, the close settles", () => {
    for (const f of LOOK_FAMILIES) for (const b of Object.keys(BLOCK_RULES) as (keyof typeof BLOCK_RULES)[]) for (const m of MOTIONS) {
      const got = blockMotion(b, f, m);
      expect(STYLE_RULES[f].motions).toContain(got);
    }
    expect(blockCamera("detail", 0.6)).toBeGreaterThan(blockCamera("reveal", 0.6));
    expect(blockCamera("cta", 0.9)).toBeLessThan(0.9);
    expect(blockCamera("detail", 0.95)).toBeLessThanOrEqual(1);
  });
});

describe("the two records: visual profile (measured first) and business info", () => {
  const words = languageFacts("en")?.materialWords ?? {};
  it("prefers measured values, marks word cues lower, and never guesses", () => {
    const glassy = P({ hex: "#c88a3a", shine: 0.1, seeThrough: 0.2, detail: 0.2 });
    const prof = visualProfile(glassy, { words: "", materialWords: words });
    expect(prof.transparency).toEqual({ value: "clear", source: "mask", confidence: 0.75 });
    expect(prof.lightness.source).toBe("pixels");
    expect(prof.finish.value).toBe("glossy");
    expect(prof.complexity.value).toBe("simple");
    // a ceramic mug: the word says ceramic, the pixels say matte; a word cue never outranks a measurement
    const mug = visualProfile(P({ hex: "#3355aa", shine: 0.002, texture: 0.03, seeThrough: 0 }), { words: "Blue ceramic mug", materialWords: words });
    expect(mug.materials.value).toEqual(expect.arrayContaining(["ceramic", "matte"]));
    // (A8.5 fix 1) a little shine is not evidence either way: the finish stays unknown (no guess)
    const unsure = visualProfile(P({ hex: "#3355aa", shine: 0.02, texture: 0.03, seeThrough: 0 }), { words: "", materialWords: words });
    expect(unsure.finish.value).toBe("unknown");
    expect(mug.transparency.value).toBe("solid");
    // nothing measured, no words: unknown, not assumed
    const none = visualProfile(null);
    for (const f of Object.values(none)) expect(f.value).toBe("unknown");
    expect(profileFacts(none)).toBeNull();
    // words alone: lower confidence, source words
    const w = visualProfile(null, { words: "glass bottle", materialWords: words });
    expect(w.transparency).toEqual({ value: "clear", source: "words", confidence: 0.5 });
  });

  it("photo issues and the owner's tip from measured numbers", () => {
    const bad = photoIssues({ productPx: 320, sharpness: 0.08, exposure: "dark", clutter: 0.4 }, "top");
    expect(bad.issues).toEqual(["small", "blurry", "dark", "cluttered", "from_above"]);
    expect(bad.score).toBeLessThan(0.3);
    expect(photoAdvice({ productPx: 320, sharpness: 0.08, exposure: "dark", clutter: 0.4, ...bad })).toContain("a sharper photo");
    const good = photoIssues({ productPx: 1400, sharpness: 0.5, exposure: "ok", clutter: 0.05 }, "eye");
    expect(good.issues).toEqual([]);
    expect(photoAdvice({ productPx: 1400, sharpness: 0.5, exposure: "ok", clutter: 0.05, ...good })).toBeNull();
  });
});
