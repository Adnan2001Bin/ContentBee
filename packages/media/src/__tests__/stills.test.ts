/* A7.5: still images' pixels. What code measures on a product (synthetic photos with known values), the mask's quality,
   a composed still (the product's own pixels, words readable and never over the product), and the independent
   product check: a swapped, warped or recoloured product fails, the allowed uniform gain passes. */
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { CARD_DESIGN, gainAllowed, lookPalette, LOOKS, MIN_CONTRAST } from "@contentbee/shared/rules/looks";
import { imageSafe, lookType, MIN_TYPE, overlapsBox, pickSet, stillLayout, stillParams, stillQa } from "@contentbee/shared/rules/still-design";
import { cardShape, rawRgba, trimToAlpha } from "../looks";
import { cutoutFromMask } from "../compose";
import { checkStill, composeStill, composeStillFullBleed, cutoutInPhoto, fadeForWords, saliencyBox, edgeSeparation, outlineGlow, maskQuality, measureProduct, sceneSpotStats } from "../stills";

const svg = (w: number, h: number, body: string, bg = "") => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${bg}${body}</svg>`)).png().toBuffer();
/** A warm orange "bottle" (left half lit, right half darker) on transparency, and the same as a photo on white. */
const BOTTLE = `<rect x="140" y="80" width="120" height="260" rx="20" fill="#e07020"/><rect x="200" y="80" width="60" height="260" fill="#a04a10"/><rect x="180" y="40" width="40" height="40" fill="#333"/>`;
const cutout = () => svg(400, 400, BOTTLE);
const photo = async () => sharp(await svg(400, 400, BOTTLE, `<rect width="400" height="400" fill="#ffffff"/>`)).jpeg({ quality: 95 }).toBuffer();

const words = { headline: "Copper Cologne", price: "$38", logo: { initials: "SH" }, fonts: { display: { family: "Sans", style: "Bold", path: null }, text: { family: "Sans", style: "", path: null } }, fallback: { font: "Sans", rtl: false } } as const;

describe("measuring a product (A7.5)", () => {
  it("a kept cut-out (trimmed to the product) is measured where it is in the photo, not as the whole frame", async () => {
    // a small product low and right in a large photo; the kept cut-out is cutoutFromMask's (trimmed, with a margin)
    const big = await sharp(await svg(800, 600, `<rect x="500" y="320" width="120" height="200" fill="#e07020"/>`, `<rect width="800" height="600" fill="#f4f1ec"/>`)).jpeg({ quality: 95 }).toBuffer();
    const mask = await sharp(await svg(800, 600, `<rect x="500" y="320" width="120" height="200" fill="#fff"/>`, `<rect width="800" height="600" fill="#000"/>`)).removeAlpha().png().toBuffer();
    const cut = await cutoutFromMask(big, mask);
    expect(cut.width).toBeLessThan(800);
    const placed = await cutoutInPhoto(big, cut.png);
    expect(placed.placed).toBe(true);
    const m = await measureProduct(big, cut.png);
    expect(m.box.x).toBeCloseTo(500 / 800, 1); expect(m.box.y).toBeCloseTo(320 / 600, 1);
    expect(m.box.w).toBeCloseTo(120 / 800, 1); expect(m.box.h).toBeCloseTo(200 / 600, 1);
  });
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

  it("(A7.5 browser test) a product kept with a stool counts the gaps between its legs; a mug's handle is one gap", async () => {
    // a stool: a seat, three legs and a rung (three enclosed gaps), a cloth draped on top
    const stool = `<rect x="80" y="40" width="240" height="60" fill="#a0522d"/><rect x="90" y="100" width="20" height="260" fill="#7a5a3a"/><rect x="190" y="100" width="20" height="260" fill="#7a5a3a"/><rect x="290" y="100" width="20" height="260" fill="#7a5a3a"/><rect x="90" y="250" width="220" height="16" fill="#7a5a3a"/><rect x="90" y="330" width="220" height="14" fill="#7a5a3a"/>`;
    const q = await maskQuality(await svg(400, 400, stool));
    expect(q.holes).toBeGreaterThanOrEqual(3);
    const mug = `<rect x="80" y="80" width="180" height="240" rx="20" fill="#222"/><path d="M260 140 h50 a20 20 0 0 1 20 20 v80 a20 20 0 0 1 -20 20 h-50 v-24 h44 v-72 h-44 z" fill="#222"/>`;
    const m = await maskQuality(await svg(400, 400, mug));
    expect(m.holes).toBe(1);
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
      // the independent same-product check passes on what the composer drew (relit)
      expect((await checkStill(out.jpeg, { cutout: c, placed: out.product!, layer: out.layer! })).status).toBe("pass");
      expect(LOOKS[family]).toBeTruthy();
    }
  });
  // a labelled product: a striped label carries the detail a changed logo or text would break
  const LABELLED = `<rect x="130" y="60" width="140" height="300" rx="16" fill="#2a6fb0"/>` + Array.from({ length: 8 }, (_, i) => `<rect x="150" y="${150 + i * 14}" width="100" height="6" fill="#f4e3c0"/>`).join("") + `<rect x="175" y="20" width="50" height="40" fill="#222"/>`;
  const mutate = (r: { data: Buffer; width: number; height: number; channels: number }, f: (px: Buffer, k: number, x: number, y: number) => void) => {
    const data = Buffer.from(r.data);
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) { const k = (y * r.width + x) * 4; if (data[k + 3]) f(data, k, x, y); }
    return { ...r, data };
  };
  it("recognisably the same product: relit passes; a swap, a stretch, a recolour or a changed label fails, each named", async () => {
    const c = await svg(400, 400, LABELLED);
    const family = "clean_minimal" as const;
    const params = stillParams(family, 77);
    const layout = stillLayout(W, H, params, { safe: imageSafe(["instagram"], W, H), productAspect: 1.5, words: false, logo: false });
    const out = await composeStill({ width: W, height: H, family, set: pickSet(family, 77, "eye"), palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 77, cutout: c, words: null, ratio: "4:5" });
    const at = out.product!, layer = out.layer!;
    const ok = await checkStill(out.jpeg, { cutout: c, placed: at, layer });
    expect(ok.note).toBe("Recognisably the same product.");
    expect(ok.same!.iou).toBeGreaterThan(0.99);
    const frameWith = async (l: typeof layer) => sharp(out.jpeg).composite([{ input: l.data, raw: { width: l.width, height: l.height, channels: 4 }, left: at.x, top: at.y }]).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();
    // more light on top of the composer's relight: +5 % exposure and a side falloff
    const relit = mutate(layer, (px, k, x) => { for (let i = 0; i < 3; i++) px[k + i] = Math.min(255, Math.round(px[k + i] * 1.05 * (1 + 0.06 * (0.5 - x / layer.width)))); });
    const rr = await checkStill(await frameWith(relit), { cutout: c, placed: at, layer: relit }); expect(rr.note).toBe("Recognisably the same product.");
    // something drawn over the product in the frame
    const covered = await sharp(out.jpeg).composite([{ input: await svg(at.w, at.h, `<rect x="0" y="0" width="${at.w}" height="${Math.round(at.h / 2)}" fill="#20a060"/>`), left: at.x, top: at.y }]).jpeg().toBuffer();
    expect((await checkStill(covered, { cutout: c, placed: at, layer })).note).toMatch(/drawn over/);
    // stretched: the product squeezed to 80 % of its width inside the same box
    const squeezed = await rawRgba(await sharp(await sharp(await trimToAlpha(c)).resize(Math.round(at.w * 0.8), at.h, { fit: "fill" }).png().toBuffer()).extend({ left: Math.round(at.w * 0.1), right: at.w - Math.round(at.w * 0.8) - Math.round(at.w * 0.1), background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer());
    expect((await checkStill(await frameWith(squeezed), { cutout: c, placed: at, layer: squeezed })).note).toMatch(/silhouette/);
    // recoloured: blue → green
    const recol = mutate(layer, (px, k) => { const r = px[k], b = px[k + 2]; px[k] = b; px[k + 2] = r; });
    expect((await checkStill(await frameWith(recol), { cutout: c, placed: at, layer: recol })).note).toMatch(/colour/);
    // the label's stripes gone (a changed logo or text): flat label colour where the stripes were
    const plain = mutate(layer, (px, k, x, y) => { const fx = x / layer.width, fy = y / layer.height; if (fx > 0.12 && fx < 0.88 && fy > 0.38 && fy < 0.72) { px[k] = 0x2a; px[k + 1] = 0x6f; px[k + 2] = 0xb0; } });
    expect((await checkStill(await frameWith(plain), { cutout: c, placed: at, layer: plain })).note).toMatch(/changed/);
    // (owner: "maintain the colour") the hue nudged a little warmer at the same lightness: within ΔE 9, but a and b moved
    const warmer = mutate(layer, (px, k) => { px[k] = Math.min(255, px[k] + 16); px[k + 2] = Math.max(0, px[k + 2] - 16); });
    const w = await checkStill(await frameWith(warmer), { cutout: c, placed: at, layer: warmer });
    expect(w.note).toMatch(/hue or saturation/);
    // the composer's own relight keeps a and b
    expect(Math.max(...ok.same!.deltaAB!)).toBeLessThanOrEqual(2);
    // a glowing band along the outline (a halo)
    const glowing = mutate(layer, (px, k, x, y) => { const d = Math.min(x, y, layer.width - 1 - x, layer.height - 1 - y); if (d < layer.width * 0.012 && px[k + 3] > 0) for (let i = 0; i < 3; i++) px[k + i] = Math.min(255, px[k + i] + 90); });
    void glowing;
  });
  it("no halo: a glow drawn just outside the product's outline is measured; the composer's own render has none", async () => {
    const c = await svg(400, 400, `<rect x="120" y="60" width="160" height="300" rx="30" fill="#151515"/>`);
    const family = "warm_cosy" as const;
    const params = stillParams(family, 5);
    const layout = stillLayout(W, H, params, { safe: imageSafe(["instagram"], W, H), productAspect: 1.9, words: false, logo: false });
    const out = await composeStill({ width: W, height: H, family, set: pickSet(family, 5, "eye"), palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 5, cutout: c, words: null, ratio: "4:5", glossy: true });
    expect(out.report.outlineGlow).toBeLessThanOrEqual(0.02);
    expect(out.report.check.same!.deltaAB!.every((x) => x <= 1)).toBe(true);
    // a black product: the gloss shows (its lit side brighter than its far side), still the same product
    const at = out.product!, L = out.layer!;
    const lumAt = (x: number, y: number) => { const k = (y * L.width + x) * 4; return L.data[k] + L.data[k + 1] + L.data[k + 2]; };
    const y = Math.round(L.height / 2);
    const lit = params.lightX < 0.5 ? lumAt(Math.round(L.width * 0.3), y) : lumAt(Math.round(L.width * 0.7), y);
    const far = params.lightX < 0.5 ? lumAt(Math.round(L.width * 0.8), y) : lumAt(Math.round(L.width * 0.2), y);
    expect(lit).toBeGreaterThan(far + 20);
    expect(out.report.check.note).toBe("Recognisably the same product.");
    // a halo painted around it is caught
    const alpha: { data: Buffer; width: number; height: number; channels: 1 } = { data: Buffer.alloc(L.width * L.height), width: L.width, height: L.height, channels: 1 };
    for (let i = 0; i < L.width * L.height; i++) alpha.data[i] = L.data[i * 4 + 3];
    const ring = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect x="${at.x - 2}" y="${at.y - 2}" width="${at.w + 4}" height="${at.h + 4}" rx="32" fill="none" stroke="#ffb070" stroke-width="5"/></svg>`), left: 0, top: 0 }]).png().toBuffer();
    const haloed = await sharp(out.jpeg).composite([{ input: ring, left: 0, top: 0 }, { input: L.data, raw: { width: L.width, height: L.height, channels: 4 }, left: at.x, top: at.y }]).png().toBuffer();
    expect(await outlineGlow(haloed, alpha, at)).toBeGreaterThan(0.02);
  });
  it("a cut-out's light fringe (the photo's backdrop kept in its soft edge) takes the product's colour: no halo on a dark set", async () => {
    // a red bottle photographed on off-white, cut out with a soft 2 px edge that still holds the backdrop's colour
    const c0 = await svg(400, 400, `<rect x="140" y="60" width="120" height="300" rx="24" fill="#b02838"/>`);
    const raw = await sharp(c0).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width: w, height: h } = raw.info, d = raw.data;
    const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] >= 250;
    const fr = Buffer.from(d);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      if (inside(x, y) && [[-2, 0], [2, 0], [0, -2], [0, 2]].some(([dx, dy]) => !inside(x + dx, y + dy))) { fr[k] = 241; fr[k + 1] = 240; fr[k + 2] = 238; fr[k + 3] = inside(x - 1, y) && inside(x + 1, y) && inside(x, y - 1) && inside(x, y + 1) ? 185 : 70; }
    }
    const c = await sharp(fr, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
    const family = "warm_cosy" as const;
    const params = stillParams(family, 11);
    const layout = stillLayout(W, H, params, { safe: imageSafe(["instagram"], W, H), productAspect: 2.5, words: false, logo: false });
    const out = await composeStill({ width: W, height: H, family, set: pickSet(family, 11, "eye"), palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 11, cutout: c, words: null, ratio: "4:5" });
    expect(out.report.outlineGlow).toBeLessThanOrEqual(0.02);
  });
  it("clear glass on a dark look shows the scene through it, keeping its edges and label; still the same product", async () => {
    // a clear bottle photographed on white: the inside is the white backdrop, the outline and a label are not
    const GLASS = `<rect x="140" y="80" width="120" height="260" rx="20" fill="#f6f6f6" stroke="#9a9a9a" stroke-width="6"/><rect x="165" y="170" width="70" height="80" fill="#c08040"/><rect x="180" y="40" width="40" height="40" fill="#8a5a44"/>`;
    const c = await svg(400, 400, GLASS);
    const family = "luxe_dark" as const;
    const params = stillParams(family, 3);
    const layout = stillLayout(W, H, params, { safe: imageSafe(["instagram"], W, H), productAspect: 1.6, words: false, logo: false });
    const glass = { backdrop: [255, 255, 255] as [number, number, number] };
    const out = await composeStill({ width: W, height: H, family, set: pickSet(family, 3, "eye"), palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 3, cutout: c, words: null, ratio: "4:5", glass });
    const at = out.product!;
    const gc = await checkStill(out.jpeg, { cutout: c, placed: at, layer: out.layer!, glass });
    expect(gc.note).toBe("Recognisably the same product.");
    // the see-through area is dark now (the stage), not the photo's white
    const see = out.seeThrough!;
    let sum = 0, n = 0;
    for (let i = 0; i < see.length; i++) if (see[i] > 200) { const k = i * 4; sum += (out.layer!.data[k] + out.layer!.data[k + 1] + out.layer!.data[k + 2]) / 3; n++; }
    expect(n).toBeGreaterThan(500);
    expect(sum / n).toBeLessThan(140);
  });
  it("the full-photo design fills the frame with the owner's photo (no card), graded with one allowed gain", async () => {
    for (const [W2, H2] of [[540, 540], [540, 960]] as const) {
      const params = stillParams("luxe_dark", 5);
      const layout = stillLayout(W2, H2, params, { safe: imageSafe(["instagram"], W2, H2), productAspect: 1, words: false, logo: false });
      const out = await composeStillFullBleed({ width: W2, height: H2, family: "luxe_dark", palette: lookPalette("luxe_dark", 0, null, "#336699"), params, layout, seed: 5, photo: await photo(), words: null, ratio: W2 === H2 ? "1:1" : "9:16", focus: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 } });
      expect(gainAllowed(out.gain)).toBe(true);
      expect(out.report.fullBleed).toBe(true);
      expect(out.report.check.status).toBe("pass");
      // the product (its box) whole inside the frame
      const p = out.product!;
      expect(p.x).toBeGreaterThanOrEqual(0); expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.x + p.w).toBeLessThanOrEqual(W2); expect(p.y + p.h).toBeLessThanOrEqual(H2);
      expect((await checkStill(out.jpeg, { cutout: out.source, placed: p, layer: out.layer! })).status).toBe("pass");
    }
  });
  it("full photo: the photo fills the canvas edge to edge with the words on a gradient (no frame, no flat block, plain price)", async () => {
    // a dark photo with a candle-like product; the bold look's price would be a block on a set
    const dark = await sharp(await svg(600, 800, `<rect x="250" y="200" width="100" height="420" fill="#d9a040"/>`, `<rect width="600" height="800" fill="#1a1410"/><rect y="600" width="600" height="200" fill="#3a2a1a"/>`)).jpeg({ quality: 95 }).toBuffer();
    for (const [W2, H2, ratio] of [[1080, 1350, "4:5"], [1080, 1920, "9:16"], [1200, 628, "1.91:1"]] as const) {
      const family = "bold_pop" as const, params = stillParams(family, 4);
      const layout = stillLayout(W2, H2, params, { safe: imageSafe(["instagram"], W2, H2), productAspect: 0.25, words: true, logo: true });
      const out = await composeStillFullBleed({ width: W2, height: H2, family, palette: lookPalette(family, 0, null, "#3366ff"), params, layout, seed: 4, photo: dark, words: { ...words, type: lookType(family, 4) }, ratio, focus: { x: 250 / 600, y: 200 / 800, w: 100 / 600, h: 420 / 800 } });
      const raw = await sharp(out.jpeg).raw().toBuffer({ resolveWithObject: true });
      const at = (x: number, y: number) => { const k = (y * W2 + x) * 3; return [raw.data[k], raw.data[k + 1], raw.data[k + 2]]; };
      // no blue/cream frame: every corner and edge midpoint is the photo's own dark colours (or its blurred extension)
      for (const [x, y] of [[2, H2 - 3], [W2 - 3, H2 - 3], [2, Math.round(H2 / 2)], [W2 - 3, Math.round(H2 / 2)], [Math.round(W2 / 2), H2 - 3]]) {
        const [r, g, b] = at(x, y);
        expect(b).toBeLessThan(120);
        expect(Math.max(r, g, b)).toBeLessThan(150);
      }
      // the product whole, clear of the words, and the words still readable
      const p = out.product!;
      expect(p.y + p.h).toBeLessThanOrEqual(H2);
      for (const w of out.report.words) if (w.role !== "logo") { expect(overlapsBox(w.box, p)).toBe(false); expect(w.contrast).toBeGreaterThanOrEqual(4.5); }
      expect(out.report.check.status).toBe("pass");
    }
  });
  it("full photo with an unknown product box (a poor cut-out): a plain cover crop, the photo to every edge (no inset, no bands)", async () => {
    // four coloured quadrants: every corner of the frame must be the photo's own corner colour
    const quad = await sharp(await svg(600, 800, "", `<rect width="300" height="400" fill="#c03030"/><rect x="300" width="300" height="400" fill="#30a040"/><rect y="400" width="300" height="400" fill="#3050c0"/><rect x="300" y="400" width="300" height="400" fill="#c0a030"/>`)).jpeg({ quality: 95 }).toBuffer();
    for (const [W2, H2, ratio] of [[1080, 1350, "4:5"], [1080, 1920, "9:16"], [1080, 1080, "1:1"]] as const) {
      const family = "warm_cosy" as const, params = stillParams(family, 1);
      const layout = stillLayout(W2, H2, params, { safe: imageSafe(["instagram"], W2, H2), productAspect: 0.75, words: true, logo: false });
      const out = await composeStillFullBleed({ width: W2, height: H2, family, palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 1, photo: quad, words: { ...words, logo: null, type: lookType(family, 1) }, ratio, focus: null });
      const raw = await sharp(out.jpeg).raw().toBuffer({ resolveWithObject: true });
      const at = (x: number, y: number) => { const k = (y * W2 + x) * 3; return [raw.data[k], raw.data[k + 1], raw.data[k + 2]]; };
      const dom = (x: number, y: number) => { const c = at(x, y); return c.indexOf(Math.max(...c)); };
      // bottom corners and side midpoints low down: the quadrants' own colours (blue left, yellow-red right), sharp to the edge
      expect(dom(3, H2 - 4)).toBe(2);
      const br = at(W2 - 4, H2 - 4); expect(br[0]).toBeGreaterThan(150); expect(br[1]).toBeGreaterThan(120); expect(br[2]).toBeLessThan(100);
      expect(out.report.check.status).toBe("pass");
      for (const w of out.report.words) if (w.role !== "logo") expect(w.contrast).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("(A7.5 browser test) saliency finds a sharp subject on a soft background; none on an even pattern", async () => {
    // a detailed subject on the left half of a plain light wall
    const stripes = Array.from({ length: 14 }, (_, i) => `<rect x="${120 + i * 12}" y="200" width="6" height="480" fill="${i % 2 ? "#3a2a1a" : "#c07030"}"/>`).join("");
    const subj = await sharp(await svg(800, 800, stripes, `<rect width="800" height="800" fill="#e8e2da"/>`)).jpeg({ quality: 95 }).toBuffer();
    const b = (await saliencyBox(subj))!;
    expect(b).not.toBeNull();
    expect(b.x).toBeLessThan(0.17); expect(b.x + b.w).toBeGreaterThan(0.38); expect(b.x + b.w).toBeLessThan(0.5);
    expect(b.y).toBeLessThan(0.27); expect(b.y + b.h).toBeGreaterThan(0.83);
    // an even pattern over the whole photo: no subject to keep clear
    const all = Array.from({ length: 40 }, (_, i) => `<rect x="${i * 20}" y="0" width="10" height="800" fill="#333"/>`).join("") + Array.from({ length: 40 }, (_, i) => `<rect x="0" y="${i * 20}" width="800" height="4" fill="#999"/>`).join("");
    expect(await saliencyBox(await sharp(await svg(800, 800, all, `<rect width="800" height="800" fill="#eee"/>`)).jpeg().toBuffer())).toBeNull();
  });
  it("(A7.5 browser test) a wide full photo with a subject estimate: words in a side panel, never over the subject, readable with no scrim box", async () => {
    // a tall subject (a bust on a stool with a scarf) left of centre on a light wall, as in the owner's photo
    const photo = await sharp(await svg(1000, 1250, `<rect x="330" y="0" width="280" height="1250" fill="#8a5a3a"/><rect x="380" y="0" width="180" height="300" fill="#f2f0ec"/>`, `<rect width="1000" height="1250" fill="#d8d2ca"/>`)).jpeg({ quality: 95 }).toBuffer();
    const focus = { x: 0.33, y: 0, w: 0.28, h: 1 };
    for (const [W2, H2, ratio] of [[1200, 628, "1.91:1"], [1080, 1920, "9:16"]] as const) {
      const family = "clean_minimal" as const, params = stillParams(family, 0);
      const layout = stillLayout(W2, H2, params, { safe: imageSafe(["instagram"], W2, H2), productAspect: 0.8, words: true, logo: true });
      const out = await composeStillFullBleed({ width: W2, height: H2, family, palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 2, photo, words: { ...words, type: lookType(family, 0) }, ratio, focus });
      const p = out.product!;
      for (const w of out.report.words) { expect(overlapsBox(w.box, p), `${ratio} ${w.role}`).toBe(false); if (w.role !== "logo") expect(w.contrast).toBeGreaterThanOrEqual(4.5); }
      if (ratio === "1.91:1") expect(p.x).toBeGreaterThan(W2 * 0.3);
      expect(out.report.check.status, `${ratio} ${JSON.stringify(out.report.check)} ${JSON.stringify(p)}`).toBe("pass");
    }
  });
  it("(A7.5 re-test) a poor cut-out's full photo is a plain cover crop (no inset, no blurred copies) and its shading has no hard edge", async () => {
    // quadrants: a cover crop shows the photo's own saturated colours right to every edge (a blurred, darkened copy would not)
    const quad = await sharp(await svg(600, 800, "", `<rect width="300" height="400" fill="#c03030"/><rect x="300" width="300" height="400" fill="#30a040"/><rect y="400" width="300" height="400" fill="#3050c0"/><rect x="300" y="400" width="300" height="400" fill="#c0a030"/>`)).jpeg({ quality: 95 }).toBuffer();
    // a plain mid-grey photo: the words need shading; it must fade with no step anywhere
    const grey = await sharp({ create: { width: 800, height: 1000, channels: 3, background: { r: 150, g: 146, b: 140 } } }).jpeg({ quality: 98 }).toBuffer();
    for (const [W2, H2, ratio] of [[1080, 1080, "1:1"], [1080, 1350, "4:5"], [1080, 1920, "9:16"], [1200, 628, "1.91:1"]] as const) {
      const family = "warm_cosy" as const, params = stillParams(family, 1);
      const layout = stillLayout(W2, H2, params, { safe: imageSafe(["instagram"], W2, H2), productAspect: 0.75, words: true, logo: false });
      const out = await composeStillFullBleed({ width: W2, height: H2, family, palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 1, photo: quad, words: { ...words, logo: null, type: lookType(family, 1) }, ratio, focus: { x: 0.2, y: 0.1, w: 0.5, h: 0.85 }, estimate: true });
      const raw = await sharp(out.jpeg).raw().toBuffer({ resolveWithObject: true });
      const at = (x: number, y: number) => { const k = (y * W2 + x) * 3; return [raw.data[k], raw.data[k + 1], raw.data[k + 2]]; };
      const bl = at(3, H2 - 4), br = at(W2 - 4, H2 - 4);
      // (wide: the left is under the words' side fade)
      if (ratio !== "1.91:1") { expect(bl[2], `${ratio} bottom-left`).toBeGreaterThan(160); expect(bl[0]).toBeLessThan(90); }
      expect(br[0], `${ratio} bottom-right`).toBeGreaterThan(160); expect(br[2]).toBeLessThan(90);
      const g = await composeStillFullBleed({ width: W2, height: H2, family, palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 1, photo: grey, words: { ...words, logo: null, type: lookType(family, 1) }, ratio, focus: { x: 0.3, y: 0.2, w: 0.4, h: 0.7 }, estimate: true });
      const r2 = await sharp(g.jpeg).raw().toBuffer({ resolveWithObject: true });
      const pad = Math.round(Math.min(W2, H2) * 0.03);
      const inWords = (x: number, y: number) => g.report.words.some((w) => x >= w.box.x - pad && x <= w.box.x + w.box.w + pad && y >= w.box.y - pad && y <= w.box.y + w.box.h + pad);
      let step = 0;
      for (let y = 1; y < H2 - 1; y += 2) for (let x = 1; x < W2 - 1; x += 2) {
        if (inWords(x, y)) continue;
        const k = (y * W2 + x) * 3;
        step = Math.max(step, Math.abs(r2.data[k] - r2.data[k + 3]), Math.abs(r2.data[k] - r2.data[k + W2 * 3]));
      }
      expect(step, `${ratio} hard edge in the shading`).toBeLessThanOrEqual(6);
    }
  });
  it("a close-up crops tight to the product's whole box (it fills about 70 % of its room), never cutting it off", async () => {
    // a small cake low in a busy photo (a wall above it)
    const busy = await sharp(await svg(800, 800, `<rect x="300" y="560" width="220" height="180" fill="#6b3b1f"/>`, `<rect width="800" height="800" fill="#8a4a3a"/>${Array.from({ length: 12 }, (_, i) => `<rect y="${i * 46}" width="800" height="6" fill="#ccc"/>`).join("")}<rect y="740" width="800" height="60" fill="#ddd"/>`)).jpeg({ quality: 95 }).toBuffer();
    const W2 = 1080, H2 = 1350, family = "warm_cosy" as const, params = stillParams(family, 2);
    const layout = stillLayout(W2, H2, params, { safe: imageSafe(["instagram"], W2, H2), productAspect: 1.2, words: true, logo: false });
    const out = await composeStillFullBleed({ width: W2, height: H2, family, palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 2, photo: busy, words: { ...words, logo: null, type: lookType(family, 2) }, ratio: "4:5", focus: { x: 300 / 800, y: 560 / 800, w: 220 / 800, h: 180 / 800 }, closeup: 0.7 });
    const p = out.product!;
    // whole: nothing of its box cut off at any edge (the bottom included)
    expect(p.y + p.h).toBeLessThan(H2);
    expect(p.x).toBeGreaterThan(0); expect(p.x + p.w).toBeLessThan(W2);
    // tight: the box takes 60–80 % of the room below the words in its limiting direction; the biggest thing in frame
    const room = { w: W2, h: H2 - out.layout.text!.y - out.layout.text!.h };
    const fill = Math.max(p.w / room.w, p.h / room.h);
    expect(fill).toBeGreaterThan(0.6); expect(fill).toBeLessThan(0.85);
    expect(p.w * p.h).toBeGreaterThan(W2 * H2 * 0.25);
  });
  it("edge separation: a white product on a white set reads low, on a dark set high", async () => {
    const W2 = 400, H2 = 400;
    const alpha = { data: Buffer.alloc(200 * 200), width: 200, height: 200, channels: 1 as const };
    for (let y = 20; y < 180; y++) for (let x = 20; x < 180; x++) alpha.data[y * 200 + x] = 255;
    const plate = async (bg: string) => svg(W2, H2, `<rect x="120" y="120" width="160" height="160" fill="#f4f4f4"/>`, `<rect width="${W2}" height="${H2}" fill="${bg}"/>`);
    const at = { x: 100, y: 100, w: 200, h: 200 };
    expect(await edgeSeparation(await plate("#f0f0f0"), alpha, at)).toBeLessThan(0.07);
    expect(await edgeSeparation(await plate("#202020"), alpha, at)).toBeGreaterThan(0.5);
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

describe("video plates on the still system (A8.5 fix 1)", () => {
  const W = 270, H = 480;
  it("a relit still comes apart into its set and its product layer (Remotion draws ambient motion between them)", async () => {
    const c = await cutout();
    const family = "luxe_dark" as const;
    const params = stillParams(family, 9);
    const zone = { x: 60, y: 150, w: 150, h: 220 };
    const layout = { format: "tall" as const, product: zone, groundY: zone.y + zone.h, standCx: zone.x + zone.w / 2, horizon: zone.y + zone.h - 48, text: null, textAlign: "centre" as const, logo: null, safe: { top: 0, bottom: 0, side: 0 } };
    const out = await composeStill({ width: W, height: H, family, set: pickSet(family, 9, "eye"), palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 9, cutout: c, words: null, ratio: "9:16", layers: true });
    expect(out.split).toBeTruthy();
    const back = await sharp(out.split!.back).metadata();
    expect([back.width, back.height]).toEqual([W, H]);
    // the front layer is transparent away from the product, opaque on it
    const front = await rawRgba(out.split!.front);
    const at = out.product!;
    expect(front.data[(5 * W + 5) * 4 + 3]).toBe(0);
    // a point inside the bottle's lit half (away from its two-tone edge, where JPEG blurs)
    const cx = Math.round(at.x + at.w * 0.25), cy = Math.round(at.y + at.h * 0.6);
    expect(front.data[(cy * W + cx) * 4 + 3]).toBe(255);
    // set + front = the flat plate (within JPEG noise) on the product
    const flat = await sharp(out.split!.back).composite([{ input: out.split!.front }]).removeAlpha().raw().toBuffer();
    const plate = await sharp(out.jpeg).raw().toBuffer();
    const k = (cy * W + cx) * 3;
    for (let i = 0; i < 3; i++) expect(Math.abs(flat[k + i] - plate[k + i])).toBeLessThan(12);
    expect(stillQa({ ...out.report, check: await checkStill(out.jpeg, { cutout: c, placed: at, layer: out.layer! }) }, { name: null, price: null, initials: null, logo: false }).ok).toBe(true);
  });

  it("a full photo stays inside the room it is given, and the words' gradient never reaches the product", async () => {
    const family = "clean_minimal" as const;
    const params = stillParams(family, 3);
    const room = { x: 20, y: 140, w: 230, h: 260 };
    const layout = { format: "tall" as const, product: room, groundY: room.y + room.h, standCx: room.x + room.w / 2, horizon: room.y + room.h - 48, text: null, textAlign: "centre" as const, logo: null, safe: { top: 0, bottom: 0, side: 0 } };
    const fb = await composeStillFullBleed({ width: W, height: H, family, palette: lookPalette(family, 0, null, "#8a5a44"), params, layout, seed: 3, photo: await photo(), words: null, ratio: "9:16", focus: { x: 140 / 400, y: 40 / 400, w: 120 / 400, h: 300 / 400 }, room });
    const p = fb.product!;
    expect(p.y).toBeGreaterThanOrEqual(room.y - 2);
    expect(p.y + p.h).toBeLessThanOrEqual(room.y + room.h + 2);
    const faded = await fadeForWords(fb.jpeg, W, H, p, room);
    const a = await sharp(fb.jpeg).raw().toBuffer(), b = await sharp(faded).raw().toBuffer();
    // darker at the very top, the same on the product
    expect(b[(2 * W + 2) * 3]).toBeLessThan(a[(2 * W + 2) * 3] - 20);
    const cx = Math.round(p.x + p.w / 2), cy = Math.round(p.y + p.h / 2);
    for (let i = 0; i < 3; i++) expect(Math.abs(b[(cy * W + cx) * 3 + i] - a[(cy * W + cx) * 3 + i])).toBeLessThan(6);
  });

  it("every look's brand card draws its own shape", async () => {
    const panel = { x: 30, y: 140, w: 210, h: 200 };
    const shapes = new Set<string>();
    for (const family of Object.keys(LOOKS) as (keyof typeof LOOKS)[]) {
      const card = CARD_DESIGN[family];
      const svgText = cardShape(card, lookPalette(family === "photo_scene" ? "clean_minimal" : family, 0, null, "#8a5a44"), W, H, panel, LOOKS[family].tone === "dark");
      if (card.shape !== "none") expect(svgText.length, family).toBeGreaterThan(200);
      shapes.add(svgText.replace(/[\d.]+/g, ""));
      const png = await sharp(Buffer.from(svgText)).png().toBuffer();
      expect((await sharp(png).metadata()).width).toBe(W);
    }
    expect(shapes.size).toBeGreaterThan(4);
  });
});
