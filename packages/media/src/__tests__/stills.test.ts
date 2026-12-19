/* A7.5: still images' pixels. What code measures on a product (synthetic photos with known values), the mask's quality,
   a composed still (the product's own pixels, words readable and never over the product), and the independent
   product check: a swapped, warped or recoloured product fails, the allowed uniform gain passes. */
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { lookPalette, LOOKS, MIN_CONTRAST } from "@contentbee/shared/rules/looks";
import { imageSafe, lookType, MIN_TYPE, overlapsBox, pickSet, stillLayout, stillParams, stillQa } from "@contentbee/shared/rules/still-design";
import { trimToAlpha } from "../looks";
import { checkStill, composeStill, composeStillFramed, maskQuality, measureProduct, sceneSpotStats } from "../stills";

const svg = (w: number, h: number, body: string, bg = "") => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${bg}${body}</svg>`)).png().toBuffer();
/** A warm orange "bottle" (left half lit, right half darker) on transparency, and the same as a photo on white. */
const BOTTLE = `<rect x="140" y="80" width="120" height="260" rx="20" fill="#e07020"/><rect x="200" y="80" width="60" height="260" fill="#a04a10"/><rect x="180" y="40" width="40" height="40" fill="#333"/>`;
const cutout = () => svg(400, 400, BOTTLE);
const photo = async () => sharp(await svg(400, 400, BOTTLE, `<rect width="400" height="400" fill="#ffffff"/>`)).jpeg({ quality: 95 }).toBuffer();

const words = { headline: "Copper Cologne", price: "$38", logo: { initials: "SH" }, fonts: { display: { family: "Sans", style: "Bold", path: null }, text: { family: "Sans", style: "", path: null } }, fallback: { font: "Sans", rtl: false } } as const;

describe("measuring a product (A7.5)", () => {
  it("measures box, orientation, temperature, contrast and evenness; never guesses", async () => {
    const m = await measureProduct(await photo(), await cutout());
    expect(m.resolution).toEqual({ width: 400, height: 400 });
    expect(m.box.x).toBeCloseTo(140 / 400, 1);
    expect(m.box.h).toBeGreaterThan(0.7);
    expect(m.orientation).toBe("upright");
    expect(m.temperature).toBe("warm");
    expect(m.contrast).toBeGreaterThan(0.05);
    // the left half lit, the right half darker: uneven light
    expect(m.measures.unevenness).toBeGreaterThan(0.28);
    expect(m.measures.cropped).toBe(false);
  });
  it("a cool, wide, evenly lit product measures as such", async () => {
    const c = await svg(400, 400, `<rect x="40" y="160" width="320" height="100" fill="#2060d0"/>`);
    const m = await measureProduct(await sharp(c).flatten({ background: "#fff" }).jpeg().toBuffer(), c);
    expect(m.orientation).toBe("wide");
    expect(m.temperature).toBe("cool");
    expect(m.measures.unevenness).toBeLessThan(0.1);
  });
});

describe("mask quality (A7.5)", () => {
  it("a clean outline is smooth with no specks; a speckled one counts its marks", async () => {
    const clean = await maskQuality(await cutout());
    expect(clean.roughness).toBeLessThan(1.3);
    expect(clean.islands).toBe(0);
    expect(clean.watermark).toBe(0);
    const specks = Array.from({ length: 12 }, (_, i) => `<rect x="${20 + i * 30}" y="${360 - (i % 3) * 10}" width="14" height="14" fill="#000"/>`).join("");
    const bad = await maskQuality(await svg(400, 400, BOTTLE + specks));
    expect(bad.islands).toBeGreaterThan(3);
    expect(bad.watermark).toBeGreaterThan(0.04);
  });
});

describe("a composed still (A7.5)", () => {
  const W = 540, H = 675;
  const make = async (family: "luxe_dark" | "clean_minimal") => {
    const c = await cutout();
    const params = stillParams(family, 77);
    const layout = stillLayout(W, H, params, { safe: imageSafe(["instagram"], W, H), productAspect: 1.4, words: true, logo: true });
    const set = pickSet(family, 77, "eye");
    const out = await composeStill({ width: W, height: H, family, set, palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 77, cutout: c, words: { ...words, type: lookType(family, params.type) }, ratio: "4:5" });
    return { c, out };
  };
  it("the product's own pixels, words readable (≥ 4.5:1, ≥ the minimum size) and never over the product", async () => {
    for (const family of ["luxe_dark", "clean_minimal"] as const) {
      const { c, out } = await make(family);
      expect(out.width).toBe(W);
      expect(out.report.check.status).toBe("pass");
      for (const w of out.report.words.filter((x) => x.role !== "logo")) {
        expect(overlapsBox(w.box, out.product!)).toBe(false);
        expect(w.contrast).toBeGreaterThanOrEqual(MIN_CONTRAST - 0.01);
        expect(w.cap).toBeGreaterThanOrEqual((w.role === "headline" ? MIN_TYPE.headline : MIN_TYPE.secondary) * Math.min(W, H) - 0.5);
      }
      const qa = stillQa(out.report, { name: words.headline, price: words.price, initials: "SH", logo: true });
      expect(qa.checks.filter((x) => !x.ok && x.hard)).toEqual([]);
      // the independent check passes with the gain the composer used
      expect((await checkStill(out.jpeg, { cutout: c, placed: out.product!, gain: out.gain })).status).toBe("pass");
      expect(LOOKS[family]).toBeTruthy();
    }
  });
  it("a swapped, warped or recoloured product fails the independent check; the allowed uniform gain passes", async () => {
    const { c, out } = await make("clean_minimal");
    const at = out.product!;
    const swap = async (png: Buffer) => sharp(out.jpeg).composite([{ input: await sharp(await trimToAlpha(png)).resize(at.w, at.h, { fit: "fill" }).png().toBuffer(), left: at.x, top: at.y }]).jpeg({ quality: 92 }).toBuffer();
    const other = await svg(400, 400, `<rect x="140" y="80" width="120" height="260" rx="20" fill="#20a060"/><rect x="180" y="40" width="40" height="40" fill="#333"/>`);
    expect((await checkStill(await swap(other), { cutout: c, placed: at, gain: out.gain })).status).toBe("fail");
    const warped = await sharp(c).resize(300, 400, { fit: "fill" }).extend({ left: 50, right: 50, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    expect((await checkStill(await swap(warped), { cutout: c, placed: at, gain: out.gain })).status).toBe("fail");
    const recoloured = await sharp(c).modulate({ hue: 90 }).png().toBuffer();
    expect((await checkStill(await swap(recoloured), { cutout: c, placed: at, gain: out.gain })).status).toBe("fail");
    // a uniform +4 % gain (inside EXPOSURE_MATCH) applied to the product, checked with that gain: passes
    const brighter = await sharp(c).linear([1.04, 1.04, 1.04, 1], [0, 0, 0, 0]).png().toBuffer();
    expect((await checkStill(await swap(brighter), { cutout: c, placed: at, gain: [1.04, 1.04, 1.04] })).status).toBe("pass");
  });
  it("the framed fallback keeps the whole photo's pixels exactly (no gain)", async () => {
    const W2 = 540, H2 = 540;
    const params = stillParams("fresh_daylight", 5);
    const layout = stillLayout(W2, H2, params, { safe: imageSafe(["instagram"], W2, H2), productAspect: 1, words: false, logo: false });
    const out = await composeStillFramed({ width: W2, height: H2, family: "fresh_daylight", set: pickSet("fresh_daylight", 5, "eye"), palette: lookPalette("fresh_daylight", 0, null, "#336699"), params, layout, seed: 5, photo: await photo(), words: null, ratio: "1:1" });
    expect(out.gain).toEqual([1, 1, 1]);
    expect(out.report.check.status).toBe("pass");
  });
});

describe("library scene stats (A7.5)", () => {
  it("a calm spot measures calm, a busy one busy", async () => {
    const calm = await svg(600, 600, "", `<rect width="600" height="600" fill="#d8cfc0"/>`);
    const stripes = Array.from({ length: 60 }, (_, i) => `<rect x="${i * 10}" y="0" width="5" height="600" fill="#111"/>`).join("");
    const busy = await svg(600, 600, stripes, `<rect width="600" height="600" fill="#eee"/>`);
    expect((await sceneSpotStats(calm, [0.6, 0.95])).spotBusy).toBeLessThan(0.05);
    expect((await sceneSpotStats(busy, [0.6, 0.95])).spotBusy).toBeGreaterThan(0.22);
  });
});
