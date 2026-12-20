/* A7.5: the still-image rules (rules/still-design.ts): parameters inside each look's ranges, a layout per format with
   nothing over the product and everything inside the platform's safe area, scene scoring, owner tips in the
   workspace's language, the mask verdict and the deterministic QA. */
import { describe, expect, it } from "vitest";
import { LOOK_FAMILIES, pickLook, type DrawnFamily, type ProductLookFacts } from "../looks";
import { renderSize } from "../images";
import {
  ALL_STILL_SETS, formatClass, imageSafe, imageTipsFor, MASK_LIMITS, maskVerdict, MIN_HEADLINE, SAME_PRODUCT, sameProductVerdict, avoidFamilies, contrastFamily, EDGE_SEPARATION_MIN, overlapsBox, pickSet, SCENE_FIT_MIN, sceneFit, STILL_SETS, stillLayout, stillParams,
  stillQa, stillScenePrompt, stillViolations, type PhotoMeasures, type RenderReport,
  FLAT_SETS,
} from "../still-design";

const facts = (o: Partial<ProductLookFacts> = {}): ProductLookFacts => ({
  lightness: 0.6, saturation: 0.2, warmth: 0.1, colours: [{ hex: "#c08050", share: 0.6 }], shine: 0.3, clear: 0.1, aspect: 1.4, detail: 0.3, view: "eye", ...o,
} as ProductLookFacts);

describe("still parameters (A7.5)", () => {
  it("every family's parameters stay inside its ranges for many seeds", () => {
    for (const f of LOOK_FAMILIES) for (let seed = 1; seed < 400; seed += 7) {
      const p = stillParams(f, seed * 7919, { facts: facts(), surface: "glossy" });
      expect(stillViolations(f, p), `${f} ${seed}`).toEqual([]);
    }
  });
  it("a reflection only on a glossy surface", () => {
    expect(stillParams("luxe_dark", 5, { surface: "matte" }).reflection).toBe(0);
  });
  it("sets: every drawn family has sets; a re-pick avoids the recent set", () => {
    for (const f of Object.keys(STILL_SETS) as DrawnFamily[]) {
      expect(STILL_SETS[f].length).toBeGreaterThanOrEqual(2);
      const a = pickSet(f, 12345, "eye");
      expect(pickSet(f, 12345, "eye", [a.id]).id).not.toBe(a.id);
    }
    expect(new Set(ALL_STILL_SETS.map((s) => s.id)).size).toBe(ALL_STILL_SETS.length);
  });
});

describe("layouts per format (A7.5)", () => {
  const ratios = ["4:5", "1:1", "9:16", "1.91:1"];
  it("each format has its own composition, no words over the product, inside the safe area", () => {
    const classes = new Set<string>();
    for (const ratio of ratios) for (const f of LOOK_FAMILIES) for (const aspect of [0.5, 1, 2.2]) {
      const { width, height } = renderSize(ratio, 1080);
      const safe = imageSafe(["facebook", "instagram"], width, height);
      const p = stillParams(f, 99 + aspect * 10, { facts: facts({ aspect }) });
      const l = stillLayout(width, height, p, { safe, productAspect: aspect, words: true, logo: true });
      classes.add(l.format);
      expect(l.format).toBe(formatClass(width, height));
      if (l.text) {
        expect(overlapsBox(l.text, l.product), `${ratio} ${f} text`).toBe(false);
        expect(l.text.y).toBeGreaterThanOrEqual(Math.round(height * safe.top) - 1);
        expect(l.text.x).toBeGreaterThanOrEqual(Math.round(width * safe.side) - 1);
        expect(l.text.x + l.text.w).toBeLessThanOrEqual(width - Math.round(width * safe.side) + 1);
      }
      if (l.logo) expect(overlapsBox(l.logo, l.product)).toBe(false);
      expect(l.product.y + l.product.h).toBeLessThanOrEqual(height);
    }
    expect(classes).toEqual(new Set(["portrait", "square", "tall", "wide"]));
  });
  it("tall images keep the platform's top and bottom bars free (registry safe areas)", () => {
    const s = imageSafe(["instagram"], 1080, 1920);
    expect(s.top).toBeGreaterThanOrEqual(0.14);
    expect(s.bottom).toBeGreaterThanOrEqual(0.2);
    expect(imageSafe(["instagram"], 1080, 1350).top).toBeLessThan(0.1);
  });
  it("a wide product gets a wider zone than an upright one", () => {
    const p = stillParams("clean_minimal", 3);
    const safe = imageSafe(["instagram"], 1080, 1350);
    const upright = stillLayout(1080, 1350, p, { safe, productAspect: 1.6, words: true, logo: false });
    const wide = stillLayout(1080, 1350, p, { safe, productAspect: 0.4, words: true, logo: false });
    expect(wide.product.w).toBeGreaterThan(upright.product.w);
  });
});

describe("library scene scoring (A7.5)", () => {
  const calm = { lightness: 0.7, saturation: 0.15, hue: 40, warmth: 0.05, spotBusy: 0.05, spotLightness: 0.85 };
  it("a calm scene with a surface fits; a busy, surface-less or clashing one is rejected", () => {
    const product = facts({ lightness: 0.4 });
    const good = sceneFit({ entry: { id: "a", surface: [0.6, 0.95], light: "left" }, stats: calm, product, category: null, season: null });
    expect(good.score).toBeGreaterThanOrEqual(SCENE_FIT_MIN);
    expect(sceneFit({ entry: { id: "b", surface: null }, stats: calm, product, category: null, season: null }).score).toBeLessThan(SCENE_FIT_MIN);
    expect(sceneFit({ entry: { id: "c", surface: [0.6, 0.95] }, stats: { ...calm, spotBusy: 0.4 }, product, category: null, season: null }).score).toBeLessThan(SCENE_FIT_MIN);
    expect(sceneFit({ entry: { id: "d", surface: [0, 1] }, stats: calm, product, category: null, season: null }).score).toBeLessThan(SCENE_FIT_MIN);
    // the product blends into the spot
    expect(sceneFit({ entry: { id: "e", surface: [0.6, 0.95] }, stats: { ...calm, spotLightness: 0.42 }, product, category: null, season: null }).score).toBeLessThan(good.score);
  });
});

describe("photo tips (A7.5, never blocking)", () => {
  const ok: PhotoMeasures = { width: 2000, height: 2000, productPx: 1400, coverage: 0.4, sharpness: 0.5, exposure: "ok", unevenness: 0.05, clutter: 0.05, cropped: false, mask: "good" };
  it("a good photo says so; problems give a friendly tip in the workspace's language", () => {
    expect(imageTipsFor(ok, "en")).toMatchObject({ verdict: "good", problems: [] });
    const t = imageTipsFor({ ...ok, unevenness: 0.5 }, "en");
    expect(t.verdict).toBe("usable");
    expect(t.problems).toEqual(["uneven"]);
    expect(t.text).toMatch(/clearly visible, but the lighting is uneven/);
    expect(imageTipsFor({ ...ok, unevenness: 0.5 }, "es").text).not.toBe(t.text);
    // a language without its own tips falls back to English (never a hard-coded string in code)
    expect(imageTipsFor({ ...ok, unevenness: 0.5 }, "de").text).toBe(t.text);
    expect(imageTipsFor({ ...ok, cropped: true }, "en").problems).toContain("cropped");
  });
});

describe("mask verdict (A7.5)", () => {
  const good = { coverage: 0.4, roughness: 1.1, islands: 0, watermark: 0.002, edgeHit: false };
  it("passes a clean mask; fails watermark hits, islands, ragged edges, tiny or full coverage", () => {
    expect(maskVerdict(good).verdict).toBe("good");
    expect(maskVerdict({ ...good, watermark: MASK_LIMITS.watermark + 0.01 }).verdict).toBe("poor");
    expect(maskVerdict({ ...good, islands: MASK_LIMITS.islands + 1 }).verdict).toBe("poor");
    expect(maskVerdict({ ...good, roughness: MASK_LIMITS.roughness + 1 }).verdict).toBe("poor");
    expect(maskVerdict({ ...good, coverage: 0.005 }).verdict).toBe("poor");
    expect(maskVerdict({ ...good, coverage: 0.95 }).verdict).toBe("poor");
  });
  it("(A7.5 browser test) several enclosed gaps (a stand or furniture kept with the product) make it poor; a handle doesn't", () => {
    expect(maskVerdict({ ...good, holes: 1, fill: 0.67 }).verdict).toBe("good");
    expect(maskVerdict({ ...good, holes: 2, fill: 0.7 }).verdict).toBe("good");
    expect(maskVerdict({ ...good, holes: 2, fill: 0.4 }).verdict).toBe("poor");
    const v = maskVerdict({ ...good, holes: 3, fill: 0.46 });
    expect(v.verdict).toBe("poor");
    expect(v.why.join(" ")).toMatch(/stand or furniture/);
  });
});

describe("still QA (A7.5)", () => {
  const base = (): RenderReport => ({
    ratio: "4:5", width: 1080, height: 1350, expected: { width: 1080, height: 1350 }, product: { x: 300, y: 400, w: 480, h: 700 },
    check: { status: "pass", mean: 0.5, p99: 4, pixels: 1000, note: "" }, gain: [1.02, 1.02, 1.02],
    words: [{ role: "headline", text: "Copper Cologne", box: { x: 80, y: 90, w: 500, h: 60 }, cap: 48, contrast: 7 }, { role: "price", text: "$38", box: { x: 80, y: 170, w: 100, h: 30 }, cap: 22, contrast: 6 }],
    lightX: 0.25, castDx: 30, reflection: 0, surface: "matte", productLightness: 0.7, stageLightness: 0.4, safe: { top: 0.06, bottom: 0.06, side: 0.06 },
  });
  const allowed = { name: "Copper Cologne", price: "$38", initials: "SH", logo: false };
  it("a good render passes", () => expect(stillQa(base(), allowed).ok).toBe(true));
  it("(A7.5 re-test) thin spurs left at the base fail QA (a water-splash fin); none pass", () => {
    const qa = (spurs: number) => stillQa({ ...base(), spurs }, allowed);
    expect(qa(0.0045).ok).toBe(false);
    expect(qa(0.0045).checks.find((c) => c.id === "no_base_spurs")).toMatchObject({ ok: false, hard: true });
    expect(qa(0).ok).toBe(true);
  });
  it("a swapped, warped or recoloured product (the pixel check fails) fails; an allowed uniform match passes", () => {
    expect(stillQa({ ...base(), check: { status: "fail", mean: 30, p99: 120, pixels: 1000, note: "" } }, allowed).ok).toBe(false);
    expect(stillQa({ ...base(), gain: [1.3, 1, 0.8] }, allowed).ok).toBe(false);
    expect(stillQa({ ...base(), gain: [1.04, 1.04, 1.04] }, allowed).ok).toBe(true);
  });
  it("low contrast, too-small words, words over the product, invented words, wrong size, shadow toward the light fail", () => {
    const r = base();
    expect(stillQa({ ...r, words: [{ ...r.words[0], contrast: 3.2 }] }, allowed).ok).toBe(false);
    expect(stillQa({ ...r, words: [{ ...r.words[0], cap: MIN_HEADLINE * 1080 - 5 }] }, allowed).ok).toBe(false);
    expect(stillQa({ ...r, words: [{ ...r.words[0], box: { x: 320, y: 500, w: 200, h: 50 } }] }, allowed).ok).toBe(false);
    expect(stillQa({ ...r, words: [r.words[0], { ...r.words[1], text: "$19 (50% off)" }] }, allowed).ok).toBe(false);
    expect(stillQa({ ...r, width: 1000 }, allowed).ok).toBe(false);
    expect(stillQa({ ...r, castDx: -30 }, allowed).ok).toBe(false);
    expect(stillQa({ ...r, reflection: 0.3, surface: "linen" }, allowed).ok).toBe(false);
  });
  it("the name in the look's capitals is the same words", () => {
    const r = base();
    expect(stillQa({ ...r, words: [{ ...r.words[0], text: "COPPER COLOGNE" }, r.words[1]] }, allowed).ok).toBe(true);
  });
});

describe("one look system for images and videos (A7.5)", () => {
  it("the same pick for the same product and seed; a new image rotates away from the last look", () => {
    const input = { product: facts(), materials: [], category: "beauty", tone: null, tier: "mid" as const, photoScenes: false, seed: 4242 };
    const a = pickLook({ ...input, recent: [] });
    expect(pickLook({ ...input, recent: [] }).id).toBe(a.id);
    const b = pickLook({ ...input, recent: [a.id] });
    expect(b.family).not.toBe(a.family);
  });
  it("two products of one business can get different looks", () => {
    const dark = pickLook({ product: facts({ lightness: 0.1, colours: [{ hex: "#111111", share: 0.9 }] as never }), materials: [], category: "home", tone: null, tier: "high", photoScenes: false, seed: 7, recent: [] });
    const bright = pickLook({ product: facts({ lightness: 0.85, saturation: 0.7, colours: [{ hex: "#ff3366", share: 0.8 }] as never }), materials: [], category: "home", tone: null, tier: "low", photoScenes: false, seed: 7, recent: [] });
    expect(dark.id).not.toBe(bright.id);
  });
  it("the production background prompt names the look's set and an empty spot, never a product", () => {
    const set = STILL_SETS.luxe_dark[0];
    const p = stillScenePrompt("luxe_dark", set, { lightX: 0.2, category: "beauty" });
    expect(p).toMatch(/empty/);
    expect(p).toMatch(/from the left/);
  });
});

describe("A7.5 fix round 1", () => {
  const base = (): RenderReport => ({
    ratio: "4:5", width: 1080, height: 1350, expected: { width: 1080, height: 1350 }, product: { x: 300, y: 400, w: 480, h: 700 },
    check: { status: "pass", mean: 0.5, p99: 4, pixels: 1000, note: "" }, gain: [1.02, 1.02, 1.02],
    words: [{ role: "headline", text: "Copper Cologne", box: { x: 80, y: 90, w: 500, h: 60 }, cap: 48, contrast: 7 }, { role: "price", text: "$38", box: { x: 80, y: 170, w: 100, h: 30 }, cap: 22, contrast: 6 }],
    lightX: 0.25, castDx: 30, reflection: 0, surface: "matte", productLightness: 0.7, stageLightness: 0.4, safe: { top: 0.06, bottom: 0.06, side: 0.06 },
  });
  const allowed = { name: "Copper Cologne", price: "$38", initials: "SH", logo: false };
  it("a light colourless product avoids light sets; clear glass may stand on any look", () => {
    const white = avoidFamilies({ lightness: 0.85, saturation: 0.05 }, { clear: false, backdrop: 0.9 });
    expect(white.avoid).toEqual(expect.arrayContaining(["soft_pastel", "clean_minimal", "fresh_daylight"]));
    // clear glass shows the scene through it (same-product rule): any look
    expect(avoidFamilies({ lightness: 0.78, saturation: 0.3 }, { clear: true, backdrop: 0.92 }).avoid).toEqual([]);
    expect(avoidFamilies({ lightness: 0.3, saturation: 0.4 }, { clear: false, backdrop: 0.9 }).avoid).toEqual([]);
  });
  it("pickLook never picks an avoided family while another is in the running", () => {
    for (let seed = 0; seed < 20; seed++) {
      const pick = pickLook({ product: { lightness: 0.9, saturation: 0.05, colours: [{ hex: "#eeeeee", share: 1 }], shine: 0.1, aspect: 1, view: "eye" }, materials: [], category: "electronics", tone: "friendly", tier: "mid", suggested: null, photoScenes: false, seed: seed * 7919, recent: [], avoid: ["soft_pastel", "clean_minimal", "fresh_daylight"] });
      expect(["soft_pastel", "clean_minimal", "fresh_daylight"]).not.toContain(pick.family);
    }
  });
  it("a melted outline fails QA (a retry, not a note); a contrasting family is offered", () => {
    const r = { ...base(), edgeSeparation: EDGE_SEPARATION_MIN - 0.02 };
    const qa = stillQa(r, allowed);
    expect(qa.ok).toBe(false);
    expect(contrastFamily({ lightness: 0.85 }, "soft_pastel", false)).toBe("luxe_dark");
    expect(contrastFamily({ lightness: 0.2 }, "luxe_dark", false)).toBe("clean_minimal");
  });
  it("the hero is large: 4:5 and 9:16 zones are at least 55 % of the height", () => {
    const safe = imageSafe(["instagram"], 1080, 1920);
    const tall = stillLayout(1080, 1920, { align: "centre", text: "top", scale: 1 }, { safe, productAspect: 1.6, words: true, logo: true });
    expect(tall.product.h / 1920).toBeGreaterThanOrEqual(0.55);
    const portrait = stillLayout(1080, 1350, { align: "centre", text: "top", scale: 1 }, { safe: imageSafe(["instagram"], 1080, 1350), productAspect: 1.6, words: true, logo: true });
    expect(portrait.product.h / 1350).toBeGreaterThanOrEqual(0.55);
    expect(overlapsBox(tall.product, tall.text!)).toBe(false);
    expect(MIN_HEADLINE).toBeGreaterThanOrEqual(0.04);
  });
});

describe("recognisably the same product (owner decision 2026-12-19)", () => {
  const ok = { iou: 0.99, aspect: 0.003, deltaE: [3, 5], structure: 0.9, tile: 0.8, shown: true };
  it("a relit product with the same silhouette, colours and detail passes", () => {
    expect(sameProductVerdict(ok)).toEqual({ ok: true, failed: [] });
  });
  it("a changed silhouette, stretch, colour, detail or something over it fails, each named", () => {
    expect(sameProductVerdict({ ...ok, iou: SAME_PRODUCT.iouMin - 0.01 }).failed[0]).toMatch(/silhouette/);
    expect(sameProductVerdict({ ...ok, aspect: 0.05 }).failed[0]).toMatch(/proportions/);
    expect(sameProductVerdict({ ...ok, deltaE: [3, SAME_PRODUCT.deltaEMax + 1] }).failed[0]).toMatch(/colour/);
    // (owner: "maintain the colour") lightness may move within ΔE 9, the colour itself (a, b) only by deltaABMax
    expect(sameProductVerdict({ ...ok, deltaE: [8], deltaAB: [1] }).ok).toBe(true);
    expect(sameProductVerdict({ ...ok, deltaE: [5], deltaAB: [SAME_PRODUCT.deltaABMax + 0.5] }).failed[0]).toMatch(/hue or saturation/);
    expect(sameProductVerdict({ ...ok, halo: SAME_PRODUCT.haloMax + 0.01 }).failed[0]).toMatch(/halo/);
    expect(sameProductVerdict({ ...ok, labelHalo: SAME_PRODUCT.labelHaloMax + 0.01 }).failed[0]).toMatch(/around the label/);
    expect(SAME_PRODUCT.relight.wb).toBeLessThanOrEqual(0.01);
    expect(sameProductVerdict({ ...ok, tile: 0.2 }).failed[0]).toMatch(/part of the product/);
    expect(sameProductVerdict({ ...ok, shown: false }).ok).toBe(false);
  });
  it("a flat lay has no cube from above (it reads as a stray sticker)", () => {
    for (const set of Object.values(FLAT_SETS)) expect(set.props).not.toContain("cube");
  });
});
