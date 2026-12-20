/* Still images in the look system (A7.5, specs/ai/architecture.md §23), with sharp and SVG (librsvg): no image service.

   1. What the product is (code measures; `measureProduct`): its colours, brightness, contrast, colour temperature, the
      photo's resolution, the product's box, shape and orientation, see-through and shine, detail; the photo's sharpness,
      exposure, light evenness and clutter (the owner's tips). `maskQuality`: is the cut-out's outline good enough.
   2. A built, lit environment per look (`drawStillSet`): a plinth, steps, blocks, a slab, a table or the floor; a wall
      with a diagonal split, an arch, window-pane or leaf or blind light (a gobo), a sweep or bokeh; a surface texture
      (linen, paper, wood, concrete, stone; glossy floors reflect); simple props beside the product (spheres, a dried
      sprig, stones, a leaf, a cube, sparkles). One key light: its side lights the stand's faces, the gobo and the cast
      shadows.
   3. `composeStill`: the owner's product (its own pixels, one capped uniform gain) on the set with a contact shadow,
      a cast shadow leaning away from the light, a reflection on glossy floors and a rim on dark stages, each on its own
      layer under the product; then the words in the look's type with measured contrast (no rounded boxes; a feathered
      scrim only when the background can't give 4.5:1). Nothing is ever drawn over the product.
   4. `checkStill`: the product's pixels against the owner's photo re-derived independently (the allowed gain only). */
import sharp, { type OverlayOptions } from "sharp";
import { contrastRatio, exposureGain, hexToRgb, LOOKS, readableInk, rgbToHsl, labelColours, luminance, type Gain, type LookFamily, type LookType, type Palette, type PhotoView, type ProductLookFacts, type Rgb } from "@contentbee/shared/rules/looks";
import { fitInBox, type Box, type ImageCheck } from "@contentbee/shared/rules/images";
import type { PhotoMeasures, MaskQuality, RenderReport, StillLayout, StillParams, StillSet, SceneStats, Surface } from "@contentbee/shared/rules/still-design";
import { MIN_HEADLINE, MIN_TYPE, overlapsBox, SAME_PRODUCT, sameProductVerdict } from "@contentbee/shared/rules/still-design";
import { checkProduct, dropBaseSpurs, fitScene, footprint, type Composed, type Raw } from "./compose";
import { applyGain, backStats, boxLightness, ellipse, productFacts, photoQuality, rawRgba, reflectionLayer, rng, sameSolid, silhouette, trimToAlpha } from "./looks";
import type { PhotoQuality } from "@contentbee/shared/rules/look-params";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const f1 = (n: number) => (Math.round(n * 10) / 10).toString();
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const ENCODE = { quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true } as const;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const svgOpen = (W: number, H: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
const blurDef = (id: string, sd: number) => `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${f1(Math.max(0.1, sd))}"/></filter>`;

/* =====================================================================================
   Colour helpers
   ===================================================================================== */

const toHex = (c: readonly number[]) => `#${c.slice(0, 3).map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("")}`;
/** A colour lightened (k > 0, toward white) or darkened (k < 0, toward black). */
export function shadeHex(hex: string, k: number): string {
  const c = hexToRgb(hex);
  return toHex(c.map((v) => (k >= 0 ? v + (255 - v) * k : v * (1 + k))));
}
const mix = (a: string, b: string, t: number) => { const x = hexToRgb(a), y = hexToRgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };

/* =====================================================================================
   1. Measuring the product and the mask
   ===================================================================================== */

export type ProductMeasure = {
  facts: ProductLookFacts;
  quality: PhotoQuality;
  measures: PhotoMeasures;
  /** RMS luminance contrast on the product (0–1). */
  contrast: number;
  /** Red-blue balance of the product's pixels (−1 cool … +1 warm) and its class. */
  warmth: number;
  temperature: "warm" | "neutral" | "cool";
  resolution: { width: number; height: number };
  /** The product's box in the photo (shares) and its orientation. */
  box: { x: number; y: number; w: number; h: number };
  orientation: "upright" | "wide" | "square";
  /** (A7.5 fix 1) The photo's backdrop lightness (mean luminance outside the cut-out, 0–1): clear glass shows it. */
  backdrop: number;
  /** The backdrop's mean colour (clear glass shows it: its see-through area is found by it). */
  backdropRgb: Rgb;
  /** (A7.5 fix 1) The cut-out holds a second large part apart from the main one (a stand, a stool): its share of the
   *  main part (0 when one piece). */
  secondPart: number;
};

/** Everything code can measure on the photo and its cut-out (same size). `edgeHit`: the cut-out touches the photo's
 *  edge (A7's edge check). `mask`: the mask verdict when known. */
/** The cut-out on a transparent canvas the photo's size, at its place in the photo. A kept cut-out is trimmed to the
 *  product (cutoutFromMask); its solid pixels are the photo's own, so its place is found by matching them (coarse, then
 *  exact). A cut-out already the photo's size is returned as it is; one that can't be placed (another size of the
 *  photo) too (the measures then are of the cut-out's own frame). */
export async function cutoutInPhoto(photo: Buffer, cutout: Buffer): Promise<{ png: Buffer; placed: boolean; at: { x: number; y: number } | null }> {
  const pm = await sharp(photo).metadata(), cm = await sharp(cutout).metadata();
  const pw = pm.width ?? 0, ph = pm.height ?? 0, w = cm.width ?? 0, h = cm.height ?? 0;
  if ((w === pw && h === ph) || !w || !h || w > pw || h > ph) return { png: cutout, placed: w === pw && h === ph, at: w === pw && h === ph ? { x: 0, y: 0 } : null };
  const P = await sharp(photo).removeAlpha().raw().toBuffer();
  const C = await sharp(cutout).ensureAlpha().raw().toBuffer();
  // samples: solid pixels inside the product (the photo's own colour there)
  const pick = (count: number) => {
    const out: number[] = [];
    const step = Math.max(1, Math.floor((w * h) / (count * 3)));
    for (let i = 0; i < w * h && out.length < count; i += step) if (C[i * 4 + 3] === 255) out.push(i);
    return out;
  };
  const f = Math.max(1, Math.ceil(Math.max(pw, ph) / 256));
  const coarse = pick(500);
  let best = { x: 0, y: 0, e: Infinity };
  for (let oy = 0; oy <= ph - h; oy += f) for (let ox = 0; ox <= pw - w; ox += f) {
    let e = 0;
    for (const i of coarse) {
      const x = i % w, y = (i - x) / w, k = ((y + oy) * pw + x + ox) * 3;
      e += Math.abs(P[k] - C[i * 4]) + Math.abs(P[k + 1] - C[i * 4 + 1]) + Math.abs(P[k + 2] - C[i * 4 + 2]);
      if (e >= best.e) break;
    }
    if (e < best.e) best = { x: ox, y: oy, e };
  }
  const fine = pick(3000);
  let fb = { x: best.x, y: best.y, e: Infinity };
  for (let oy = Math.max(0, best.y - f); oy <= Math.min(ph - h, best.y + f); oy++) for (let ox = Math.max(0, best.x - f); ox <= Math.min(pw - w, best.x + f); ox++) {
    let e = 0;
    for (const i of fine) {
      const x = i % w, y = (i - x) / w, k = ((y + oy) * pw + x + ox) * 3;
      e += Math.abs(P[k] - C[i * 4]) + Math.abs(P[k + 1] - C[i * 4 + 1]) + Math.abs(P[k + 2] - C[i * 4 + 2]);
      if (e >= fb.e) break;
    }
    if (e < fb.e) fb = { x: ox, y: oy, e };
  }
  // the photo's own pixels match almost exactly (JPEG noise only); a poor match: not this photo's frame
  if (!fine.length || fb.e / (fine.length * 3) > 10) return { png: cutout, placed: false, at: null };
  const png = await sharp({ create: { width: pw, height: ph, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: cutout, left: fb.x, top: fb.y }]).png().toBuffer();
  return { png, placed: true, at: { x: fb.x, y: fb.y } };
}

export async function measureProduct(photo: Buffer, cutout0: Buffer, o: { edgeHit?: boolean; mask?: "good" | "poor" | null } = {}): Promise<ProductMeasure> {
  const facts = await productFacts(cutout0);
  // measured in the photo's frame (the box, the backdrop and the photo's quality are where the product really is)
  const cutout = (await cutoutInPhoto(photo, cutout0)).png;
  const quality = await photoQuality(photo, cutout, facts.view);
  const meta = await sharp(photo).metadata();
  const { data, info } = await sharp(cutout).ensureAlpha().resize({ width: 600, height: 600, fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, c = info.channels;
  // the backdrop: the photo's own pixels where the cut-out is empty
  const ph = await sharp(photo).removeAlpha().resize(w, h, { fit: "fill" }).raw().toBuffer();
  let bl = 0, bn = 0, br = 0, bg = 0, bb = 0;
  const solid = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) {
    if (data[k * c + 3] >= 128) solid[k] = 1;
    if (data[k * c + 3] > 12) continue;
    bl += (0.2126 * ph[k * 3] + 0.7152 * ph[k * 3 + 1] + 0.0722 * ph[k * 3 + 2]) / 255; bn++;
    br += ph[k * 3]; bg += ph[k * 3 + 1]; bb += ph[k * 3 + 2];
  }
  const parts = components(solid, w, h);
  let n = 0, ls = 0, lq = 0, rs = 0, bs = 0, x0 = w, y0 = h, x1 = -1, y1 = -1, left = 0, leftN = 0, right = 0, rightN = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * c;
    if (data[i + 3] < 200) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    const l = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    n++; ls += l; lq += l * l; rs += data[i]; bs += data[i + 2];
  }
  // light evenness: the product's left third against its right third (a strong side light on a white product shows)
  const third = (x1 - x0 + 1) / 3;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = (y * w + x) * c;
    if (data[i + 3] < 200) continue;
    const l = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    if (x < x0 + third) { left += l; leftN++; } else if (x > x1 - third) { right += l; rightN++; }
  }
  const mean = n ? ls / n : 0.5;
  const contrast = n ? Math.sqrt(Math.max(0, lq / n - mean * mean)) : 0;
  const warmth = n ? (rs - bs) / n / 255 : 0;
  const lm = leftN ? left / leftN : mean, rm = rightN ? right / rightN : mean;
  const unevenness = Math.abs(lm - rm) / Math.max(0.15, (lm + rm) / 2);
  // the box: the product's own parts only (a part at least 3 % of the largest); specks and a test key's watermark
  // letters elsewhere in the frame don't stretch it
  const lp = labelParts(solid, w, h);
  const big = Math.max(0, ...lp.sizes);
  let bx0 = w, by0 = h, bx1 = -1, by1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const id = lp.label[y * w + x];
    if (!id || lp.sizes[id - 1] < big * 0.03 || data[(y * w + x) * c + 3] < 200) continue;
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  if (bx1 < bx0) { bx0 = x0; by0 = y0; bx1 = x1; by1 = y1; }
  const box = bx1 >= bx0 ? { x: r3(bx0 / w), y: r3(by0 / h), w: r3((bx1 - bx0 + 1) / w), h: r3((by1 - by0 + 1) / h) } : { x: 0, y: 0, w: 0, h: 0 };
  const aspect = facts.aspect;
  const resolution = { width: meta.width ?? w, height: meta.height ?? h };
  const measures: PhotoMeasures = {
    width: resolution.width,
    height: resolution.height,
    productPx: quality.productPx,
    coverage: r3(n / (w * h)),
    sharpness: quality.sharpness,
    exposure: quality.exposure,
    unevenness: r3(unevenness),
    clutter: quality.clutter,
    cropped: !!o.edgeHit,
    mask: o.mask ?? null,
  };
  return {
    facts, quality, measures,
    contrast: r3(contrast),
    warmth: r3(warmth),
    temperature: warmth > 0.06 ? "warm" : warmth < -0.04 ? "cool" : "neutral",
    resolution, box,
    orientation: aspect >= 1.15 ? "upright" : aspect <= 0.87 ? "wide" : "square",
    backdrop: r3(bn ? bl / bn : 0.5),
    backdropRgb: bn ? [Math.round(br / bn), Math.round(bg / bn), Math.round(bb / bn)] : [128, 128, 128],
    secondPart: r3(parts.length > 1 && parts[0] ? parts[1] / parts[0] : 0),
  };
}

/** (A7.5 fix 1) The cut-out on neutral grey (a JPEG for the vision check "is this only the product?"). */
export async function cutoutPreview(cutout: Buffer): Promise<Buffer> {
  return sharp(cutout).ensureAlpha().resize({ width: 768, height: 768, fit: "inside" }).flatten({ background: "#8a8a8a" }).jpeg({ quality: 85 }).toBuffer();
}

/** (A7.5 browser test) Pieces of the placed cut-out apart from the product's own parts: solid parts (alpha > 127) of at
 *  least 0.02 % of the product but under a tenth of the largest part (a pair, a second shoe, stays out of the count).
 *  A clean cut-out has none; a leftover splash or a stray sliver counts. */
/** (A7.5 re-test) The share of the cut-out that is thin spurs joined to its base (QA: none may be left). */
export function cutoutSpurs(alpha: Raw): number {
  const n = alpha.width * alpha.height;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = alpha.data[i * alpha.channels + (alpha.channels - 1)] > 128 ? 1 : 0;
  return Math.round(dropBaseSpurs(m, alpha.width, alpha.height).share * 10000) / 10000;
}

export function cutoutFragments(alpha: Raw): number {
  const { width: w, height: h } = alpha;
  const m = new Uint8Array(w * h);
  let area = 0;
  for (let i = 0; i < w * h; i++) if (alpha.data[i * alpha.channels + (alpha.channels - 1)] > 127) { m[i] = 1; area++; }
  if (!area) return 0;
  const { sizes } = labelParts(m, w, h);
  const big = Math.max(...sizes);
  return sizes.filter((s) => s < big * 0.1 && s >= area * 0.0002).length;
}

/** (A7.5 fix 1) The luminance step across the product's outline on a finished plate: for each of 24 sectors around the
 *  product, the mean just inside the outline against the mean just outside; the median sector. A white product on a
 *  white set reads ~0; a product that stands out reads 0.1 or more. */
/** A glow around the product (a halo that reads as a cut-out edge): the mean luminance of the thin ring just outside
 *  the outline minus that of a ring a little further out (0 when the ring isn't brighter). */
export async function outlineGlow(plate: Buffer, alpha: Raw, at: Box): Promise<number> {
  const meta = await sharp(plate).metadata();
  const W = meta.width!, H = meta.height!;
  const pad = Math.max(8, Math.round(Math.min(at.w, at.h) * 0.08));
  const box = { x: Math.max(0, at.x - pad), y: Math.max(0, at.y - pad), w: 0, h: 0 };
  box.w = Math.min(W, at.x + at.w + pad) - box.x; box.h = Math.min(H, at.y + at.h + pad) - box.y;
  const m = Buffer.alloc(box.w * box.h);
  for (let y = 0; y < alpha.height; y++) for (let x = 0; x < alpha.width; x++) {
    const X = at.x + x - box.x, Y = at.y + y - box.y;
    if (X >= 0 && Y >= 0 && X < box.w && Y < box.h && alpha.data[y * alpha.width + x] > 127) m[Y * box.w + X] = 255;
  }
  const r = Math.max(2, Math.min(at.w, at.h) * 0.012);
  const near = await sharp(m, { raw: { width: box.w, height: box.h, channels: 1 } }).blur(r).extractChannel(0).raw().toBuffer();
  const far = await sharp(m, { raw: { width: box.w, height: box.h, channels: 1 } }).blur(r * 4).extractChannel(0).raw().toBuffer();
  const px = await sharp(plate).extract({ left: box.x, top: box.y, width: box.w, height: box.h }).removeAlpha().raw().toBuffer();
  // per sector around the product (a halo runs all the way round; a lit plinth top or a lamp behind it is local): the
  // median of the sectors' near-minus-far step
  const SECT = 24;
  const acc = Array.from({ length: SECT }, () => [0, 0, 0, 0]);
  const cx = at.x + at.w / 2 - box.x, cy = at.y + at.h / 2 - box.y;
  for (let i = 0; i < box.w * box.h; i++) {
    if (m[i]) continue;
    const x = i % box.w, y = (i - x) / box.w;
    const k = Math.min(SECT - 1, Math.floor(((Math.atan2(y - cy, x - cx) + Math.PI) / (2 * Math.PI)) * SECT));
    const l = (0.2126 * px[i * 3] + 0.7152 * px[i * 3 + 1] + 0.0722 * px[i * 3 + 2]) / 255;
    if (near[i] > 40) { acc[k][0] += l; acc[k][1]++; } else if (far[i] > 8 && far[i] < 60) { acc[k][2] += l; acc[k][3]++; }
  }
  const steps = acc.filter((v) => v[1] > 5 && v[3] > 5).map((v) => v[0] / v[1] - v[2] / v[3]).sort((p, q) => p - q);
  return steps.length >= 8 ? r3(Math.max(0, steps[Math.floor(steps.length / 2)])) : 0;
}

export async function edgeSeparation(plate: Buffer, alpha: Raw, at: Box): Promise<number> {
  const w = alpha.width, h = alpha.height;
  const k = Math.max(3, Math.round(Math.min(w, h) * 0.015));
  const pad = k * 3;
  const pw = w + pad * 2, phh = h + pad * 2;
  const A = new Uint8Array(pw * phh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) A[(y + pad) * pw + x + pad] = alpha.data[y * w + x];
  const blur = await sharp(Buffer.from(A), { raw: { width: pw, height: phh, channels: 1 } }).blur(k).extractChannel(0).raw().toBuffer();
  const meta = await sharp(plate).metadata();
  const W = meta.width!, H = meta.height!;
  const left = at.x - pad, top = at.y - pad;
  const ex = { left: Math.max(0, left), top: Math.max(0, top) };
  const ew = Math.min(W, left + pw) - ex.left, eh = Math.min(H, top + phh) - ex.top;
  if (ew <= 0 || eh <= 0) return 1;
  const pix = await sharp(plate).removeAlpha().extract({ left: ex.left, top: ex.top, width: ew, height: eh }).raw().toBuffer();
  const lum = (px: number, py: number) => { const X = px + left - ex.left, Y = py + top - ex.top; if (X < 0 || Y < 0 || X >= ew || Y >= eh) return -1; const i = (Y * ew + X) * 3; return (0.2126 * pix[i] + 0.7152 * pix[i + 1] + 0.0722 * pix[i + 2]) / 255; };
  const cx = pw / 2, cy = phh / 2, SECT = 24;
  const inS = new Float64Array(SECT), inN = new Float64Array(SECT), outS = new Float64Array(SECT), outN = new Float64Array(SECT);
  for (let y = 0; y < phh; y += 2) for (let x = 0; x < pw; x += 2) {
    const a = A[y * pw + x], b = blur[y * pw + x];
    const inner = a >= 230 && b < 235;
    const outer = a <= 10 && b > 20;
    if (!inner && !outer) continue;
    const l = lum(x, y);
    if (l < 0) continue;
    const sct = Math.min(SECT - 1, Math.floor(((Math.atan2(y - cy, x - cx) + Math.PI) / (2 * Math.PI)) * SECT));
    if (inner) { inS[sct] += l; inN[sct]++; } else { outS[sct] += l; outN[sct]++; }
  }
  const d: number[] = [];
  for (let i = 0; i < SECT; i++) if (inN[i] >= 4 && outN[i] >= 4) d.push(Math.abs(inS[i] / inN[i] - outS[i] / outN[i]));
  if (!d.length) return 1;
  d.sort((a, b) => a - b);
  return r3(d[Math.floor(d.length / 2)]);
}

function boundary(m: Uint8Array, w: number, h: number): number {
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!m[i]) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w]) n++;
  }
  return n;
}
/** Connected parts with a label per pixel (0: none; part k+1 has sizes[k] pixels, in discovery order). */
function labelParts(m: Uint8Array, w: number, h: number): { label: Int32Array; sizes: number[] } {
  const label = new Int32Array(w * h);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || label[s]) continue;
    const id = sizes.length + 1;
    let size = 0;
    stack.push(s); label[s] = id;
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const x = i % w, y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && m[j] && !label[j]) { label[j] = id; stack.push(j); }
    }
    sizes.push(size);
  }
  return { label, sizes };
}

function components(m: Uint8Array, w: number, h: number): number[] {
  const seen = new Uint8Array(w * h);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || seen[s]) continue;
    let size = 0;
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const x = i % w, y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && m[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
    }
    sizes.push(size);
  }
  return sizes.sort((a, b) => b - a);
}

/** The cut-out's outline quality (rules/still-design.ts maskVerdict decides). `clean`: the kept cut-out (RGBA PNG);
 *  `raw`: the service's own mask when known (watermark marks are measured on it). */
export async function maskQuality(clean: Buffer, o: { raw?: Buffer | null; edgeHit?: boolean } = {}): Promise<MaskQuality> {
  const { data, info } = await sharp(clean).ensureAlpha().extractChannel(3).resize({ width: 700, height: 700, fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  const m = new Uint8Array(w * h);
  let area = 0;
  for (let i = 0; i < w * h; i++) if (data[i] >= 128) { m[i] = 1; area++; }
  const smooth = await sharp(data, { raw: { width: w, height: h, channels: 1 } }).blur(2.2).extractChannel(0).raw().toBuffer();
  const sm = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) sm[i] = smooth[i] >= 128 ? 1 : 0;
  const b0 = boundary(m, w, h), b1 = Math.max(1, boundary(sm, w, h));
  const sizes = components(m, w, h);
  const islands = sizes.slice(1).filter((s) => s >= (sizes[0] ?? 0) * 0.005).length;
  // watermark marks that survive into the kept cut-out: every solid speck apart from the product itself (a sandbox
  // watermark's letters between the product's parts), per product area. Marks the cleaning removed don't count: they
  // never reach an image. (`raw` is accepted for the record; the verdict uses what would be composed.)
  const watermark = sizes[0] ? sizes.slice(1).reduce((t, x) => t + x, 0) / sizes[0] : 0;
  // (A7.5 browser test) enclosed see-through gaps (background not reaching the cut-out's border) and the box fill
  const bg = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) bg[i] = m[i] ? 0 : 1;
  const parts = labelParts(bg, w, h);
  const border = new Set<number>();
  for (let x = 0; x < w; x++) { border.add(parts.label[x]); border.add(parts.label[(h - 1) * w + x]); }
  for (let y = 0; y < h; y++) { border.add(parts.label[y * w]); border.add(parts.label[y * w + w - 1]); }
  const holes = parts.sizes.filter((s, k) => !border.has(k + 1) && s >= area * 0.003).length;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let i = 0; i < w * h; i++) if (m[i]) { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const fill = x1 >= 0 ? area / ((x1 - x0 + 1) * (y1 - y0 + 1)) : 0;
  return { coverage: r3(area / (w * h)), roughness: r3(b0 / b1), islands, watermark: r3(watermark), edgeHit: !!o.edgeHit, holes, fill: r3(fill) };
}

/** A library photo scene measured where the product would stand (`spot`: a box in the scene's own pixels). */
export async function sceneStats(png: Buffer, spot: Box): Promise<SceneStats> {
  const { data, info } = await sharp(png).removeAlpha().resize({ width: 480, height: 480, fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const meta = await sharp(png).metadata();
  const k = info.width / (meta.width ?? info.width);
  const w = info.width, h = info.height, c = info.channels;
  let ls = 0, ss = 0, hx = 0, hy = 0, rb = 0, n = 0;
  for (let i = 0; i < w * h; i += 2) {
    const p: Rgb = [data[i * c], data[i * c + 1], data[i * c + 2]];
    const [hh, s, l] = rgbToHsl(p);
    ls += l; ss += s; n++;
    hx += Math.cos((hh * Math.PI) / 180) * s; hy += Math.sin((hh * Math.PI) / 180) * s;
    rb += (p[0] - p[2]) / 255;
  }
  const sx = clamp(Math.round(spot.x * k), 0, w - 2), sy = clamp(Math.round(spot.y * k), 0, h - 2);
  const sw = clamp(Math.round(spot.w * k), 2, w - sx), sh = clamp(Math.round(spot.h * k), 2, h - sy);
  let edges = 0, en = 0, sl = 0;
  for (let y = sy + 1; y < sy + sh - 1; y++) for (let x = sx + 1; x < sx + sw - 1; x++) {
    const L = (j: number) => 0.2126 * data[j * c] + 0.7152 * data[j * c + 1] + 0.0722 * data[j * c + 2];
    const i = y * w + x;
    const lp = Math.abs(4 * L(i) - L(i - 1) - L(i + 1) - L(i - w) - L(i + w));
    if (lp > 28) edges++;
    sl += L(i) / 255;
    en++;
  }
  const hue = ((Math.atan2(hy, hx) * 180) / Math.PI + 360) % 360;
  return { lightness: r3(ls / n), saturation: r3(ss / n), hue: Math.round(hue), warmth: r3(rb / n), spotBusy: r3(en ? Math.min(1, (edges / en) * 3) : 0), spotLightness: r3(en ? sl / en : 0.5) };
}

/* =====================================================================================
   2. Drawing a built, lit environment
   ===================================================================================== */

/** Where things are, in px: the product's placed box and its foot (the ground line, its centre and width), where the
 *  floor meets the wall, the words' block (props keep clear of it). */
export type StillGeometry = { product: Box; groundY: number; footCx: number; footW: number; baseRise?: number; horizon: number; text: Box | null; free: "left" | "right" };

export type DrawnSet = { png: Buffer; horizon: number; stageBox: Box; surfaceTop: number };

type Faces = { top: string; front: string; side: string; edge: string };
/** A box's three visible faces lit from one side: the top brightest, the face toward the light lighter. */
function faces(base: string, lightLeft: boolean, dark: boolean, light: number): Faces {
  const k = light;
  return {
    top: shadeHex(base, dark ? 0.1 * k : 0.12 * k),
    front: shadeHex(base, dark ? -0.05 : -0.04),
    side: shadeHex(base, dark ? -0.45 : -0.22),
    edge: shadeHex(base, dark ? 0.35 : 0.3),
  };
}

/** A cuboid in an oblique view: the front face from (x, top) to (x+w, bottom), the top face receding by `d` toward the
 *  side away from the light (its side face shows there). Returns SVG and the top face's centre line. */
function cuboid(x: number, top: number, w: number, bottom: number, d: number, f: Faces, lightLeft: boolean, idp: string, texture?: string): string {
  const dir = lightLeft ? 1 : -1; // the depth goes away from the light: the shaded side face shows
  const dx = d * 0.42 * dir, dy = -d * 0.32;
  const front = `M${f1(x)} ${f1(top)} H${f1(x + w)} V${f1(bottom)} H${f1(x)} Z`;
  const topF = `M${f1(x)} ${f1(top)} L${f1(x + dx)} ${f1(top + dy)} L${f1(x + w + dx)} ${f1(top + dy)} L${f1(x + w)} ${f1(top)} Z`;
  const sx = dir > 0 ? x + w : x;
  const side = `M${f1(sx)} ${f1(top)} L${f1(sx + dx)} ${f1(top + dy)} L${f1(sx + dx)} ${f1(bottom + dy)} L${f1(sx)} ${f1(bottom)} Z`;
  const grad = `<linearGradient id="${idp}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${f.front}"/><stop offset="1" stop-color="${shadeHex(f.front, -0.08)}"/></linearGradient>`;
  return `<defs>${grad}</defs><path d="${side}" fill="${f.side}"/><path d="${front}" fill="url(#${idp}f)"/>${texture ? `<path d="${front}" fill="${texture}" fill-opacity="0.5"/>` : ""}<path d="${topF}" fill="${f.top}"/><path d="M${f1(x)} ${f1(top)} H${f1(x + w)}" stroke="${f.edge}" stroke-opacity="0.7" stroke-width="${f1(Math.max(1, w * 0.004))}"/>`;
}

/** Draws the set for one format: wall, floor, stand, light and props, at W×H. The product stands at
 *  (geo.footCx, geo.groundY). Deterministic for a seed. */
export async function drawStillSet(o: { set: StillSet; family: LookFamily; palette: Palette; width: number; height: number; geo: StillGeometry; params: Pick<StillParams, "lightX" | "light">; seed: number }): Promise<DrawnSet> {
  const { width: W, height: H, palette: P, geo, set } = o;
  const r = rng(o.seed);
  const dark = LOOKS[o.family].tone === "dark";
  const lightLeft = o.params.lightX < 0.5;
  const L = o.params.light;
  const hard = set.light === "hard";
  const pb = geo.product;
  const cx = geo.footCx;
  const S = Math.min(W, H);
  const defs: string[] = [blurDef("b2", S * 0.002), blurDef("b6", S * 0.006), blurDef("b14", S * 0.014), blurDef("b30", S * 0.03), blurDef("b60", S * 0.06), blurDef("gobo", hard ? S * 0.004 : S * 0.02)];
  const back: string[] = [];
  const floorEls: string[] = [];
  const standEls: string[] = [];
  const propsBack: string[] = [];
  // (A7.5 browser test) the stand's blocks as drawn: a prop behind them would show only a sliver under or beside one
  const standBoxes: Box[] = [];
  const propsFront: string[] = [];

  // ---- stand geometry: where its top is (the ground line), its width, where it meets the floor
  const footW = Math.max(geo.footW, pb.w * 0.6);
  let standW = clamp(Math.max(footW * 1.55, pb.w * 1.2), S * 0.24, W * 0.86);
  let baseY = geo.groundY;
  let topFace: number; // the depth of a stand's top face (px)
  const room = H - geo.groundY;
  switch (set.stand) {
    case "plinth": baseY = geo.groundY + clamp(room * 0.62, H * 0.06, H * 0.24); break;
    case "steps": baseY = geo.groundY + clamp(room * 0.6, H * 0.07, H * 0.22); standW = clamp(standW * 1.05, S * 0.26, W * 0.7); break;
    case "blocks": baseY = geo.groundY + clamp(room * 0.6, H * 0.07, H * 0.22); break;
    case "slab": baseY = geo.groundY + clamp(room * 0.22, H * 0.025, H * 0.05); standW = clamp(Math.max(footW * 2.4, pb.w * 1.7), S * 0.4, W * 0.95); break;
    default: baseY = geo.groundY;
  }
  topFace = set.stand === "plinth" ? standW * 0.085 : standW * 0.16;
  // a slanted base (a photo from a little above) needs a deeper top face to stand on
  const rise = geo.baseRise ?? 0;
  if (rise > 0) topFace = Math.min(standW * 0.3, set.stand === "plinth" ? Math.max(topFace, rise * 2.4) : Math.max(topFace, (rise * 1.5) / 0.32));
  // the floor meets the wall behind the stand: lower stands show more floor
  const horizon = set.stand === "floor" || set.stand === "table"
    ? Math.round(geo.groundY - H * (set.stand === "table" ? 0.2 : 0.14) - (r() * H * 0.03))
    : Math.round(Math.min(baseY - H * 0.05, geo.groundY + (baseY - geo.groundY) * 0.35));
  const hz = set.wall === "sweep" ? Math.round(horizon + H * 0.02) : horizon;

  // ---- the wall
  defs.push(`<linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.wall[0]}"/><stop offset="1" stop-color="${P.wall[1]}"/></linearGradient>`);
  back.push(`<rect width="${W}" height="${H}" fill="url(#wall)"/>`);
  // the key light falls across the wall from its side
  defs.push(`<linearGradient id="key" x1="${lightLeft ? 0 : 1}" y1="0" x2="${lightLeft ? 1 : 0}" y2="0.3"><stop offset="0" stop-color="${dark ? P.accent : "#ffffff"}" stop-opacity="${f1((dark ? 0.16 : 0.32) * L)}"/><stop offset="0.6" stop-color="${dark ? P.accent : "#ffffff"}" stop-opacity="0"/></linearGradient>`);
  const wallTone = (() => {
    switch (set.wall) {
      case "split": {
        // a diagonal two-tone split (pastel or bold): the second tone from the palette's second accent
        const a = W * (0.25 + r() * 0.3), b = W * (0.55 + r() * 0.35);
        const t2 = dark ? shadeHex(P.wall[0], 0.08) : mix(P.accent2, P.wall[0], o.family === "bold_pop" ? 0.15 : 0.45);
        const up = r() > 0.5;
        return `<path d="M${f1(up ? a : b)} 0 L${W} 0 L${W} ${hz} L${f1(up ? b : a)} ${hz} Z" fill="${t2}"/>`;
      }
      case "arch": {
        const aw = clamp(Math.max(pb.w * 1.9, standW * 1.25), W * 0.34, W * 0.8), ax = cx - aw / 2, at = Math.max(H * 0.05, pb.y - pb.h * 0.22);
        defs.push(`<linearGradient id="archg" x1="${lightLeft ? 1 : 0}" y1="0" x2="${lightLeft ? 0 : 1}" y2="0"><stop offset="0" stop-color="${shadeHex(dark ? P.wall[0] : P.accent2, dark ? 0.06 : -0.06)}"/><stop offset="1" stop-color="${shadeHex(dark ? P.wall[0] : P.accent2, dark ? -0.2 : 0.12)}"/></linearGradient>`);
        return `<path d="M${f1(ax)} ${hz} L${f1(ax)} ${f1(at + aw / 2)} A${f1(aw / 2)} ${f1(aw / 2)} 0 0 1 ${f1(ax + aw)} ${f1(at + aw / 2)} L${f1(ax + aw)} ${hz} Z" fill="url(#archg)"/><path d="M${f1(ax)} ${hz} L${f1(ax)} ${f1(at + aw / 2)} A${f1(aw / 2)} ${f1(aw / 2)} 0 0 1 ${f1(ax + aw)} ${f1(at + aw / 2)} L${f1(ax + aw)} ${hz}" fill="none" stroke="${shadeHex(P.wall[0], dark ? 0.2 : -0.12)}" stroke-opacity="0.5" stroke-width="${f1(S * 0.004)}" filter="url(#b2)"/>`;
      }
      case "bokeh": {
        const g: string[] = [];
        for (let k = 0; k < 22; k++) {
          const big = r();
          g.push(`<circle cx="${f1(W * r())}" cy="${f1(hz * (0.05 + r() * 0.9))}" r="${f1(S * (0.02 + big * 0.07))}" fill="${r() > 0.4 ? P.accent : P.light}" fill-opacity="${f1(0.1 + r() * 0.22)}"/>`);
        }
        return `<g filter="url(#b14)">${g.join("")}</g>`;
      }
      default:
        return "";
    }
  })();
  back.push(wallTone);
  back.push(`<rect width="${W}" height="${H}" fill="url(#key)"/>`);
  // the spot: a soft pool of light on the wall behind the product
  defs.push(`<radialGradient id="spot" cx="${f1(cx + (lightLeft ? -1 : 1) * pb.w * 0.15)}" cy="${f1(pb.y + pb.h * 0.4)}" r="${f1(Math.max(pb.h * 0.9, S * 0.45))}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${dark ? P.accent : P.light}" stop-opacity="${f1((dark ? 0.3 : 0.45) * L)}"/><stop offset="1" stop-color="${dark ? P.accent : P.light}" stop-opacity="0"/></radialGradient>`);
  back.push(`<rect width="${W}" height="${H}" fill="url(#spot)"/>`);

  // ---- the floor (perspective gradient, surface texture, the line where it meets the wall)
  defs.push(`<linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.floor[1]}"/><stop offset="1" stop-color="${P.floor[0]}"/></linearGradient>`);
  if (set.wall === "sweep") {
    defs.push(`<linearGradient id="sweepg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.wall[1]}" stop-opacity="0"/><stop offset="0.5" stop-color="${P.floor[1]}"/><stop offset="1" stop-color="${P.floor[0]}"/></linearGradient>`);
    floorEls.push(`<rect x="0" y="${f1(hz - H * 0.12)}" width="${W}" height="${f1(H - hz + H * 0.12)}" fill="url(#sweepg)"/>`);
  } else {
    floorEls.push(`<rect x="0" y="${hz}" width="${W}" height="${H - hz}" fill="url(#floor)"/>`);
    defs.push(`<linearGradient id="ao" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="${dark ? 0.35 : 0.14}"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>`);
    floorEls.push(`<rect x="0" y="${hz}" width="${W}" height="${f1(H * 0.035)}" fill="url(#ao)"/>`);
    floorEls.push(`<rect x="0" y="${hz - 1}" width="${W}" height="${f1(Math.max(1.5, H * 0.0015))}" fill="${dark ? P.accent : "#ffffff"}" fill-opacity="${dark ? 0.25 : 0.5}" filter="url(#b2)"/>`);
  }
  const tex = surfaceTexture(set.surface, o.seed, P, dark, defs, W, H, hz);
  if (tex) floorEls.push(tex);
  // light on the floor from the key side
  defs.push(`<radialGradient id="pool" cx="${f1(cx + (lightLeft ? -1 : 1) * W * 0.1)}" cy="${f1(baseY)}" r="${f1(W * 0.6)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${dark ? P.accent : "#ffffff"}" stop-opacity="${f1((dark ? 0.16 : 0.3) * L)}"/><stop offset="1" stop-color="${dark ? P.accent : "#ffffff"}" stop-opacity="0"/></radialGradient>`);
  floorEls.push(`<rect x="0" y="${hz}" width="${W}" height="${H - hz}" fill="url(#pool)"/>`);

  // ---- gobos: light through a window, leaves, blinds (on the wall and the floor; harder light, crisper edges)
  const gobo = (() => {
    const lc = dark ? P.light : "#fffaf0";
    if (set.wall === "window") {
      const panes: string[] = [];
      const pw = W * 0.17, ph = H * 0.2, sk = lightLeft ? 0.45 : -0.45;
      const sx = lightLeft ? W * 0.02 : W * 0.6, sy = H * 0.06;
      for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) panes.push(`<rect x="${f1(sx + i * pw * 1.1)}" y="${f1(sy + j * ph * 1.08)}" width="${f1(pw)}" height="${f1(ph)}"/>`);
      // the same window stretched across the floor, toward the viewer
      const fl: string[] = [];
      const fy = Math.max(hz + H * 0.02, baseY - H * 0.06);
      for (let i = 0; i < 3; i++) fl.push(`<path d="M${f1((lightLeft ? 0.02 : 0.98) * W)} ${f1(fy + i * H * 0.06)} L${f1(cx + (lightLeft ? 0.05 : -0.05) * W)} ${f1(fy + i * H * 0.07)} L${f1(cx + (lightLeft ? 0.2 : -0.2) * W)} ${f1(fy + i * H * 0.07 + H * 0.035)} L${f1((lightLeft ? 0.02 : 0.98) * W)} ${f1(fy + i * H * 0.06 + H * 0.03)} Z"/>`);
      return `<g fill="${lc}" fill-opacity="${f1(0.42 * L)}" filter="url(#gobo)"><g transform="matrix(1 0 ${sk} 1 ${f1(-sk * sy)} 0)">${panes.join("")}</g></g><g fill="${lc}" fill-opacity="${f1(0.3 * L)}" filter="url(#gobo)">${fl.join("")}</g>`;
    }
    if (set.wall === "blinds") {
      const g: string[] = [];
      const ang = lightLeft ? 28 : -28;
      const band = S * 0.035;
      for (let k = -6; k < 16; k++) g.push(`<rect x="${f1(-W)}" y="${f1(k * band * 2.2)}" width="${f1(W * 3)}" height="${f1(band)}"/>`);
      return `<g fill="${lc}" fill-opacity="${f1((dark ? 0.16 : 0.28) * L)}" filter="url(#gobo)" transform="rotate(${ang} ${f1(lightLeft ? 0 : W)} 0)">${g.join("")}</g>`;
    }
    if (set.wall === "leaves") {
      const g: string[] = [];
      for (let k = 0; k < 16; k++) {
        const x = W * (lightLeft ? -0.05 + r() * 0.55 : 0.5 + r() * 0.55), y = H * (-0.02 + r() * 0.55), a = r() * 180, len = S * (0.06 + r() * 0.09);
        g.push(`<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${f1(len)}" ry="${f1(len * 0.34)}" transform="rotate(${f1(a)} ${f1(x)} ${f1(y)})"/>`);
        if (k % 3 === 0) g.push(`<path d="M${f1(x)} ${f1(y)} Q ${f1(x + len)} ${f1(y + len * 1.4)} ${f1(x + len * 0.3)} ${f1(y + len * 3)}" stroke="#000" stroke-width="${f1(S * 0.004)}" fill="none"/>`);
      }
      return `<g fill="#3a3326" fill-opacity="${f1(0.16 + 0.05 * L)}" filter="url(#gobo)">${g.join("")}</g>`;
    }
    return "";
  })();

  // ---- the stand (drawn over the floor; the product goes on its top at the ground line)
  const standBase = dark ? (o.family === "luxe_dark" ? shadeHex(P.wall[0], 0.12) : shadeHex(P.floor[0], 0.18)) : o.family === "bold_pop" ? shadeHex(P.wall[0], 0.75) : o.family === "street_urban" ? "#8d8d8a" : mix(P.wall[0], "#ffffff", 0.35);
  const fc = faces(standBase, lightLeft, dark, L);
  const surfTex = set.surface === "concrete" || set.surface === "stone" ? "url(#standtex)" : undefined;
  if (surfTex) defs.push(`<pattern id="standtex" width="${W}" height="${H}" patternUnits="userSpaceOnUse"><rect width="${W}" height="${H}" filter="url(#grainf)" /></pattern>`);
  const castLen = (h: number) => h * (hard ? 1.0 : 0.7);
  const standShadow = (x0: number, x1: number, h: number, y: number) => {
    // the stand's own cast shadow on the floor, away from the light (a skewed band, soft or crisp)
    const d = castLen(h) * (lightLeft ? 1 : -1);
    return `<path d="M${f1(x0)} ${f1(y)} L${f1(x1)} ${f1(y)} L${f1(x1 + d)} ${f1(y - h * 0.18)} L${f1(x0 + d)} ${f1(y - h * 0.18)} Z" fill="#000" fill-opacity="${dark ? 0.45 : hard ? 0.22 : 0.14}" filter="url(#${hard ? "b6" : "b30"})"/>`;
  };
  if (set.stand === "plinth") {
    const ry = topFace / 2;
    const x0 = cx - standW / 2;
    const topC = geo.groundY - ry * 0.2;
    defs.push(`<linearGradient id="cyl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${lightLeft ? fc.top : fc.side}"/><stop offset="${lightLeft ? 0.3 : 0.7}" stop-color="${fc.front}"/><stop offset="1" stop-color="${lightLeft ? fc.side : fc.top}"/></linearGradient>`);
    standEls.push(standShadow(x0, x0 + standW, baseY - topC, baseY));
    standEls.push(`<path d="M${f1(x0)} ${f1(topC)} L${f1(x0)} ${f1(baseY)} A${f1(standW / 2)} ${f1(ry)} 0 0 0 ${f1(x0 + standW)} ${f1(baseY)} L${f1(x0 + standW)} ${f1(topC)} Z" fill="url(#cyl)"/>`);
    if (surfTex) standEls.push(`<path d="M${f1(x0)} ${f1(topC)} L${f1(x0)} ${f1(baseY)} A${f1(standW / 2)} ${f1(ry)} 0 0 0 ${f1(x0 + standW)} ${f1(baseY)} L${f1(x0 + standW)} ${f1(topC)} Z" fill="url(#standtex)" fill-opacity="0.6"/>`);
    standEls.push(`<ellipse cx="${f1(cx)}" cy="${f1(topC)}" rx="${f1(standW / 2)}" ry="${f1(ry)}" fill="${fc.top}" stroke="${dark ? P.accent : fc.edge}" stroke-opacity="${dark ? 0.55 : 0.6}" stroke-width="${f1(Math.max(1.2, S * 0.0018))}"/>`);
  } else if (set.stand === "steps" || set.stand === "blocks" || set.stand === "slab") {
    const d = topFace;
    const top = geo.groundY + Math.min(d * 0.1, S * 0.02);
    const mainX = cx - standW / 2;
    const others: { x: number; top: number; w: number; d: number; tone: number }[] = [];
    if (set.stand === "steps") {
      // a staircase rising toward the side away from the light (the product on the middle step)
      const dir = lightLeft ? 1 : -1;
      const sw = standW * 0.72;
      others.push({ x: dir > 0 ? mainX + standW * 0.55 : mainX - sw + standW * 0.45, top: top - H * 0.1, w: sw, d: d * 1.05, tone: 0.03 });
      others.push({ x: dir > 0 ? mainX - sw * 0.75 : mainX + standW - sw * 0.25, top: top + (baseY - top) * 0.45, w: sw, d: d * 0.95, tone: -0.02 });
    } else if (set.stand === "blocks") {
      const n = 3 + Math.floor(r() * 2);
      for (let k = 0; k < n; k++) {
        const side = k % 2 ? 1 : -1;
        const bw = standW * (0.35 + r() * 0.35);
        const bx = cx + side * (standW * (0.42 + r() * 0.35)) - bw / 2;
        const bt = top - H * (k < 2 ? 0.06 + r() * 0.16 : -0.02 - r() * 0.04);
        others.push({ x: bx, top: bt, w: bw, d: d * (0.8 + r() * 0.4), tone: (r() - 0.5) * 0.12 });
      }
    }
    // behind first (higher, further), then the main stand, then the lower ones in front-side
    const behind = others.filter((b) => b.top < top).sort((a, b) => a.top - b.top);
    const front = others.filter((b) => b.top >= top);
    for (const b of others) standBoxes.push({ x: b.x - b.d * 0.5, y: b.top - b.d, w: b.w + b.d, h: baseY + H * 0.02 - b.top + b.d });
    for (const [k, b] of behind.entries()) {
      standEls.push(standShadow(b.x, b.x + b.w, baseY - b.top, baseY - H * 0.012));
      standEls.push(cuboid(b.x, b.top, b.w, baseY - H * 0.012, b.d, faces(shadeHex(standBase, b.tone), lightLeft, dark, L), lightLeft, `bb${k}`, surfTex));
    }
    standEls.push(standShadow(mainX, mainX + standW, baseY - top, baseY));
    standEls.push(cuboid(mainX, top, standW, baseY, d, fc, lightLeft, "main", surfTex));
    for (const [k, b] of front.entries()) {
      // a lower block beside the main one never covers the product's zone
      if (overlapsBox({ x: b.x, y: b.top, w: b.w, h: baseY - b.top }, { x: pb.x, y: pb.y, w: pb.w, h: geo.groundY - pb.y })) continue;
      standEls.push(standShadow(b.x, b.x + b.w, baseY - b.top, baseY + H * 0.01));
      standEls.push(cuboid(b.x, b.top, b.w, baseY + H * 0.01, b.d, faces(shadeHex(standBase, b.tone), lightLeft, dark, L), lightLeft, `bf${k}`, surfTex));
    }
  } else if (set.stand === "table") {
    // a wooden tabletop: the floor is the table (textured above), its front edge across the bottom
    standEls.push(`<rect x="0" y="${f1(H * 0.965)}" width="${W}" height="${f1(H * 0.035)}" fill="${shadeHex(P.floor[0], -0.35)}"/>`);
  }

  // ---- props: beside the stand, on the free side, never over the product or the words
  const avoid = [{ x: pb.x - S * 0.03, y: pb.y - S * 0.03, w: pb.w + S * 0.06, h: pb.h + S * 0.06 }, ...(geo.text ? [geo.text] : [])];
  const clear = (b: Box) => avoid.every((a) => !overlapsBox(a, b)) && standBoxes.every((a) => !overlapsBox(a, b)) && b.x > -b.w * 0.6 && b.x + b.w < W + b.w * 0.6;
  const side = geo.free === "left" ? -1 : 1;
  for (const prop of set.props) {
    switch (prop) {
      case "sphere": {
        const rad = clamp(pb.h * (0.09 + r() * 0.05), S * 0.03, S * 0.09);
        const px = cx + side * (standW / 2 + rad * (0.6 + r() * 0.6));
        const onTop = set.stand === "floor" || set.stand === "table" || set.stand === "slab";
        const py = (onTop ? geo.groundY : baseY) - rad;
        if (!clear({ x: px - rad, y: py - rad, w: rad * 2, h: rad * 2 })) break;
        const col = dark ? P.accent : o.family === "bold_pop" ? P.accent : mix(P.accent2, "#ffffff", 0.2);
        defs.push(`<radialGradient id="sph${prop}" cx="${lightLeft ? 0.32 : 0.68}" cy="0.3" r="0.8"><stop offset="0" stop-color="${shadeHex(col, 0.45)}"/><stop offset="0.55" stop-color="${col}"/><stop offset="1" stop-color="${shadeHex(col, -0.45)}"/></radialGradient>`);
        propsBack.push(`<ellipse cx="${f1(px + (lightLeft ? 1 : -1) * rad * 0.5)}" cy="${f1(py + rad * 0.98)}" rx="${f1(rad * 1.2)}" ry="${f1(rad * 0.22)}" fill="#000" fill-opacity="${dark ? 0.5 : 0.22}" filter="url(#b6)"/>`);
        propsBack.push(`<circle cx="${f1(px)}" cy="${f1(py)}" r="${f1(rad)}" fill="url(#sph${prop})"/>`);
        break;
      }
      case "cylinder":
      case "cube": {
        const s = clamp(pb.h * 0.22, S * 0.05, S * 0.14);
        const px = cx - side * (standW / 2 + s * 0.9) - s / 2;
        const bottom = set.stand === "floor" ? geo.groundY : baseY;
        if (!clear({ x: px, y: bottom - s, w: s, h: s })) break;
        const col = shadeHex(dark ? P.accent2 : P.accent2, dark ? -0.2 : 0.15);
        propsBack.push(cuboid(px, bottom - s * (prop === "cube" ? 1 : 1.4), s, bottom, s * 0.4, faces(col, lightLeft, dark, L), lightLeft, `pc${prop}`));
        break;
      }
      case "sprig": {
        // dried flowers at the frame's edge, out of focus (depth: a foreground element)
        const ex = side > 0 ? W * (0.9 + r() * 0.08) : W * (0.02 + r() * 0.08);
        const ey = H * (0.3 + r() * 0.25);
        const stems: string[] = [];
        for (let k = 0; k < 3; k++) {
          const bx = ex + (r() - 0.5) * W * 0.08, by = ey + r() * H * 0.12;
          const tx = bx - side * W * (0.06 + r() * 0.05), ty = by - H * (0.12 + r() * 0.08);
          stems.push(`<path d="M${f1(bx)} ${f1(H)} Q ${f1(bx)} ${f1(by)} ${f1(tx)} ${f1(ty)}" stroke="${shadeHex(dark ? P.accent : "#8a7356", dark ? -0.3 : 0)}" stroke-width="${f1(S * 0.004)}" fill="none"/>`);
          for (let j = 0; j < 9; j++) {
            const t = j / 9;
            const x = tx + (bx - tx) * t * 0.35 + (r() - 0.5) * S * 0.02, y = ty + (by - ty) * t * 0.35 + (r() - 0.5) * S * 0.02;
            stems.push(`<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${f1(S * (0.008 + r() * 0.008))}" ry="${f1(S * (0.014 + r() * 0.01))}" transform="rotate(${f1(r() * 90 - 45)} ${f1(x)} ${f1(y)})" fill="${j % 3 ? mix(dark ? P.accent : "#c9a27e", "#ffffff", r() * 0.3) : shadeHex(dark ? P.accent : "#b48a64", -0.15)}"/>`);
          }
        }
        if (!clear({ x: Math.min(ex, ex - side * W * 0.12) - S * 0.05, y: ey - H * 0.22, w: W * 0.14, h: H - ey + H * 0.22 })) break;
        propsFront.push(`<g filter="url(#b2)" opacity="0.95">${stems.join("")}</g>`);
        break;
      }
      case "stones": {
        for (let k = 0; k < 2; k++) {
          const rx = S * (0.035 - k * 0.01), ry = rx * 0.55;
          const px = cx + side * (footW * 0.9 + rx * (1.6 + k * 2.2));
          const py = geo.groundY - ry * 0.9 + k * S * 0.01;
          if (!clear({ x: px - rx, y: py - ry, w: rx * 2, h: ry * 2 })) continue;
          const col = dark ? shadeHex(P.floor[0], 0.25) : mix(P.floor[0], "#9b9488", 0.5);
          defs.push(`<radialGradient id="st${k}" cx="${lightLeft ? 0.3 : 0.7}" cy="0.25" r="0.9"><stop offset="0" stop-color="${shadeHex(col, 0.35)}"/><stop offset="1" stop-color="${shadeHex(col, -0.3)}"/></radialGradient>`);
          propsBack.push(`<ellipse cx="${f1(px + (lightLeft ? 1 : -1) * rx * 0.5)}" cy="${f1(py + ry * 0.8)}" rx="${f1(rx * 1.15)}" ry="${f1(ry * 0.35)}" fill="#000" fill-opacity="0.25" filter="url(#b6)"/><ellipse cx="${f1(px)}" cy="${f1(py)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="url(#st${k})"/>`);
        }
        break;
      }
      case "leaf": {
        const ex = side > 0 ? W * 1.02 : -W * 0.02, ey = H * (0.15 + r() * 0.2);
        const len = S * 0.32;
        const g: string[] = [];
        for (let k = 0; k < 3; k++) {
          const a = (side > 0 ? 200 : -20) + (k - 1) * 28;
          g.push(`<ellipse cx="${f1(ex - side * len * 0.45)}" cy="${f1(ey + k * S * 0.05)}" rx="${f1(len * 0.5)}" ry="${f1(len * 0.16)}" transform="rotate(${f1(a)} ${f1(ex)} ${f1(ey + k * S * 0.05)})" fill="${k % 2 ? "#4f6b47" : "#5f7e55"}"/>`);
        }
        if (!clear({ x: side > 0 ? W - len : 0, y: ey - len * 0.4, w: len, h: len })) break;
        propsFront.push(`<g filter="url(#b14)" opacity="0.9">${g.join("")}</g>`);
        break;
      }
      case "sparkle": {
        for (let k = 0; k < 26; k++) {
          const x = W * r(), y = hz * (0.05 + r() * 0.9), s = S * (0.006 + r() * 0.018);
          if (!clear({ x: x - s, y: y - s, w: 2 * s, h: 2 * s })) continue;
          propsBack.push(`<path d="M${f1(x)} ${f1(y - s)} L${f1(x + s * 0.18)} ${f1(y - s * 0.18)} L${f1(x + s)} ${f1(y)} L${f1(x + s * 0.18)} ${f1(y + s * 0.18)} L${f1(x)} ${f1(y + s)} L${f1(x - s * 0.18)} ${f1(y + s * 0.18)} L${f1(x - s)} ${f1(y)} L${f1(x - s * 0.18)} ${f1(y - s * 0.18)} Z" fill="${r() > 0.5 ? P.light : P.accent}" fill-opacity="${f1(0.4 + r() * 0.5)}"/>`);
        }
        break;
      }
      case "ribbon": {
        const y0 = H * (0.12 + r() * 0.08);
        propsBack.push(`<path d="M${f1(-W * 0.1)} ${f1(y0)} C ${f1(W * 0.3)} ${f1(y0 - H * 0.08)}, ${f1(W * 0.6)} ${f1(y0 + H * 0.1)}, ${f1(W * 1.1)} ${f1(y0 - H * 0.02)}" fill="none" stroke="${P.accent}" stroke-opacity="0.45" stroke-width="${f1(S * 0.018)}" filter="url(#b6)"/>`);
        break;
      }
    }
  }

  // grain for the stand textures and a fine film grain everywhere (a drawn set looks less flat with it)
  defs.push(`<filter id="grainf" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${o.seed % 997}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.5"/></feComponentTransfer></filter>`);
  defs.push(`<radialGradient id="vig" cx="${W / 2}" cy="${f1(H * 0.5)}" r="${f1(Math.hypot(W, H) * 0.62)}" gradientUnits="userSpaceOnUse"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${dark ? 0.55 : 0.14}"/></radialGradient>`);
  // (A7.5 browser test) light and shadow patterns stay out of the words' block (a leaf's shadow line through a
  // headline): masked there with a soft edge, a trace left so the wall still reads as one
  if (geo.text) {
    const t = geo.text, e = S * 0.04;
    defs.push(`<mask id="nowords" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/><rect x="${f1(t.x - e)}" y="${f1(t.y - e)}" width="${f1(t.w + e * 2)}" height="${f1(t.h + e * 2)}" rx="${f1(e)}" fill="#262626" filter="url(#b30)"/></mask>`);
  }
  const goboLayer = set.wall === "leaves" || set.wall === "window" || set.wall === "blinds" ? (geo.text ? `<g mask="url(#nowords)">${gobo}</g>` : gobo) : "";
  const svg = `${svgOpen(W, H)}<defs>${defs.join("")}</defs>${back.join("")}${floorEls.join("")}${goboLayer}${propsBack.join("")}${standEls.join("")}${propsFront.join("")}<rect width="${W}" height="${H}" fill="url(#vig)"/></svg>`;
  const base = await sharp(Buffer.from(svg)).removeAlpha().png().toBuffer();
  // the film grain (very light)
  const grain = await sharp(Buffer.from(`${svgOpen(W, H)}<defs><filter id="g" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed="${(o.seed >> 3) % 997}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.06"/></feComponentTransfer></filter></defs><rect width="${W}" height="${H}" filter="url(#g)"/></svg>`)).png().toBuffer();
  const png = await sharp(base).composite([{ input: grain, blend: "soft-light" }]).png().toBuffer();
  return { png, horizon: hz, stageBox: { x: Math.round(cx - standW / 2), y: Math.round(geo.groundY - topFace), w: Math.round(standW), h: Math.round(baseY - geo.groundY + topFace) }, surfaceTop: geo.groundY };
}

function surfaceTexture(surface: Surface, seed: number, P: Palette, dark: boolean, defs: string[], W: number, H: number, hz: number): string {
  const s = seed % 997;
  const area = `x="0" y="${hz}" width="${W}" height="${H - hz}"`;
  switch (surface) {
    case "linen":
      defs.push(`<filter id="linen" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.9 0.04" numOctaves="2" seed="${s}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.22"/></feComponentTransfer></filter>`);
      defs.push(`<filter id="folds" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.004 0.012" numOctaves="2" seed="${s + 3}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.25"/></feComponentTransfer></filter>`);
      return `<rect ${area} filter="url(#folds)" opacity="0.7"/><rect ${area} filter="url(#linen)"/>`;
    case "paper":
      defs.push(`<filter id="paper" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.5" numOctaves="3" seed="${s}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.12"/></feComponentTransfer></filter>`);
      return `<rect ${area} filter="url(#paper)"/>`;
    case "wood": {
      defs.push(`<filter id="wood" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.003 0.09" numOctaves="3" seed="${s}"/><feColorMatrix type="matrix" values="0 0 0 0 0.25  0 0 0 0 0.14  0 0 0 0 0.06  0 0 0 1.2 -0.25"/></filter>`);
      const planks: string[] = [];
      for (let k = 1; k < 6; k++) { const y = hz + (H - hz) * Math.pow(k / 6, 1.35); planks.push(`<rect x="0" y="${f1(y)}" width="${W}" height="${f1(Math.max(1, H * 0.0016 * (1 + k / 3)))}" fill="#1a0f06" fill-opacity="0.35"/>`); }
      return `<rect ${area} fill="${dark ? "#5a3a22" : "#9a6a42"}" fill-opacity="0.75"/><rect ${area} filter="url(#wood)"/>${planks.join("")}`;
    }
    case "concrete":
      defs.push(`<filter id="conc" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.008 0.012" numOctaves="3" seed="${s}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.3"/></feComponentTransfer></filter>`);
      return `<rect width="${W}" height="${H}" filter="url(#conc)" opacity="0.6"/><rect ${area} filter="url(#grainf)" opacity="0.4"/>`;
    case "stone":
      defs.push(`<filter id="stone" x="0" y="0" width="1" height="1"><feTurbulence type="turbulence" baseFrequency="0.006 0.02" numOctaves="4" seed="${s}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.18"/></feComponentTransfer></filter>`);
      return `<rect ${area} filter="url(#stone)"/>`;
    case "glossy":
      defs.push(`<linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${dark ? P.accent : "#ffffff"}" stop-opacity="${dark ? 0.12 : 0.35}"/><stop offset="0.25" stop-color="#ffffff" stop-opacity="0"/></linearGradient>`);
      return `<rect ${area} fill="url(#sheen)"/>`;
    default:
      return "";
  }
}

/* =====================================================================================
   3. The product on the set, then the words
   ===================================================================================== */

export type FontRef = { family: string; style: string; path: string | null };
export type StillWords = {
  headline: string | null;
  price: string | null;
  /** The logo file or the business's initials (null: no logo). */
  logo: { png: Buffer } | { initials: string } | null;
  type: LookType;
  fonts: { display: FontRef; text: FontRef };
  /** The market's font for words the bundled faces can't draw (another script), and right-to-left. */
  fallback: { font: string; rtl: boolean };
};

export type StillComposed = Composed & {
  report: RenderReport;
  gain: Gain;
  stage: number;
  /** The layout as drawn (the product zone may have moved under the words' measured block). */
  layout: StillLayout;
  /** The product layer as composed (relit, RGBA at the placed box) and the see-through map used (clear glass). */
  layer?: Raw;
  seeThrough?: Uint8Array | null;
  /** (A8.5 fix 1) A video plate's layers: the set alone and the product with its shadows (see composeStill `layers`). */
  split?: { back: Buffer; front: Buffer } | null;
};

/** The product's cast shadow: its own silhouette thrown on the floor behind it, leaning away from the light (a point at
 *  height h above the ground lands h·lean to the side and h·depth back), blurred for soft light. Full-frame RGBA. */
async function castShadow(alpha: Raw, at: Box, groundY: number, W: number, H: number, o: { lean: number; depth: number; blur: number; opacity: number }): Promise<{ layer: OverlayOptions; dx: number }> {
  const k = Math.min(1, 360 / Math.max(alpha.width, alpha.height));
  const sw = Math.max(1, Math.round(alpha.width * k)), sh = Math.max(1, Math.round(alpha.height * k));
  const small = await sharp(alpha.data, { raw: { width: alpha.width, height: alpha.height, channels: 1 } }).resize(sw, sh, { fit: "fill" }).raw().toBuffer();
  const gw = Math.round(W * k), gh = Math.round(H * k);
  const out = Buffer.alloc(gw * gh);
  const ground = (groundY - at.y) * k;
  let sumDx = 0, nDx = 0;
  for (let y = 0; y < sh; y++) {
    const hgt = Math.max(0, ground - y);
    const ny = Math.round(at.y * k + ground - hgt * o.depth);
    const dx = hgt * o.lean;
    if (ny < 0 || ny >= gh) continue;
    for (let x = 0; x < sw; x++) {
      const a = small[y * sw + x];
      if (a < 64) continue;
      const nx = Math.round(at.x * k + x + dx);
      if (nx < 0 || nx >= gw) continue;
      out[ny * gw + nx] = 255;
      sumDx += dx; nDx++;
    }
  }
  // close the gaps between thrown rows, then soften
  const soft = await sharp(out, { raw: { width: gw, height: gh, channels: 1 } }).blur(Math.max(0.6, o.blur * k)).resize(W, H, { fit: "fill" }).raw().toBuffer();
  const rgba = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) rgba[i * 4 + 3] = Math.round(Math.min(255, soft[i] * 1.3) * o.opacity);
  return { layer: { input: rgba, raw: { width: W, height: H, channels: 4 } }, dx: nDx ? sumDx / nDx / k : 0 };
}

/** The product's base: for each column, its lowest solid row (only columns whose lowest row is in the bottom 30 % of
 *  the product). A product photographed a little from above, or at an angle, has a slanted or curved base: `rise` is
 *  how far its higher end is above the lowest point (px); the stand's top must be at least that deep. */
export function baseContour(alpha: Raw): { points: { x: number; y: number }[]; x0: number; x1: number; bottom: number; rise: number } | null {
  const { width: w, height: h, data } = alpha;
  const low: number[] = new Array(w).fill(-1);
  let top = h, bottom = -1;
  for (let x = 0; x < w; x++) for (let y = h - 1; y >= 0; y--) if (data[y * w + x] >= 128) { low[x] = y; if (y > bottom) bottom = y; break; }
  for (let y = 0; y < h && top === h; y++) for (let x = 0; x < w; x++) if (data[y * w + x] >= 128) { top = y; break; }
  if (bottom < 0) return null;
  const band = bottom - (bottom - top) * 0.3;
  const pts = low.map((y, x) => ({ x, y })).filter((p) => p.y >= band);
  if (!pts.length) return null;
  const ys = pts.map((p) => p.y).sort((a, b) => a - b);
  const rise = bottom - ys[Math.floor(ys.length * 0.1)];
  return { points: pts, x0: pts[0].x, x1: pts[pts.length - 1].x, bottom, rise };
}

let capCache = new Map<string, number>();
/** A face's cap height per pixel of font size, measured once with Pango ("H" drawn at 200 px, trimmed). */
async function capRatio(font: FontRef): Promise<number> {
  const key = `${font.family} ${font.style}`;
  const hit = capCache.get(key);
  if (hit) return hit;
  try {
    const t = await sharp({ text: { text: "H", font: `${key} 200`, ...(font.path ? { fontfile: font.path } : {}), dpi: 72, rgba: true } }).png().toBuffer();
    const { info } = await sharp(t).trim({ threshold: 10 }).toBuffer({ resolveWithObject: true });
    const r = clamp(info.height / 200, 0.55, 0.85);
    capCache.set(key, r);
    return r;
  } catch {
    return 0.7;
  }
}
export const resetCapCache = () => { capCache = new Map(); };

const latin = (t: string) => /^[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]*$/u.test(t);

async function textPng(text: string, font: FontRef | { family: string; style: string; path: null; desc: string }, sizePx: number, colour: string, o: { tracking?: number; align: "left" | "centre" | "right"; width?: number; lineGap?: number }): Promise<{ png: Buffer; width: number; height: number }> {
  const ls = o.tracking ? ` letter_spacing="${Math.round(o.tracking * sizePx * 1024)}"` : "";
  const desc = "desc" in font ? `${font.desc} ${Math.round(sizePx)}` : `${font.family} ${font.style} ${Math.round(sizePx)}`;
  const { data, info } = await sharp({ text: { text: `<span foreground="${colour}"${ls}>${esc(text)}</span>`, font: desc, ...(font.path ? { fontfile: font.path } : {}), dpi: 72, rgba: true, align: o.align, ...(o.width ? { width: Math.round(o.width), wrap: "word" as const } : {}), ...(o.lineGap ? { spacing: Math.round(o.lineGap) } : {}) } }).png().toBuffer({ resolveWithObject: true });
  return { png: data, width: info.width, height: info.height };
}

/** Fits the headline: one line at the drawn size if it fits the block's width, else two lines (never a cut name),
 *  else smaller (down to the minimum readable size, then it may take a third line). */
async function fitHeadline(text: string, font: FontRef, cap: number, minCap: number, maxW: number, o: { tracking: number; align: "left" | "centre" | "right" }): Promise<{ size: number; cap: number; lines: string }> {
  const ratio = await capRatio(font);
  const words = text.split(/\s+/).filter(Boolean);
  const splits = (n: number): string[] => {
    if (n <= 1 || words.length < 2) return [words.join(" ")];
    if (n === 2) {
      let best = "", bestD = Infinity;
      for (let i = 1; i < words.length; i++) { const a = words.slice(0, i).join(" "), b = words.slice(i).join(" "); const d = Math.abs(a.length - b.length); if (d < bestD) { bestD = d; best = `${a}\n${b}`; } }
      return [best];
    }
    const per = Math.ceil(words.length / 3);
    return [[words.slice(0, per), words.slice(per, 2 * per), words.slice(2 * per)].map((x) => x.join(" ")).filter(Boolean).join("\n")];
  };
  for (let c = cap; c >= minCap - 0.01; c *= 0.94) {
    for (const n of [1, 2, ...(c <= minCap * 1.06 ? [3] : [])]) {
      const lines = splits(n)[0];
      const t = await textPng(lines, font, c / ratio, "#000000", { tracking: o.tracking, align: o.align });
      if (t.width <= maxW) return { size: c / ratio, cap: c, lines };
    }
  }
  return { size: minCap / ratio, cap: minCap, lines: splits(3)[0] };
}

/** One render: the set (drawn, or a photo/AI background), the product with its light, then the words. */
export async function composeStill(o: {
  width: number; height: number; family: LookFamily; set: StillSet | null; palette: Palette; params: StillParams; layout: StillLayout; seed: number;
  cutout: Buffer; view?: PhotoView | null; facts?: ProductLookFacts | null;
  /** A photographed or AI background instead of a drawn set: cropped so its surface band meets the ground line. */
  background?: { png: Buffer; surface?: [number, number] | null; lightX?: number | null } | null;
  words: StillWords | null;
  ratio: string;
  /** "none": the product's pixels get no gain at all (a framed photo). */
  gain?: "auto" | "none";
  /** Clear glass: the photo's backdrop colour (its see-through area shows the scene instead, tinted). */
  glass?: { backdrop: Rgb } | null;
  /** "exact": the rule before 2026-12-19 (one capped uniform gain, the photo's own pixels; kept for side-by-side
   *  comparisons only). Default "same": recognisably the same product, relit to the scene. */
  rule?: "same" | "exact";
  /** A glossy product (the analysis's finish or material, or its measured shine): specular lift and sheen. */
  glossy?: boolean;
  /** (A8.5 fix 1) A video plate: also return the set alone (JPEG) and the product with its shadows and reflection
   *  (PNG with alpha), so the renderer can draw ambient motion between them. */
  layers?: boolean;
}): Promise<StillComposed> {
  const { width: W, height: H, params } = o;
  const S = Math.min(W, H);
  // the words' real block first: a long name that wraps (or a price tag) takes more height than the plan's block, so
  // the product zone starts under the words actually drawn (every format keeps the same design; the words never
  // reach the product, so no format has to fall back)
  const layout = o.words && o.layout.text ? await clearOfWords(o.layout, o.words, o.palette, params, o.family, W, H) : o.layout;
  const trimmed = await trimToAlpha(o.cutout);
  const meta = await sharp(trimmed).metadata();
  const placed = fitInBox(meta.width!, meta.height!, layout.product, 2.5);
  const reference0 = await rawRgba(await sharp(trimmed).resize(placed.w, placed.h, { fit: "fill", kernel: "lanczos3" }).png().toBuffer());
  const alpha: Raw = { data: Buffer.alloc(placed.w * placed.h), width: placed.w, height: placed.h, channels: 1 };
  for (let i = 0; i < placed.w * placed.h; i++) alpha.data[i] = reference0.data[i * 4 + 3];
  const foot = footprint(alpha);
  // stand the product's lowest solid row on the ground line
  const lift = foot ? placed.h - (foot.bottom + 1) : 0;
  const at: Box = { ...placed, y: placed.y + lift };
  const groundY = layout.groundY;
  const base0 = baseContour(alpha);
  const footW = base0 ? base0.x1 - base0.x0 + 1 : foot ? foot.x1 - foot.x0 + 1 : placed.w * 0.8;
  const footCx = at.x + (base0 ? (base0.x0 + base0.x1 + 1) / 2 : foot ? (foot.x0 + foot.x1 + 1) / 2 : placed.w / 2);
  const baseRise = base0?.rise ?? 0;
  const free: "left" | "right" = layout.textAlign === "left" ? "right" : layout.textAlign === "right" ? "left" : params.lightX < 0.5 ? "right" : "left";
  const dark = LOOKS[o.family].tone === "dark";

  // the set
  let base: Buffer;
  let lightX = params.lightX;
  let surface: Surface | null = o.set?.surface ?? null;
  let hard = o.set?.light === "hard";
  if (o.background) {
    base = await fitScene(o.background.png, W, H, { surface: o.background.surface ?? null, floorY: groundY, seed: o.seed });
    if (o.background.lightX != null) lightX = o.background.lightX;
    surface = "matte";
    hard = false;
  } else {
    const set = await drawStillSet({ set: o.set!, family: o.family, palette: o.palette, width: W, height: H, geo: { product: at, groundY, footCx, footW, baseRise, horizon: layout.horizon, text: layout.text, free }, params, seed: o.seed });
    base = set.png;
  }
  const stage = await boxLightness(base, at);
  // the light match (same-product rule): a bounded exposure and white-balance move toward the stage, the key light's
  // falloff across the product, the scene's light wrapping its outline; clear glass shows the scene through it
  const exactRule = o.rule === "exact" || o.gain === "none";
  const gain: Gain = o.gain === "none" ? [1, 1, 1] : o.rule === "exact" ? exposureGain(o.facts ?? { lightness: 0.5 }, { lightness: stage, key: o.palette.key }) : relightGain(o.facts?.lightness ?? 0.5, stage, o.palette.key, o.facts?.saturation ?? 0.5);
  const seeThrough = o.glass && !exactRule ? seeThroughMap(reference0, o.glass.backdrop) : null;
  const product = exactRule ? applyGain(reference0, gain) : await relight(reference0, { gain, base, at, lightX: params.lightX, seeThrough, W, H, saturation: o.facts?.saturation ?? 0.5, glossy: o.glossy ?? glossyOf(o.facts) });

  const layers: OverlayOptions[] = [];
  // reflection (glossy only), contact shadow, cast shadow, rim: each its own layer, all under the product
  const reflection = surface === "glossy" ? params.reflection : 0;
  if (reflection > 0) layers.push(await reflectionLayer(product, at, groundY, W, H, reflection));
  const ry = Math.max(2, Math.min(at.h * 0.02, footW * 0.09));
  layers.push(ellipse(W, H, footCx, groundY - ry * 0.1, footW * 0.5, ry, Math.max(1.2, ry * 0.5), params.contact * (baseRise > ry * 2 ? 0.5 : 1)));
  if (base0 && baseRise > 2) {
    // the contact follows the base's own line (a slanted or curved base touches along it, not at one point)
    const pts = base0.points.filter((_, i) => i % 3 === 0).map((p) => `${f1(at.x + p.x)},${f1(at.y + p.y + 1)}`).join(" ");
    layers.push({ input: Buffer.from(`${svgOpen(W, H)}<defs>${blurDef("c", Math.max(1.5, S * 0.003))}</defs><polyline points="${pts}" fill="none" stroke="#000" stroke-opacity="${f1(params.contact * 0.9)}" stroke-width="${f1(Math.max(3, S * 0.006))}" stroke-linecap="round" filter="url(#c)"/></svg>`), left: 0, top: 0 });
  }
  const lean = (lightX < 0.5 ? 1 : -1) * params.cast * 0.45;
  const cast = await castShadow(alpha, at, groundY, W, H, { lean, depth: 0.22, blur: hard ? S * 0.006 : S * 0.022, opacity: params.castOpacity * (dark ? 1.1 : 1) });
  layers.push(cast.layer);
  // a rim glow separates a product from a dark stage (only the glow outside its outline shows)
  let pl = 0, pn = 0;
  for (let i = 0; i < at.w * at.h; i += 3) { const a = reference0.data[i * 4 + 3] / 255; pl += a * luminance([reference0.data[i * 4], reference0.data[i * 4 + 1], reference0.data[i * 4 + 2]]); pn += a; }
  const productL = pn ? pl / pn : 0.5;
  // (never on a dark product: on it the glow reads as a halo, a cut-out edge; its gloss and the key light separate it)
  // (the same-product rule: no rim glow at all; it reads as a halo, a cut-out edge. The key light, the gloss and the
  // contrast check separate the product)
  if (dark && !o.background && exactRule) {
    const rim = LOOKS[o.family].variants[0].light.rim * params.light * Math.max(0.3, Math.min(1, 1 - (productL - stage) * 1.4));
    if (rim > 0.05) layers.push(await silhouette(alpha, W, H, at, Math.max(6, at.h * 0.025), o.palette.accent, Math.min(0.8, rim * 0.5)));
  }
  layers.push({ input: product.data, raw: { width: at.w, height: at.h, channels: 4 }, left: at.x, top: at.y });
  const plate = await sharp(base).composite(layers).removeAlpha().png().toBuffer();
  const split = o.layers
    ? { back: await sharp(base).removeAlpha().jpeg(ENCODE).toBuffer(), front: await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toBuffer() }
    : null;
  const separation = await edgeSeparation(plate, alpha, at);
  const glow = await outlineGlow(plate, alpha, at);

  // the words
  const words: RenderReport["words"] = [];
  let final: Buffer = plate;
  if (o.words && layout.text) {
    // measured contrast below 4.5:1 anywhere (a busy patch under one line): again with a stronger feathered scrim
    // words that would reach the product (a long name wrapping to more lines than the block holds): smaller, never
    // below the minimum readable size (then the caller's next try changes the layout)
    let p2 = params;
    const draw = async (alpha = 0) => {
      for (let k = 0; ; k++) {
        try {
          return await drawWords(plate, layout, o.words!, o.palette, p2, o.family, at, W, H, alpha);
        } catch (e) {
          if (k >= 4 || p2.headline * 0.88 * wordScale(layout.format) < MIN_HEADLINE) throw e;
          p2 = { ...p2, headline: p2.headline * 0.88 };
        }
      }
    };
    let drawn = await draw();
    for (const alpha of [0.45, 0.7, 0.85]) {
      if (drawn.words.every((x) => x.role === "logo" || x.contrast === 0 || x.contrast >= 4.5)) break;
      drawn = await draw(alpha);
    }
    final = drawn.png;
    words.push(...drawn.words);
  } else if (o.words?.logo && layout.logo) {
    const drawn = await drawWords(plate, { ...layout, text: null }, { ...o.words, headline: null, price: null }, o.palette, params, o.family, at, W, H);
    final = drawn.png;
    words.push(...drawn.words);
  }
  // the product on top again: a feathered scrim's soft edge may reach into the product's box; nothing stays over it
  if (final !== plate) final = await sharp(final).composite([{ input: product.data, raw: { width: at.w, height: at.h, channels: 4 }, left: at.x, top: at.y }]).png().toBuffer();
  const flat = await sharp(final).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const finalRaw: Raw = { data: flat.data, width: flat.info.width, height: flat.info.height, channels: flat.info.channels };
  const exact = sameSolid(finalRaw, product, at) === 0;
  const jpeg = await sharp(flat.data, { raw: { width: W, height: H, channels: 3 } }).jpeg(ENCODE).toBuffer();
  const composed: Composed = { jpeg, width: W, height: H, product: at, reference: product, exact, overlays: { boxes: words.map((w) => w.box), minContrast: words.length ? Math.min(...words.filter((w) => w.role !== "logo").map((w) => w.contrast), 99) : null } };
  // the same-product check on what was drawn (the caller runs it again on its own)
  const check = exactRule ? await checkProduct(composed) : await checkStill(jpeg, { cutout: o.cutout, placed: at, layer: product, glass: o.glass ?? null });
  const report: RenderReport = {
    ratio: o.ratio, width: W, height: H, expected: { width: W, height: H }, product: at, check, gain,
    words, lightX, castDx: Math.round(cast.dx), reflection, surface,
    productLightness: r3(productL), stageLightness: r3(stage), safe: layout.safe, edgeSeparation: separation, outlineGlow: glow, fragments: cutoutFragments(alpha), spurs: cutoutSpurs(alpha),
  };
  return { ...composed, report, gain, stage: r3(stage), layout, layer: product, seeThrough, ...(split ? { split } : {}) };
}

/** The layout with the product zone moved under (or above) the words' measured block when they need more room than
 *  planned (the zone keeps at least a fifth of the frame; else the layout stays and the caller's retry shrinks words). */
async function clearOfWords(layout: StillLayout, w: StillWords, P: Palette, params: StillParams, family: LookFamily, W: number, H: number): Promise<StillLayout> {
  const blank = await sharp({ create: { width: W, height: H, channels: 3, background: { r: 128, g: 128, b: 128 } } }).png().toBuffer();
  let drawn: { words: RenderReport["words"] };
  try {
    drawn = await drawWords(blank, layout, w, P, params, family, { x: -10, y: -10, w: 0, h: 0 }, W, H);
  } catch {
    return layout;
  }
  const boxes = drawn.words.filter((x) => x.role !== "logo").map((x) => x.box);
  if (!boxes.length) return layout;
  const gap = Math.round(H * 0.03);
  const z = layout.product;
  const hits = boxes.filter((b) => overlapsBox({ x: b.x - gap, y: b.y - gap, w: b.w + gap * 2, h: b.h + gap * 2 }, z));
  if (!hits.length) return layout;
  const above = hits.every((b) => b.y + b.h / 2 < z.y + z.h / 2);
  if (above) {
    const y = Math.max(...hits.map((b) => b.y + b.h)) + gap;
    const h = z.y + z.h - y;
    if (h < H * 0.2) return layout;
    return { ...layout, product: { ...z, y, h } };
  }
  const bottom = Math.min(...hits.map((b) => b.y)) - gap;
  const h = bottom - z.y;
  if (h < H * 0.2) return layout;
  return { ...layout, product: { ...z, h }, groundY: Math.min(layout.groundY, bottom) };
}

const wordScale = (f: StillLayout["format"]) => (f === "tall" ? 1.3 : f === "wide" ? 1.08 : 1);

/** The words in the look's type. The block's ink is chosen on the frame's own pixels behind it (4.5:1); when no ink
 *  reaches it, a feathered scrim (no box, no rounded corners) with the least opacity that does. */
async function drawWords(plate: Buffer, layout: StillLayout, w: StillWords, P: Palette, params: StillParams, family: LookFamily, product: Box, W: number, H: number, minScrim = 0): Promise<{ png: Buffer; words: RenderReport["words"] }> {
  const S0 = Math.min(W, H);
  // a story-like frame is seen bigger on the phone: its words a little larger; a wide one a little too
  const S = S0 * wordScale(layout.format);
  const out: RenderReport["words"] = [];
  const layers: OverlayOptions[] = [];
  const t = w.type;
  const box = layout.text;
  const align = layout.textAlign;
  const rtl = w.fallback.rtl;
  const pangoAlign = (rtl ? "right" : align) as "left" | "centre" | "right";
  const head = w.headline ? (t.upper ? w.headline.toLocaleUpperCase() : w.headline) : null;
  const useBundled = (s: string) => latin(s);
  const fallbackFont = (style: string) => ({ family: w.fallback.font, style, path: null, desc: `${w.fallback.font.split(",")[0]} ${style}` }) as const;
  const items: { role: "headline" | "price"; png: Buffer; width: number; height: number; cap: number; text: string; ink: string; metal?: boolean }[] = [];
  // measure the background where the block goes (before choosing inks)
  const blockStats = box ? await backStats(plate, box) : null;
  const pick = (preferred: string) => (blockStats ? readableInk(blockStats, preferred) : { ink: preferred, scrim: null, contrast: 21 });
  const headInk = pick(P.ink);
  const textInk = pick(P.inkSoft);
  let scrim = headInk.scrim && textInk.scrim ? (headInk.scrim.alpha >= textInk.scrim.alpha ? headInk.scrim : textInk.scrim) : headInk.scrim ?? textInk.scrim;
  if (minScrim > (scrim?.alpha ?? 0)) scrim = { colour: luminance(hexToRgb(headInk.ink)) > 0.4 ? "#000000" : "#ffffff", alpha: minScrim };
  if (box && head) {
    const font = useBundled(head) ? w.fonts.display : null;
    // never below the minimum name size (a share of the frame's short side): a long name wraps instead
    const minCap = MIN_HEADLINE * S0;
    if (font) {
      const fit = await fitHeadline(head, font, Math.max(minCap, params.headline * S), minCap, box.w, { tracking: t.tracking, align: pangoAlign });
      // a metal fill only where its darker end still reads (else the solid ink)
      const metal = t.fill === "metal" && !headInk.scrim && !!blockStats && contrastRatio(hexToRgb(P.accent), luminance(hexToRgb(P.accent)) > luminance(blockStats.mean) ? blockStats.light : blockStats.dark) >= 4.6;
      const ink = metal ? P.light : headInk.ink;
      let img = await textPng(fit.lines, font, fit.size, ink, { tracking: t.tracking, align: pangoAlign, lineGap: fit.size * 0.12 });
      if (metal) img = await metalFill(img, P.light, P.accent);
      items.push({ role: "headline", ...img, cap: fit.cap, text: w.headline!, ink, metal });
    } else {
      const ff = fallbackFont("Bold");
      const size = Math.max(minCap, params.headline * S) / 0.72;
      const img = await textPng(head, ff, size, headInk.ink, { align: pangoAlign, width: box.w });
      items.push({ role: "headline", ...img, cap: size * 0.72, text: w.headline!, ink: headInk.ink });
    }
  }
  let priceItem: (typeof items)[number];
  if (box && w.price) {
    const font = useBundled(w.price) ? w.fonts.text : fallbackFont("Medium");
    const headCap = items[0]?.cap ?? params.headline * S;
    const cap = Math.max(MIN_TYPE.secondary * S, headCap * (t.price === "block" ? 0.6 : 0.56));
    const ratio = "desc" in font ? 0.72 : await capRatio(font);
    if (t.price === "block") {
      const lc = labelColours(P.accent);
      const img = await textPng(w.price, font, cap / ratio, lc.ink, { tracking: 0.04, align: "left" });
      const padX = Math.round(cap * 0.7), padY = Math.round(cap * 0.5);
      const bw = img.width + padX * 2, bh = img.height + padY * 2;
      const tag = await sharp(Buffer.from(`${svgOpen(bw, bh)}<rect width="${bw}" height="${bh}" fill="${lc.fill}"/></svg>`)).composite([{ input: img.png, left: padX, top: padY }]).png().toBuffer();
      priceItem = { role: "price", png: tag, width: bw, height: bh, cap, text: w.price, ink: lc.ink };
      out.push({ role: "price", text: w.price, box: { x: 0, y: 0, w: bw, h: bh }, cap, contrast: lc.contrast });
    } else {
      const img = await textPng(w.price, font, cap / ratio, textInk.ink, { tracking: t.upper ? 0.08 : 0.02, align: pangoAlign });
      priceItem = { role: "price", ...img, cap, text: w.price, ink: textInk.ink };
    }
    items.push(priceItem);
  }
  // stack: headline, a rule (when the look has one), the price; aligned in the block, vertically per placement
  if (box && items.length) {
    const gap = Math.round(S * 0.018);
    const ruleH = t.rule ? Math.max(2, Math.round(S * 0.0022)) : 0;
    const ruleW = Math.round(S * 0.07);
    const total = items.reduce((s, it) => s + it.height, 0) + gap * (items.length - 1) + (ruleH ? gap + ruleH : 0);
    const onBottom = box.y + box.h / 2 > H / 2;
    let y = onBottom ? box.y + box.h - total : box.y;
    if (layout.format === "wide") y = Math.round(box.y + (box.h - total) / 2);
    const xOf = (wd: number) => (pangoAlign === "centre" ? Math.round(box.x + (box.w - wd) / 2) : pangoAlign === "left" ? box.x : box.x + box.w - wd);
    const blockW = Math.max(...items.map((it) => it.width), ruleW);
    const blockBox: Box = { x: xOf(blockW), y, w: blockW, h: total };
    if (scrim) {
      // (A7.5 browser test) a soft elliptical glow behind the block, fading to nothing well outside it (a blurred
      // rectangle read as a pale box): full strength over the words, no edge anywhere
      const pad = Math.round(S * 0.05);
      // (the block sits inside the full-strength core: the half-axes are the block's half-size times √2, plus the fade)
      const rx = (blockBox.w / 2) * 1.42 / 0.55 * 0.6 + pad * 2.5, ry = (blockBox.h / 2) * 1.42 / 0.55 * 0.6 + pad * 2.5;
      const sw = Math.round(rx * 2), sh = Math.round(ry * 2);
      const a = Math.min(0.92, scrim.alpha * 1.1);
      // never over the product (its pixels stay the owner's): the glow is cut away over the product's box
      const lx0 = Math.round(blockBox.x + blockBox.w / 2 - rx), ty0 = Math.round(blockBox.y + blockBox.h / 2 - ry);
      // (A7.5 re-test) a soft cut: the box grown by the feather, then blurred (σ = feather/3), so the glow is still
      // zero over the product and fades out around it with no edge
      const fe = Math.max(6, Math.round(S * 0.04));
      const cut = `${blurDef("smb", fe / 3)}<mask id="sm" maskUnits="userSpaceOnUse" x="0" y="0" width="${sw}" height="${sh}"><rect width="${sw}" height="${sh}" fill="#fff"/><rect x="${product.x - lx0 - fe}" y="${product.y - ty0 - fe}" width="${product.w + fe * 2}" height="${product.h + fe * 2}" fill="#000" filter="url(#smb)"/></mask>`;
      const svg = `${svgOpen(sw, sh)}<defs>${cut}<radialGradient id="sg" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${scrim.colour}" stop-opacity="${a}"/><stop offset="0.55" stop-color="${scrim.colour}" stop-opacity="${a}"/><stop offset="0.7" stop-color="${scrim.colour}" stop-opacity="${a * 0.7}"/><stop offset="0.85" stop-color="${scrim.colour}" stop-opacity="${a * 0.3}"/><stop offset="1" stop-color="${scrim.colour}" stop-opacity="0"/></radialGradient></defs><ellipse cx="${rx}" cy="${ry}" rx="${rx}" ry="${ry}" fill="url(#sg)" mask="url(#sm)"/></svg>`;
      const lx = Math.round(blockBox.x + blockBox.w / 2 - rx), ty = Math.round(blockBox.y + blockBox.h / 2 - ry);
      // clipped to the frame (an overlay may not reach outside it)
      const cl = Math.max(0, -lx), ct = Math.max(0, -ty);
      const cw = Math.min(sw - cl, W - Math.max(0, lx)), ch = Math.min(sh - ct, H - Math.max(0, ty));
      if (cw > 0 && ch > 0) layers.push({ input: await sharp(Buffer.from(svg)).extract({ left: cl, top: ct, width: cw, height: ch }).png().toBuffer(), left: Math.max(0, lx), top: Math.max(0, ty) });
    }
    for (const [k, it] of items.entries()) {
      const x = xOf(it.width);
      layers.push({ input: it.png, left: Math.max(0, x), top: Math.max(0, Math.round(y)) });
      const b: Box = { x, y: Math.round(y), w: it.width, h: it.height };
      if (it.role === "price" && t.price === "block") { const e = out.find((q) => q.role === "price"); if (e) e.box = b; }
      else out.push({ role: it.role, text: it.text, box: b, cap: it.cap, contrast: 0 });
      y += it.height + gap;
      if (k === 0 && ruleH) {
        const rx = pangoAlign === "centre" ? Math.round(box.x + (box.w - ruleW) / 2) : pangoAlign === "left" ? box.x : box.x + box.w - ruleW;
        layers.push({ input: { create: { width: ruleW, height: ruleH, channels: 4, background: { ...rgbObj(t.fill === "metal" ? P.accent : items[0].ink), alpha: 0.85 } } }, left: rx, top: Math.round(y) });
        y += ruleH + gap;
      }
    }
  }
  // the logo: the file (contained in its box) or the initials in a thin ring
  if (w.logo && layout.logo) {
    const lb = layout.logo;
    const st = await backStats(plate, lb);
    const ink = readableInk(st, P.ink).ink;
    let png: Buffer;
    if ("png" in w.logo) png = await sharp(w.logo.png).resize(lb.w, lb.h, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    else {
      const ring = `${svgOpen(lb.w, lb.h)}<circle cx="${lb.w / 2}" cy="${lb.h / 2}" r="${lb.w / 2 - Math.max(1.5, lb.w * 0.03)}" fill="none" stroke="${ink}" stroke-width="${f1(Math.max(1.5, lb.w * 0.03))}"/></svg>`;
      const letters = await textPng(w.logo.initials.slice(0, 3), latin(w.logo.initials) ? w.fonts.text : fallbackFont("Medium"), lb.h * 0.34 / 0.72, ink, { align: "centre", tracking: 0.06 });
      png = await sharp(Buffer.from(ring)).composite([{ input: letters.png, left: Math.max(0, Math.round((lb.w - letters.width) / 2)), top: Math.max(0, Math.round((lb.h - letters.height) / 2)) }]).png().toBuffer();
    }
    layers.push({ input: png, left: lb.x, top: lb.y });
    out.push({ role: "logo", text: "logo", box: lb, cap: 0, contrast: 0 });
  }
  const png = layers.length ? await sharp(plate).composite(layers).png().toBuffer() : plate;
  // contrast measured on the frame: each word's ink against the plate (with the scrim) under its own box
  const withScrim = scrim ? await sharp(plate).composite(layers.slice(0, 1)).png().toBuffer() : plate;
  for (const x of out) {
    if (x.role === "logo" || (x.role === "price" && t.price === "block")) continue;
    const it = items.find((i) => i.role === x.role);
    if (!it) continue;
    const st = await backStats(withScrim, x.box);
    const ink = hexToRgb(it.role === "headline" && it.metal ? P.accent : it.ink);
    const worst = luminance(ink) > luminance(st.mean) ? st.light : st.dark;
    x.contrast = Math.round(contrastRatio(ink, worst) * 100) / 100;
  }
  // nothing over the product
  for (const x of out) if (overlapsBox(x.box, product)) throw new Error(`The ${x.role} would cover the product.`);
  return { png, words: out };
}

const rgbObj = (hex: string) => { const [r, g, b] = hexToRgb(hex); return { r, g, b }; };

/** Words in a metal fill: a vertical gradient (light → accent) through the words' own shape. */
async function metalFill(img: { png: Buffer; width: number; height: number }, light: string, accent: string): Promise<{ png: Buffer; width: number; height: number }> {
  const svg = `${svgOpen(img.width, img.height)}<defs><linearGradient id="m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="0.55" stop-color="${mix(light, accent, 0.5)}"/><stop offset="1" stop-color="${accent}"/></linearGradient></defs><rect width="${img.width}" height="${img.height}" fill="url(#m)"/></svg>`;
  const png = await sharp(Buffer.from(svg)).composite([{ input: img.png, blend: "dest-in" }]).png().toBuffer();
  return { ...img, png };
}

/** (A7.5 browser test) Where the subject of a photo most likely is, when no clean cut-out says it (shares of the
 *  photo): the box holding the middle ~86 % of the photo's edge energy in each direction (a sharp subject on a softer
 *  or plainer background carries most of it), widened by 4 %. Used to keep the words of the full-photo design clear of
 *  the subject; null when the energy is spread over almost the whole photo (no subject to keep clear). */
export async function saliencyBox(photo: Buffer): Promise<{ x: number; y: number; w: number; h: number } | null> {
  const { data, info } = await sharp(photo).removeAlpha().greyscale().resize({ width: 192, height: 192, fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  const colE = new Float64Array(w), rowE = new Float64Array(h);
  let total = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = data[i + 1] - data[i - 1], gy = data[i + w] - data[i - w];
    // edges only (flat noise and gentle gradients carry little)
    const e = Math.max(0, Math.hypot(gx, gy) - 6);
    colE[x] += e; rowE[y] += e; total += e;
  }
  if (total <= 0) return null;
  const span = (a: Float64Array, n: number) => {
    let acc = 0, lo = 0, hi = n - 1;
    for (let k = 0; k < n; k++) { acc += a[k]; if (acc >= total * 0.07) { lo = k; break; } }
    acc = 0;
    for (let k = n - 1; k >= 0; k--) { acc += a[k]; if (acc >= total * 0.07) { hi = k; break; } }
    return [lo / n, (hi + 1) / n];
  };
  const [x0, x1] = span(colE, w), [y0, y1] = span(rowE, h);
  const pad = 0.04;
  const box = { x: Math.max(0, x0 - pad), y: Math.max(0, y0 - pad), w: 0, h: 0 };
  box.w = Math.min(1, x1 + pad) - box.x; box.h = Math.min(1, y1 + pad) - box.y;
  return box.w * box.h > 0.85 ? null : { x: r3(box.x), y: r3(box.y), w: r3(box.w), h: r3(box.h) };
}

/** The owner's whole photo, opaque (its facts are measured on it when there is no usable cut-out). */
export async function framedPrint(photo: Buffer): Promise<Buffer> {
  return sharp(photo).removeAlpha().ensureAlpha().png().toBuffer();
}

/** (A7.5 fix 1) The full-photo design: when the cut-out can't be trusted (a rough outline, an outline cut by the
 *  photo's edge, a cut-out that holds more than the product), the owner's whole photo fills the frame under a clean
 *  band in the look's colour that carries the words. The photo is cropped around the product (never through it) and
 *  graded with one uniform, capped gain toward the look; its pixels are otherwise the owner's (checked like a cut-out).
 *  No card, no stand: a designed post, not a slideshow. */
export async function composeStillFullBleed(o: {
  width: number; height: number; family: LookFamily; palette: Palette; params: StillParams; layout: StillLayout; seed: number;
  photo: Buffer; words: StillWords | null; ratio: string;
  /** The product's box in the photo (shares), when known: the crop keeps it whole. */
  focus?: { x: number; y: number; w: number; h: number } | null;
  /** (A7.5) A close-up: the product's box fills this share of its room (rules/presentation.ts CLOSEUP_FILL), whole,
   *  with a little margin: tight, never cut off. */
  closeup?: number | null;
  /** (A7.5 browser test) the focus is an estimate (a poor cut-out's box, or where the photo's detail is), not a clean
   *  product box: it only keeps the words clear (a thin margin, so the photo shrinks as little as it can). */
  estimate?: boolean;
  /** (A8.5 fix 1) A video plate: the product's room on the canvas (the video's product zone; the words are drawn by
   *  the renderer above and below it). The photo still covers the whole canvas; an unknown or estimated subject's
   *  checked area is this room. */
  room?: Box | null;
}): Promise<StillComposed & { source: Buffer }> {
  const { width: W, height: H, layout } = o;
  const format = layout.format;
  const dark = LOOKS[o.family].tone === "dark";
  const P = o.palette;
  const safe = layout.safe;
  const hasWords = !!(o.words && (o.words.headline || o.words.price));
  // over a photo the price is plain type on the gradient (a loud block fights a busy photo)
  const overWords: StillWords | null = o.words ? (o.words.type.price === "block" ? { ...o.words, type: { ...o.words.type, price: "plain" } } : o.words) : null;
  const side = Math.round(W * safe.side);
  const logoSize = Math.round(Math.min(W, H) * 0.065);
  const top = format === "tall" ? Math.round(H * safe.top) : Math.round(H * 0.04);
  // the band: a top band (the words where every format's scene design has them), a left column in a wide frame; its
  // height fits the words actually drawn (measured first), so the photo gets the rest
  const maxShare = !hasWords && !o.words?.logo ? 0 : format === "tall" ? safe.top + 0.2 : format === "portrait" ? 0.28 : format === "square" ? 0.26 : 0.38;
  const wordsBoxFor = (bandH: number, bandW: number): Box | null => !hasWords ? null : format === "wide"
    ? { x: side, y: Math.round(H * 0.1), w: bandW - side * 2, h: Math.round(H * 0.8) }
    : { x: side + logoSize + Math.round(W * 0.02), y: top, w: W - 2 * (side + logoSize + Math.round(W * 0.02)), h: bandH - top - Math.round(H * 0.02) };
  const logoBox: Box | null = o.words?.logo ? (format === "wide" ? { x: side, y: Math.round(H * 0.04), w: logoSize, h: logoSize } : { x: side, y: top, w: logoSize, h: logoSize }) : null;
  let bandH = format === "wide" ? H : Math.round(H * maxShare);
  const bandW = format === "wide" ? Math.round(W * maxShare) : W;
  let params = o.params;
  if (format !== "wide" && maxShare > 0) {
    // measure the words in the largest band (a long name gets smaller down to the minimum, then wraps)
    const blank = await sharp({ create: { width: W, height: H, channels: 3, background: { r: 128, g: 128, b: 128 } } }).png().toBuffer();
    const wb = wordsBoxFor(bandH, bandW);
    let bottom = (logoBox ? logoBox.y + logoBox.h : top);
    for (let k = 0; wb && overWords; k++) {
      const d = await drawWords(blank, { ...layout, text: wb, textAlign: "centre", logo: logoBox, product: { x: -10, y: -10, w: 0, h: 0 } }, overWords, P, params, o.family, { x: -10, y: -10, w: 0, h: 0 }, W, H).catch(() => null);
      const b = d ? Math.max(...d.words.filter((x) => x.role !== "logo").map((x) => x.box.y + x.box.h), 0) : Infinity;
      if (b <= bandH - Math.round(H * 0.025) || k >= 4 || params.headline * 0.88 * wordScale(format) < MIN_HEADLINE) { bottom = Math.max(bottom, Number.isFinite(b) ? b : bandH); break; }
      params = { ...params, headline: params.headline * 0.88 };
    }
    bandH = Math.min(bandH, bottom + Math.round(H * (format === "tall" ? 0.03 : 0.04)));
  }
  const band: Box = format === "wide" ? { x: 0, y: 0, w: bandW, h: H } : { x: 0, y: 0, w: W, h: bandH };
  // the product's room: the canvas outside the words' band (the photo itself fills the whole canvas, edge to edge)
  const region: Box = o.room ?? (format === "wide" ? { x: band.w, y: 0, w: W - band.w, h: H } : { x: 0, y: band.h, w: W, h: H - band.h });
  const meta = await sharp(o.photo).metadata();
  const pw = meta.width!, ph = meta.height!;
  // the product's box, known only from a clean cut-out; unknown (a poor cut-out): a plain cover crop of the photo
  const known = !!(o.focus && o.focus.w > 0 && o.focus.h > 0);
  // (A7.5 re-test) an estimated subject (a poor cut-out's box or the saliency box): a plain cover crop centred on it,
  // allowed to crop it; never the inset over a blurred copy (that is only for a clean product box a cover crop cuts)
  const est = known && !!o.estimate;
  const f = known ? o.focus! : { x: 0, y: 0, w: 1, h: 1 };
  const bx = f.x * pw, by = f.y * ph, bw = Math.max(1, f.w * pw), bh = Math.max(1, f.h * ph);
  const m = Math.round(Math.min(W, H) * (o.estimate ? 0.012 : 0.04));
  // a margin round the product, except on a side where the product already meets the photo's edge (it is cut there in
  // the photo itself: it may meet the frame's edge too, rather than leave a band)
  const touch = { l: bx <= pw * 0.005, r: bx + bw >= pw * 0.995, t: by <= ph * 0.005, b: by + bh >= ph * 0.995 };
  // (A7.5 browser test) only where the product's room meets the frame's own edge: against the words' band the margin stays
  const mg = { l: touch.l && region.x === 0 ? 0 : m, r: touch.r && region.x + region.w >= W ? 0 : m, t: touch.t && region.y === 0 ? 0 : m, b: touch.b && region.y + region.h >= H ? 0 : m };
  // the scale: a close-up fills that share of the product's room with the product's box (tight, never cutting it); a
  // full photo is a cover crop (it fills the canvas, the excess cropped, the crop sliding to keep the product and its
  // margin inside), smaller only when a cover crop would cut the product; an unknown box: a plain cover crop
  const cover = Math.max(W / pw, H / ph);
  // (a wide frame: the words' side panel, the photo cover-cropped into the rest beside it; else the whole canvas)
  const panel = est && format === "wide" && maxShare > 0;
  const s = panel ? Math.max(region.w / pw, region.h / ph) : est ? Math.max(W / pw, H / ph) : o.closeup && known
    ? clamp(o.closeup, 0.5, 0.85) * Math.min(region.w / bw, region.h / bh)
    : !known ? cover : Math.min(cover, (region.w - mg.l - mg.r) / bw, (region.h - mg.t - mg.b) / bh);
  const PW = Math.max(1, Math.round(pw * s)), PH = Math.max(1, Math.round(ph * s));
  // the offset: the product centred in its room, then the photo moved to cover the canvas where it can, the whole
  // product always inside its room (that wins: never a cut-off product)
  const offset = (canvas: number, P: number, b0: number, b1: number, r0: number, r1: number, m0: number, m1: number) => {
    let v = (r0 + r1) / 2 - ((b0 + b1) / 2) * s;
    if (P >= canvas) v = clamp(v, canvas - P, 0);
    const lo = r0 + m0 - b0 * s, hi = r1 - m1 - b1 * s;
    return Math.round(lo <= hi ? clamp(v, lo, hi) : (lo + hi) / 2);
  };
  const centre = (canvas: number, P: number, c: number, r0: number, r1: number) => Math.round(clamp((r0 + r1) / 2 - c * s, canvas - P, 0));
  const ox = panel ? Math.round(region.x + clamp(region.w / 2 - (bx + bw / 2) * s, region.w - PW, 0)) : est ? centre(W, PW, bx + bw / 2, region.x, region.x + region.w) : known ? offset(W, PW, bx, bx + bw, region.x, region.x + region.w, mg.l, mg.r) : Math.round((W - PW) / 2);
  // (vertically, the subject's top goes just under the words where the crop allows: a head stays clear of a headline
  // before the subject's foot does)
  const oy = est ? Math.round(clamp(region.y + m - by * s, H - PH, 0)) : known ? offset(H, PH, by, by + bh, region.y, region.y + region.h, mg.t, mg.b) : Math.round((H - PH) / 2);
  const scaled = await sharp(o.photo).removeAlpha().resize(PW, PH, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
  const padL = Math.max(0, ox), padT = Math.max(0, oy), padR = Math.max(0, W - (ox + PW)), padB = Math.max(0, H - (oy + PH));
  const window = async (buf: Buffer, w: number, h: number) => {
    const ext = await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).extend({ top: padT, bottom: padB, left: padL, right: padR, background: { r: 0, g: 0, b: 0 } }).raw().toBuffer({ resolveWithObject: true });
    return sharp(ext.data, { raw: { width: ext.info.width, height: ext.info.height, channels: 3 } }).extract({ left: Math.max(0, -ox), top: Math.max(0, -oy), width: W, height: H }).raw().toBuffer();
  };
  const sharpWin = await window(scaled, PW, PH);
  let canvasRgb = sharpWin;
  if (padL || padT || padR || padB) {
    // only when a cover crop would cut the product: the backdrop is the whole photo scaled to cover the canvas, heavily
    // blurred (about 50 px at 1080) and darkened; the photo sits on it over a soft feathered edge (no inset line, no
    // stretched edge pixels, never a flat colour block)
    const blurred = await sharp(o.photo).removeAlpha().resize(W, H, { fit: "cover" }).blur(Math.max(8, Math.min(W, H) * 0.024)).raw().toBuffer();
    const feather = Math.max(6, Math.min(W, H) * 0.05);
    canvasRgb = Buffer.alloc(W * H * 3);
    const x0 = ox, x1 = ox + PW, y0 = oy, y1 = oy + PH;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let d = Infinity;
      if (padL) d = Math.min(d, x - x0);
      if (padR) d = Math.min(d, x1 - 1 - x);
      if (padT) d = Math.min(d, y - y0);
      if (padB) d = Math.min(d, y1 - 1 - y);
      const wgt = clamp(d / feather, 0, 1);
      const k = (y * W + x) * 3;
      const e = wgt * wgt * (3 - 2 * wgt);
      for (let c = 0; c < 3; c++) canvasRgb[k + c] = Math.round(sharpWin[k + c] * e + blurred[k + c] * 0.72 * (1 - e));
    }
  }
  const canvas = await rawRgba(await sharp(canvasRgb, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer());
  // the product on the canvas (the check's reference: the owner's photo at that size, unchanged but for the grade)
  // (an unknown box: the photo's area clear of the words' band and its fade stands for it)
  const fadeH = Math.round(band.h * 1.35), fadeW = Math.round(band.w * 1.3);
  const pb: Box = known && !est
    ? { x: clamp(Math.round(ox + bx * s), 0, W - 1), y: clamp(Math.round(oy + by * s), 0, H - 1), w: 0, h: 0 }
    : o.room ? { ...o.room }
      : format === "wide" ? { x: maxShare > 0 ? Math.min(W - 2, fadeW + 1) : 0, y: 0, w: 0, h: H } : { x: 0, y: maxShare > 0 ? Math.min(H - 2, fadeH + 1) : 0, w: W, h: 0 };
  if (known && !est) { pb.w = Math.max(1, Math.min(W - pb.x, Math.round(bw * s))); pb.h = Math.max(1, Math.min(H - pb.y, Math.round(bh * s))); }
  else if (o.room) { /* the room as given */ }
  else if (format === "wide") pb.w = W - pb.x; else pb.h = H - pb.y;
  // the grade: one uniform gain toward the look (a dark look a little deeper, a light one a little brighter, the key
  // light's white balance), capped like a cut-out's
  let ls = 0, ln = 0;
  for (let i = 0; i < W * H; i += 7) { ls += luminance([canvas.data[i * 4], canvas.data[i * 4 + 1], canvas.data[i * 4 + 2]]); ln++; }
  const lp = ln ? ls / ln : 0.5;
  const gain = exposureGain({ lightness: lp }, { lightness: clamp(lp + (dark ? -0.16 : 0.1), 0, 1), key: P.key });
  const graded = applyGain(canvas, gain);
  const cropRaw = async (r: Raw) => rawRgba(await sharp(r.data, { raw: { width: W, height: H, channels: 4 } }).extract({ left: pb.x, top: pb.y, width: pb.w, height: pb.h }).png().toBuffer());
  const product = await cropRaw(graded);
  const source = await sharp((await cropRaw(canvas)).data, { raw: { width: pb.w, height: pb.h, channels: 4 } }).png().toBuffer();
  // the words' gradient: from the band's edge into the photo, stopping short of the product (its pixels stay the
  // photo's); light ink on a dark fade, or dark ink on a light one when the photo there is light
  const layers: OverlayOptions[] = [];
  const bandStats = maxShare > 0 ? await backStats(await sharp(graded.data, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer(), band) : null;
  let fadeColour = "#000000";
  if (bandStats) {
    const lightBand = luminance(bandStats.mean) > 0.62;
    fadeColour = lightBand ? "#ffffff" : "#000000";
    // (A7.5 browser test) a mid-tone band (neither clearly light nor dark) gets a deeper fade, so the words read on it
    // without a scrim of their own
    const lb = luminance(bandStats.mean);
    const a0 = lightBand ? 0.7 : lb > 0.3 ? 0.78 : 0.62;
    if (format === "wide") {
      const gw = Math.max(1, Math.min(W, Math.round(band.w * 1.3), pb.x - 1));
      layers.push({ input: Buffer.from(`${svgOpen(gw, H)}<defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${fadeColour}" stop-opacity="${a0}"/><stop offset="0.72" stop-color="${fadeColour}" stop-opacity="${a0 * 0.75}"/><stop offset="1" stop-color="${fadeColour}" stop-opacity="0"/></linearGradient></defs><rect width="${gw}" height="${H}" fill="url(#g)"/></svg>`), left: 0, top: 0 });
    } else {
      const gh = Math.max(1, Math.min(H, Math.round(band.h * 1.35), pb.y - 1));
      layers.push({ input: Buffer.from(`${svgOpen(W, gh)}<defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${fadeColour}" stop-opacity="${a0}"/><stop offset="0.7" stop-color="${fadeColour}" stop-opacity="${a0 * 0.75}"/><stop offset="1" stop-color="${fadeColour}" stop-opacity="0"/></linearGradient></defs><rect width="${W}" height="${gh}" fill="url(#g)"/></svg>`), left: 0, top: 0 });
    }
  }
  const plate = await sharp(graded.data, { raw: { width: W, height: H, channels: 4 } }).composite(layers).removeAlpha().png().toBuffer();
  const bandColour = fadeColour;
  // (A7.5 browser test) the words' inks follow the fade (light on a dark one, dark on a light one): the look's own ink
  // when it already reads there, else white or near-black, so no scrim box is needed over the photo
  const onDark = fadeColour === "#000000";
  const reads = (ink: string) => (onDark ? luminance(hexToRgb(ink)) > 0.6 : luminance(hexToRgb(ink)) < 0.12);
  const Pw: Palette = { ...P, ink: reads(P.ink) ? P.ink : onDark ? "#ffffff" : "#141414", inkSoft: reads(P.inkSoft) ? P.inkSoft : onDark ? "#f4f4f4" : "#1f1f1f" };
  const wordsBox = wordsBoxFor(band.h, band.w);
  const wl: StillLayout = { ...layout, product: pb, groundY: pb.y + pb.h, text: wordsBox, textAlign: format === "wide" ? "left" : "centre", logo: logoBox };
  let words: RenderReport["words"] = [];
  let final: Buffer = plate;
  if (overWords && (wordsBox || logoBox)) {
    const d = await drawWords(plate, wl, wordsBox ? overWords : { ...overWords, headline: null, price: null }, Pw, params, o.family, pb, W, H);
    words = d.words; final = d.png;
  }
  const flat = await sharp(final).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const finalRaw: Raw = { data: flat.data, width: flat.info.width, height: flat.info.height, channels: flat.info.channels };
  const exact = sameSolid(finalRaw, product, pb) === 0;
  const jpeg = await sharp(flat.data, { raw: { width: W, height: H, channels: 3 } }).jpeg(ENCODE).toBuffer();
  const composed: Composed = { jpeg, width: W, height: H, product: pb, reference: product, exact, overlays: { boxes: words.map((w) => w.box), minContrast: words.length ? Math.min(...words.filter((w) => w.role !== "logo").map((w) => w.contrast), 99) : null } };
  const check = await checkProduct(composed);
  const report: RenderReport = {
    ratio: o.ratio, width: W, height: H, expected: { width: W, height: H }, product: pb, check, gain,
    words, lightX: null, castDx: null, reflection: 0, surface: null, fullBleed: true, edgeSeparation: null,
    productLightness: r3(lp), stageLightness: r3(luminance(hexToRgb(bandColour))), safe,
  };
  return { ...composed, report, gain, stage: r3(luminance(hexToRgb(bandColour))), source, layout: wl, layer: product, seeThrough: null };
}

/** (A7.5) The flat lay: seen from straight above, the look's surface fills the frame (no wall, no horizon); the
 *  owner's cut-out lies on it, relit like on a set, with a soft drop shadow away from the key light; a few props lie
 *  around it, never under the product or the words. Words and checks as on a set. */
export async function composeFlatLay(o: {
  width: number; height: number; family: LookFamily; set: StillSet; palette: Palette; params: StillParams; layout: StillLayout; seed: number;
  cutout: Buffer; facts?: ProductLookFacts | null; words: StillWords | null; ratio: string;
  glass?: { backdrop: Rgb } | null;
  glossy?: boolean;
}): Promise<StillComposed> {
  const { width: W, height: H, params, palette: P } = o;
  const S = Math.min(W, H);
  const dark = LOOKS[o.family].tone === "dark";
  const layout = o.words && o.layout.text ? await clearOfWords(o.layout, o.words, P, params, o.family, W, H) : o.layout;
  const trimmed = await trimToAlpha(o.cutout);
  const meta = await sharp(trimmed).metadata();
  // the product centred in the room under the words (a flat lay has no ground line)
  const top = layout.text && layout.format !== "wide" ? layout.text.y + layout.text.h + Math.round(H * 0.03) : Math.round(H * 0.07);
  const left = layout.text && layout.format === "wide" ? layout.text.x + layout.text.w + Math.round(W * 0.03) : Math.round(W * 0.07);
  const room: Box = { x: left, y: top, w: W - left - Math.round(W * 0.07), h: H - top - Math.round(H * 0.07) };
  const zone: Box = { x: room.x + Math.round(room.w * 0.06), y: room.y + Math.round(room.h * 0.04), w: Math.round(room.w * 0.88), h: Math.round(room.h * 0.92) };
  const at = fitInBox(meta.width!, meta.height!, zone, 2.5);
  const reference0 = await rawRgba(await sharp(trimmed).resize(at.w, at.h, { fit: "fill", kernel: "lanczos3" }).png().toBuffer());
  const alpha: Raw = { data: Buffer.alloc(at.w * at.h), width: at.w, height: at.h, channels: 1 };
  for (let i = 0; i < at.w * at.h; i++) alpha.data[i] = reference0.data[i * 4 + 3];
  const lightLeft = params.lightX < 0.5;
  const r = rng(o.seed + 17);
  // the surface: the look's floor colours, lit from the key light's corner, its texture, a soft vignette
  const defs: string[] = [];
  defs.push(`<filter id="grainf" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${o.seed % 997}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.5"/></feComponentTransfer></filter>`);
  defs.push(`<linearGradient id="fl" x1="${lightLeft ? 0 : 1}" y1="0" x2="${lightLeft ? 1 : 0}" y2="1"><stop offset="0" stop-color="${P.floor[1]}"/><stop offset="1" stop-color="${P.floor[0]}"/></linearGradient>`);
  defs.push(`<radialGradient id="key" cx="${lightLeft ? 0.15 : 0.85}" cy="0.05" r="0.9"><stop offset="0" stop-color="#ffffff" stop-opacity="${dark ? 0.1 : 0.22}"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>`);
  defs.push(`<radialGradient id="vig" cx="0.5" cy="0.5" r="0.75"><stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${dark ? 0.35 : 0.12}"/></radialGradient>`);
  defs.push(blurDef("pb", S * 0.006));
  const tex = surfaceTexture(o.set.surface, o.seed, P, dark, defs, W, H, 0);
  // props lying around the product, clear of it and of the words
  const taken: Box[] = [{ x: at.x - S * 0.03, y: at.y - S * 0.03, w: at.w + S * 0.06, h: at.h + S * 0.06 }];
  if (layout.text) taken.push(layout.text);
  if (layout.logo) taken.push(layout.logo);
  const free = (b: Box) => b.x >= 0 && b.y >= 0 && b.x + b.w <= W && b.y + b.h <= H && !taken.some((t) => overlapsBox(t, b));
  const spots = [[0.1, 0.9], [0.9, 0.9], [0.9, 0.12], [0.1, 0.12], [0.9, 0.5], [0.1, 0.5]].map(([x, y]) => ({ x: x * W, y: y * H }));
  const props: string[] = [];
  const sh = (d: string) => `<g transform="translate(${f1((lightLeft ? 1 : -1) * S * 0.01)} ${f1(S * 0.012)})" opacity="${dark ? 0.55 : 0.3}" filter="url(#pb)">${d.replace(/fill="[^"]*"/g, 'fill="#000"').replace(/stroke="[^"]*"/g, 'stroke="#000"')}</g>${d}`;
  let k = 0;
  for (const prop of o.set.props) {
    for (; k < spots.length; k++) {
      const c = spots[k];
      const rad = S * (0.04 + r() * 0.03);
      const box = { x: c.x - rad * 1.6, y: c.y - rad * 1.6, w: rad * 3.2, h: rad * 3.2 };
      if (!free(box)) continue;
      taken.push(box);
      const col = dark ? P.accent : mix(P.accent2, "#ffffff", 0.15);
      let d = "";
      if (prop === "sphere" || prop === "cylinder") {
        defs.push(`<radialGradient id="ps${k}" cx="${lightLeft ? 0.35 : 0.65}" cy="0.35" r="0.75"><stop offset="0" stop-color="${shadeHex(col, 0.35)}"/><stop offset="1" stop-color="${shadeHex(col, -0.3)}"/></radialGradient>`);
        d = `<circle cx="${f1(c.x)}" cy="${f1(c.y)}" r="${f1(rad)}" fill="url(#ps${k})"/>` + (prop === "cylinder" ? `<circle cx="${f1(c.x)}" cy="${f1(c.y)}" r="${f1(rad * 0.7)}" fill="none" stroke="${shadeHex(col, -0.2)}" stroke-width="${f1(S * 0.003)}"/>` : "");
      } else if (prop === "cube") {
        d = `<rect x="${f1(c.x - rad)}" y="${f1(c.y - rad)}" width="${f1(rad * 2)}" height="${f1(rad * 2)}" rx="${f1(rad * 0.08)}" fill="${shadeHex(col, -0.05)}" transform="rotate(${f1(r() * 50 - 25)} ${f1(c.x)} ${f1(c.y)})"/>`;
      } else if (prop === "sprig" || prop === "leaf") {
        const leaves: string[] = [];
        const ang = r() * 360;
        for (let j = 0; j < 7; j++) {
          const t = j / 6, x = c.x + Math.cos((ang * Math.PI) / 180) * rad * (t * 2 - 1), y = c.y + Math.sin((ang * Math.PI) / 180) * rad * (t * 2 - 1);
          leaves.push(`<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${f1(rad * 0.18)}" ry="${f1(rad * 0.42)}" transform="rotate(${f1(ang + (j % 2 ? 50 : -50))} ${f1(x)} ${f1(y)})" fill="${prop === "leaf" ? mix("#4f7a4a", "#ffffff", r() * 0.2) : mix(dark ? P.accent : "#b48a64", "#ffffff", r() * 0.3)}"/>`);
        }
        d = leaves.join("");
      } else if (prop === "stones") {
        d = [0, 1, 2].map((j) => `<ellipse cx="${f1(c.x + (j - 1) * rad * 0.9)}" cy="${f1(c.y + (j % 2) * rad * 0.4)}" rx="${f1(rad * (0.5 - j * 0.08))}" ry="${f1(rad * (0.36 - j * 0.05))}" fill="${mix(dark ? "#555049" : "#b9b2a6", "#ffffff", j * 0.12)}"/>`).join("");
      } else if (prop === "sparkle") {
        d = [0, 1, 2, 3, 4].map(() => { const x = c.x + (r() - 0.5) * rad * 2.4, y = c.y + (r() - 0.5) * rad * 2.4, z = S * (0.004 + r() * 0.006); return `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(z)}" fill="${P.accent}"/>`; }).join("");
      } else if (prop === "ribbon") {
        d = `<path d="M${f1(c.x - rad * 1.4)} ${f1(c.y)} C ${f1(c.x - rad * 0.4)} ${f1(c.y - rad)} ${f1(c.x + rad * 0.4)} ${f1(c.y + rad)} ${f1(c.x + rad * 1.4)} ${f1(c.y)}" stroke="${P.accent}" stroke-width="${f1(S * 0.012)}" fill="none" stroke-linecap="round"/>`;
      }
      if (d) props.push(sh(d));
      k++;
      break;
    }
  }
  const svg = `${svgOpen(W, H)}<defs>${defs.join("")}</defs><rect width="${W}" height="${H}" fill="url(#fl)"/>${tex}<rect width="${W}" height="${H}" fill="url(#key)"/>${props.join("")}<rect width="${W}" height="${H}" fill="url(#vig)"/></svg>`;
  const base = await sharp(Buffer.from(svg)).png().toBuffer();
  const stage = await boxLightness(base, at);
  const gain = relightGain(o.facts?.lightness ?? 0.5, stage, P.key, o.facts?.saturation ?? 0.5);
  const seeThrough = o.glass ? seeThroughMap(reference0, o.glass.backdrop) : null;
  const product = await relight(reference0, { gain, base, at, lightX: params.lightX, seeThrough, W, H, saturation: o.facts?.saturation ?? 0.5, glossy: o.glossy ?? glossyOf(o.facts) });
  // the drop shadow: the product's own outline, blurred, offset away from the key light; a tight one where it touches
  const dropAt = { x: Math.round(at.x + (lightLeft ? 1 : -1) * S * 0.014), y: Math.round(at.y + S * 0.018) };
  const layers: OverlayOptions[] = [
    await silhouette(alpha, W, H, dropAt, Math.max(4, S * 0.016), "#000000", dark ? 0.6 : 0.34),
    await silhouette(alpha, W, H, { x: at.x, y: at.y + Math.round(S * 0.003) }, Math.max(2, S * 0.004), "#000000", dark ? 0.45 : 0.22),
    { input: product.data, raw: { width: at.w, height: at.h, channels: 4 }, left: at.x, top: at.y },
  ];
  const plate = await sharp(base).composite(layers).removeAlpha().png().toBuffer();
  const separation = await edgeSeparation(plate, alpha, at);
  const glow = await outlineGlow(plate, alpha, at);
  const words: RenderReport["words"] = [];
  let final: Buffer = plate;
  if (o.words && (layout.text || layout.logo)) {
    let drawn = await drawWords(plate, layout, layout.text ? o.words : { ...o.words, headline: null, price: null }, P, params, o.family, at, W, H);
    for (const a of [0.45, 0.7, 0.85]) {
      if (drawn.words.every((x) => x.role === "logo" || x.contrast === 0 || x.contrast >= 4.5)) break;
      drawn = await drawWords(plate, layout, o.words, P, params, o.family, at, W, H, a);
    }
    final = await sharp(drawn.png).composite([{ input: product.data, raw: { width: at.w, height: at.h, channels: 4 }, left: at.x, top: at.y }]).png().toBuffer();
    words.push(...drawn.words);
  }
  const flat = await sharp(final).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const finalRaw: Raw = { data: flat.data, width: flat.info.width, height: flat.info.height, channels: flat.info.channels };
  const jpeg = await sharp(flat.data, { raw: { width: W, height: H, channels: 3 } }).jpeg(ENCODE).toBuffer();
  const composed: Composed = { jpeg, width: W, height: H, product: at, reference: product, exact: sameSolid(finalRaw, product, at) === 0, overlays: { boxes: words.map((w) => w.box), minContrast: words.length ? Math.min(...words.filter((w) => w.role !== "logo").map((w) => w.contrast), 99) : null } };
  const check = await checkStill(jpeg, { cutout: o.cutout, placed: at, layer: product, glass: o.glass ?? null });
  let pl = 0, pn = 0;
  for (let i = 0; i < at.w * at.h; i += 3) { const a = reference0.data[i * 4 + 3] / 255; pl += a * luminance([reference0.data[i * 4], reference0.data[i * 4 + 1], reference0.data[i * 4 + 2]]); pn += a; }
  const flatLayout: StillLayout = { ...layout, product: at, groundY: at.y + at.h };
  const report: RenderReport = {
    ratio: o.ratio, width: W, height: H, expected: { width: W, height: H }, product: at, check, gain,
    words, lightX: params.lightX, castDx: Math.round(dropAt.x - at.x), reflection: 0, surface: o.set.surface,
    productLightness: r3(pn ? pl / pn : 0.5), stageLightness: r3(stage), safe: layout.safe, edgeSeparation: separation, outlineGlow: glow, fragments: cutoutFragments(alpha), spurs: cutoutSpurs(alpha),
  };
  return { ...composed, report, gain, stage: r3(stage), layout: flatLayout, layer: product, seeThrough };
}

/* =====================================================================================
   4. The independent product check
   ===================================================================================== */

/** "Recognisably the same product" (rules/still-design.ts SAME_PRODUCT; owner decision 2026-12-19), checked apart from
 *  the composer: the frame must show the product layer where it is opaque (nothing drawn over it); the layer's
 *  silhouette must match the owner's cut-out at the placed size (IoU) without stretching; its dominant colours may move
 *  only a little (ΔE, lightness at half weight); its edge structure (logo, label, text, pattern) must correlate, as a
 *  whole and in every detailed tile. Light, shading, highlights and a clear product's see-through area may change. */
export async function checkStill(jpeg: Buffer, o: { cutout: Buffer; placed: Box; layer: Raw; glass?: { backdrop: Rgb } | null }): Promise<ImageCheck> {
  const trimmed = await trimToAlpha(o.cutout);
  const meta = await sharp(trimmed).metadata();
  const ref = await rawRgba(await sharp(trimmed).resize(o.placed.w, o.placed.h, { fit: "fill", kernel: "lanczos3" }).png().toBuffer());
  const L = o.layer;
  const aspect = r3(Math.abs((o.placed.h / o.placed.w) / (meta.height! / meta.width!) - 1));
  const shownCheck = await checkProduct({ jpeg, product: o.placed, reference: L, exact: true });
  if (L.width !== ref.width || L.height !== ref.height) {
    const same = { iou: 0, aspect, deltaE: [], structure: 0, tile: 0, shown: shownCheck.status !== "fail" };
    return { ...shownCheck, status: "fail", note: "The product layer doesn't match the placed size.", same };
  }
  const w = ref.width, h = ref.height, n = w * h;
  // silhouette
  let inter = 0, uni = 0;
  for (let i = 0; i < n; i++) { const a = ref.data[i * 4 + 3] > 127, b = L.data[i * 4 + 3] > 127; if (a && b) inter++; if (a || b) uni++; }
  const iou = uni ? inter / uni : 0;
  // the opaque product apart from a clear product's see-through area
  const see = o.glass ? seeThroughMap(ref, o.glass.backdrop) : null;
  const solid = new Uint8Array(n);
  let solidN = 0;
  for (let i = 0; i < n; i++) if (ref.data[i * 4 + 3] >= 250 && L.data[i * 4 + 3] >= 250 && (!see || see[i] < 64)) { solid[i] = 1; solidN++; }
  // the product's inside, away from the outline (where the scene's light may wrap it)
  const inner = await erode(solid, w, h, Math.max(2, Math.round(Math.min(w, h) * 0.02)));
  let innerN = 0;
  for (let i = 0; i < n; i++) innerN += inner[i];
  const body = innerN >= 200 ? inner : solid;
  // a halo: the outline band brighter (against the band just inside it) than in the owner's photo, a glow that reads
  // as a cut-out edge
  const inner2 = await erode(inner, w, h, Math.max(2, Math.round(Math.min(w, h) * 0.02)));
  const lumAt = (r: Raw, i: number) => (0.2126 * r.data[i * 4] + 0.7152 * r.data[i * 4 + 1] + 0.0722 * r.data[i * 4 + 2]) / 255;
  let ra = 0, rb = 0, rn = 0, ia = 0, ib = 0, inn = 0;
  for (let i = 0; i < n; i++) {
    if (solid[i] && !inner[i]) { ra += lumAt(ref, i); rb += lumAt(L, i); rn++; }
    else if (inner[i] && !inner2[i]) { ia += lumAt(ref, i); ib += lumAt(L, i); inn++; }
  }
  // (clear glass: its outline is the glass's own thin wall, its inside mostly see-through: the label line below judges it)
  const halo = !see && rn > 50 && inn > 50 ? r3(Math.max(0, (rb / rn - ib / inn) - (ra / rn - ia / inn))) : 0;
  // clear glass: a bright line around what stays (a label, a cap) where the see-through area meets it: the band just
  // outside the see-through area lighter than both the glass beside it and the part further in, beyond the photo's own
  let labelHalo = 0;
  if (see) {
    const bin = Buffer.alloc(n);
    for (let i = 0; i < n; i++) bin[i] = see[i] >= 128 && ref.data[i * 4 + 3] >= 250 ? 255 : 0;
    const r1 = Math.max(1.5, Math.min(w, h) * 0.008);
    const near = await sharp(bin, { raw: { width: w, height: h, channels: 1 } }).blur(r1).extractChannel(0).raw().toBuffer();
    const mid = await sharp(bin, { raw: { width: w, height: h, channels: 1 } }).blur(r1 * 4).extractChannel(0).raw().toBuffer();
    const acc = { R: [0, 0, 0], I: [0, 0, 0], O: [0, 0, 0] } as Record<"R" | "I" | "O", number[]>;
    for (let i = 0; i < n; i++) {
      if (ref.data[i * 4 + 3] < 250) continue;
      const g = bin[i] ? (near[i] < 235 ? "O" : null) : near[i] > 25 ? "R" : mid[i] > 10 ? "I" : null;
      if (!g) continue;
      acc[g][0] += lumAt(ref, i); acc[g][1] += lumAt(L, i); acc[g][2]++;
    }
    if (acc.R[2] > 30 && acc.I[2] > 30 && acc.O[2] > 30) {
      const m = (g: "R" | "I" | "O", k: 0 | 1) => acc[g][k] / acc[g][2];
      const lineB = m("R", 1) - Math.max(m("I", 1), m("O", 1)), lineA = m("R", 0) - Math.max(m("I", 0), m("O", 0));
      labelHalo = r3(Math.max(0, lineB - Math.max(0, lineA)));
    }
  }
  // dominant colours (k-means in Lab on the original) and how far each moved
  const step = Math.max(1, Math.floor((innerN >= 200 ? innerN : solidN) / 20000));
  const idx: number[] = [];
  for (let i = 0, c = 0; i < n; i++) if (body[i] && c++ % step === 0) idx.push(i);
  const labA = idx.map((i) => toLab(ref.data[i * 4], ref.data[i * 4 + 1], ref.data[i * 4 + 2]));
  const labB = idx.map((i) => toLab(L.data[i * 4], L.data[i * 4 + 1], L.data[i * 4 + 2]));
  const K = Math.min(4, labA.length);
  const sorted = labA.map((x, k) => [x[0], k] as const).sort((p, q) => p[0] - q[0]);
  let cent = Array.from({ length: K }, (_, k) => labA[sorted[Math.floor(((k + 0.5) / K) * sorted.length)][1]].slice() as number[]);
  const assign = new Int32Array(labA.length);
  for (let it = 0; it < 8; it++) {
    for (let j = 0; j < labA.length; j++) { let best = 0, bd = Infinity; for (let k = 0; k < K; k++) { const d = (labA[j][0] - cent[k][0]) ** 2 + (labA[j][1] - cent[k][1]) ** 2 + (labA[j][2] - cent[k][2]) ** 2; if (d < bd) { bd = d; best = k; } } assign[j] = best; }
    cent = cent.map((c, k) => { let s0 = 0, s1 = 0, s2 = 0, m = 0; for (let j = 0; j < labA.length; j++) if (assign[j] === k) { s0 += labA[j][0]; s1 += labA[j][1]; s2 += labA[j][2]; m++; } return m ? [s0 / m, s1 / m, s2 / m] : c; });
  }
  const deltaE: number[] = [];
  const deltaAB: number[] = [];
  for (let k = 0; k < K; k++) {
    let m = 0; const a = [0, 0, 0], b = [0, 0, 0];
    for (let j = 0; j < labA.length; j++) if (assign[j] === k) { m++; for (let c = 0; c < 3; c++) { a[c] += labA[j][c]; b[c] += labB[j][c]; } }
    if (m < labA.length * SAME_PRODUCT.dominantShare) continue;
    deltaE.push(Math.round(Math.sqrt(((a[0] - b[0]) / m / 2) ** 2 + ((a[1] - b[1]) / m) ** 2 + ((a[2] - b[2]) / m) ** 2) * 10) / 10);
    deltaAB.push(Math.round(Math.sqrt(((a[1] - b[1]) / m) ** 2 + ((a[2] - b[2]) / m) ** 2) * 10) / 10);
  }
  // edge structure inside the product
  const gA = sobel(ref, w, h), gB = sobel(L, w, h);
  // normalised cross-correlation of the two gradient maps over the inner body within a rectangle (one pass: sums)
  const ncc = (x0 = 0, x1 = w, y0 = 0, y1 = h) => {
    let m = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let y = y0; y < y1; y++) for (let x = x0, i = y * w + x0; x < x1; x++, i++) {
      if (inner[i] !== 1) continue;
      const p = gA[i], q = gB[i];
      m++; sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q;
    }
    if (m < 50) return { r: 1, m, energy: 0 };
    const va = Math.max(0, saa - (sa * sa) / m), vb = Math.max(0, sbb - (sb * sb) / m), cov = sab - (sa * sb) / m;
    return { r: va > 1e-9 && vb > 1e-9 ? cov / Math.sqrt(va * vb) : va <= 1e-9 && vb <= 1e-9 ? 1 : 0, m, energy: Math.sqrt(va / m) };
  };
  // a plain body with no detail of its own (energy below the tiles' bar) has no structure to lose: light and gloss may
  // shade it freely
  const whole0 = ncc();
  const whole = whole0.energy < 6 ? { ...whole0, r: 1 } : whole0;
  let tile = 1;
  const T = 6;
  for (let ty = 0; ty < T; ty++) for (let tx = 0; tx < T; tx++) {
    const x0 = Math.floor((tx * w) / T), x1 = Math.floor(((tx + 1) * w) / T), y0 = Math.floor((ty * h) / T), y1 = Math.floor(((ty + 1) * h) / T);
    const r = ncc(x0, x1, y0, y1);
    // only tiles with real detail (a label, a logo, a pattern) decide; flat glass or a plain body says nothing
    if (r.m >= 150 && r.energy >= 6) tile = Math.min(tile, r.r);
  }
  const same = { iou: r3(iou), aspect, deltaE, deltaAB, halo, labelHalo, structure: r3(whole.r), tile: r3(tile), shown: shownCheck.status !== "fail" };
  const v = sameProductVerdict(same);
  return { status: v.ok ? "pass" : "fail", mean: shownCheck.mean, p99: shownCheck.p99, pixels: solidN, note: v.ok ? "Recognisably the same product." : v.failed.join("; "), same };
}

/* ---------- relight (same-product rule: light may change, the product may not) ---------- */

/** The exposure and white balance toward the stage: about a third of the way in exposure, a quarter toward the key
 *  light's colour (less for a colourless product), inside SAME_PRODUCT.relight. */
export function relightGain(productL: number, stageL: number, key: string, productSat = 0.5): Gain {
  const [lo, hi] = SAME_PRODUCT.relight.exposure;
  const e = clamp(1 + 0.3 * (stageL - productL), lo, hi);
  const k = hexToRgb(key);
  const km = (k[0] + k[1] + k[2]) / 3 || 1;
  // the colour stays the photo's: a minimal white-balance move, none at all for a white, grey or black product (it
  // would read as cream or blue)
  const wb = productSat < 0.15 ? 0 : SAME_PRODUCT.relight.wb;
  const g = k.map((c) => clamp(1 + 0.25 * (c / km - 1), 1 - wb, 1 + wb));
  const gm = (g[0] + g[1] + g[2]) / 3;
  return g.map((x) => Math.round(e * (x / gm) * 1000) / 1000) as Gain;
}

/** A clear product's see-through area: pixels close to the photo's backdrop colour, away from the outline (the edges,
 *  the cap, the label and the highlights differ from the backdrop and stay). 0–255 per pixel. */
export function seeThroughMap(ref: Raw, backdrop: Rgb): Uint8Array {
  const w = ref.width, h = ref.height;
  const out = new Uint8Array(w * h);
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.025));
  // distance to the nearest transparent pixel along rows and columns (cheap, enough to keep the outline)
  const edge = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (ref.data[i * 4 + 3] < 250) { edge[i] = 1; continue; }
    for (let d = 1; d <= band && !edge[i]; d++) {
      if (x - d < 0 || x + d >= w || y - d < 0 || y + d >= h) { edge[i] = 1; break; }
      if (ref.data[(i - d) * 4 + 3] < 250 || ref.data[(i + d) * 4 + 3] < 250 || ref.data[(i - d * w) * 4 + 3] < 250 || ref.data[(i + d * w) * 4 + 3] < 250) edge[i] = 1;
    }
  }
  for (let i = 0; i < w * h; i++) {
    if (edge[i]) continue;
    const d = Math.hypot(ref.data[i * 4] - backdrop[0], ref.data[i * 4 + 1] - backdrop[1], ref.data[i * 4 + 2] - backdrop[2]);
    // close to the backdrop only (a pale label or a cream cap differs from it and stays); the relight widens it by a
    // pixel or so into the anti-aliased rim around a label, so no bright line of the old backdrop stays there
    if (d < 34) out[i] = Math.round(255 * Math.min(1, (34 - d) / 18));
  }
  return out;
}

/** The cut-out's soft outline pixels carry the photo's old backdrop (a light fringe that reads as a halo on a dark
 *  set): their colour becomes the nearest solid colour of the product (alpha kept). */
async function defringe(ref: Raw, rim = true): Promise<Raw> {
  const w = ref.width, h = ref.height, n = w * h;
  // the solid outline band (a cut-out whose mask kept a line of the light backdrop): there, a pixel much lighter than
  // the product just inside it is backdrop, not product (clear glass keeps its own bright rim: not done there)
  const solidM = new Uint8Array(n);
  for (let i = 0; i < n; i++) solidM[i] = ref.data[i * 4 + 3] >= 250 ? 1 : 0;
  const k = Math.max(2, Math.round(Math.min(w, h) * 0.006));
  const core = rim ? await erode(solidM, w, h, k) : solidM;
  // the core's colour premultiplied, blurred as 3 plain channels, and its weight blurred alone (no alpha channel: the
  // blur must not unpremultiply), so colour / weight = the nearest solid colour
  const pre = Buffer.alloc(n * 3), wt = Buffer.alloc(n);
  for (let i = 0; i < n; i++) {
    const solid = core[i] ? 1 : 0;
    for (let c = 0; c < 3; c++) pre[i * 3 + c] = solid ? ref.data[i * 4 + c] : 0;
    wt[i] = solid * 255;
  }
  const r = Math.max(2, k + Math.min(w, h) * 0.008);
  const blc = await sharp(pre, { raw: { width: w, height: h, channels: 3 } }).blur(r).raw().toBuffer();
  const blw = await sharp(wt, { raw: { width: w, height: h, channels: 1 } }).blur(r).extractChannel(0).raw().toBuffer();
  const out = Buffer.from(ref.data);
  const lum = (r: number, g: number, b: number) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  for (let i = 0; i < n; i++) {
    const a = ref.data[i * 4 + 3];
    if (a === 0 || core[i]) continue;
    const m = blw[i];
    if (m < 1) continue;
    const inner = [0, 1, 2].map((c) => clamp(Math.round((blc[i * 3 + c] * 255) / m), 0, 255));
    // soft outline pixels always; solid band pixels only when clearly lighter than the product inside them
    if (a >= 250 && lum(ref.data[i * 4], ref.data[i * 4 + 1], ref.data[i * 4 + 2]) - lum(inner[0], inner[1], inner[2]) < 0.15) continue;
    for (let c = 0; c < 3; c++) out[i * 4 + c] = inner[c];
  }
  return { ...ref, data: out };
}

/** (A7.5 browser test) A dark, flat part of the product (a black glaze) carries the photo's compression blocks a few
 *  levels deep; lifting its lightness makes them read as grey squares. There (dark, and the pixel within a few levels
 *  of its neighbourhood) the pixel takes its smoothed value; real detail (an edge, a print, a highlight) differs from
 *  its neighbourhood by more and is kept as it is. Colour and alpha otherwise unchanged. */
async function deblockDark(ref: Raw): Promise<Raw> {
  const w = ref.width, h = ref.height, n = w * h;
  const rgb = Buffer.alloc(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = ref.data[i * 4 + c];
  const sigma = Math.max(1.2, Math.min(w, h) * 0.006);
  const sm = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } }).blur(sigma).raw().toBuffer();
  const out = Buffer.from(ref.data);
  for (let i = 0; i < n; i++) {
    if (ref.data[i * 4 + 3] < 250) continue;
    const l = 0.2126 * sm[i * 3] + 0.7152 * sm[i * 3 + 1] + 0.0722 * sm[i * 3 + 2];
    if (l > 64) continue;
    const d = Math.max(Math.abs(rgb[i * 3] - sm[i * 3]), Math.abs(rgb[i * 3 + 1] - sm[i * 3 + 1]), Math.abs(rgb[i * 3 + 2] - sm[i * 3 + 2]));
    if (d > 10) continue;
    // full smoothing for the darkest, flattest pixels, fading out toward the limits
    const t = Math.min(1, (64 - l) / 24) * Math.min(1, (10 - d) / 4);
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(rgb[i * 3 + c] * (1 - t) + sm[i * 3 + c] * t);
  }
  return { ...ref, data: out };
}

/** A glossy product (glass, metal, glaze, a polished case): its measured shine (near-white highlight pixels). */
export const glossyOf = (f: ProductLookFacts | null | undefined) => !!f && f.shine >= 0.03;

/** The product in the stage's light, its colour kept (owner, 2026-12-19: "maintain the colour"): the bounded exposure,
 *  the key light across it (brighter on the key side, darker on the shadow side, the base a little darker), on a
 *  glossy product a stronger specular lift and a sheen band on the key side; all of these are one factor on all three
 *  channels (lightness only: hue and chroma stay). A minimal white balance and a gentle light wrap at the outline
 *  (none on a colourless product); a clear product's see-through area shows the scene behind it (blurred, tinted by
 *  the glass, keeping the photo's own highlights). */
async function relight(ref0: Raw, o: { gain: Gain; base: Buffer; at: Box; lightX: number; seeThrough: Uint8Array | null; W: number; H: number; saturation?: number; glossy?: boolean }): Promise<Raw> {
  const { at } = o;
  const ref = await deblockDark(await defringe(ref0, !o.seeThrough));
  const w = ref.width, h = ref.height;
  const ex = { left: clamp(at.x, 0, o.W - 1), top: clamp(at.y, 0, o.H - 1) };
  const ew = Math.min(o.W - ex.left, w), eh = Math.min(o.H - ex.top, h);
  // the scene behind glass, softened (its stripes still read through, as in real glass) and, toward the thick base,
  // much softer (heavy glass smears it: no wavy step edges there)
  const sigma = Math.max(2, Math.min(w, h) * 0.03);
  const behind = ew > 0 && eh > 0
    ? (await sharp(o.base).removeAlpha().extract({ left: ex.left, top: ex.top, width: ew, height: eh }).resize(w, h, { fit: "fill" }).blur(sigma).raw().toBuffer())
    : null;
  const behindThick = behind && o.seeThrough ? await sharp(behind, { raw: { width: w, height: h, channels: 3 } }).blur(Math.max(4, Math.min(w, h) * 0.08)).raw().toBuffer() : null;
  // the alpha's inner falloff: 0 at the outline → 1 inside (light wrap weight)
  const alpha = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) alpha[i] = ref.data[i * 4 + 3];
  const soft = await sharp(alpha, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(1.2, Math.min(w, h) * 0.012)).extractChannel(0).raw().toBuffer();
  const out = Buffer.from(ref.data);
  const D = SAME_PRODUCT.relight.directional;
  // the product's own mean lightness and its width per row (a curved body's sheen follows its outline)
  let ml = 0, mn = 0;
  const rowL = new Int32Array(h).fill(-1), rowR = new Int32Array(h).fill(-1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = (y * w + x) * 4;
    if (ref.data[k + 3] < 128) continue;
    if (rowL[y] < 0) rowL[y] = x;
    rowR[y] = x;
    ml += (0.2126 * ref.data[k] + 0.7152 * ref.data[k + 1] + 0.0722 * ref.data[k + 2]) / 255; mn++;
  }
  const meanL = mn ? ml / mn : 0.5;
  // (A7.5 browser test) the body's own span per row: the longest solid run (a handle beside it is not the body), the
  // edges median-smoothed over nearby rows, so the sheen never jumps where a handle or a spout starts (a step there read
  // as a grey block)
  {
    const bodyL = new Int32Array(h).fill(-1), bodyR = new Int32Array(h).fill(-1);
    for (let y = 0; y < h; y++) {
      let best = 0, run = 0, start = 0;
      for (let x = 0; x <= w; x++) {
        const on = x < w && ref.data[(y * w + x) * 4 + 3] >= 128;
        if (on) { if (!run) start = x; run++; }
        else if (run) { if (run > best) { best = run; bodyL[y] = start; bodyR[y] = x - 1; } run = 0; }
      }
    }
    const win = Math.max(3, Math.round(h * 0.12));
    const med = (a: Int32Array, y: number) => {
      const v: number[] = [];
      for (let j = Math.max(0, y - win); j <= Math.min(h - 1, y + win); j++) if (a[j] >= 0) v.push(a[j]);
      v.sort((p, q) => p - q);
      return v.length ? v[v.length >> 1] : -1;
    };
    for (let y = 0; y < h; y++) if (rowL[y] >= 0) { rowL[y] = med(bodyL, y); rowR[y] = med(bodyR, y); }
  }
  let topRow = 0;
  while (topRow < h - 1 && rowL[topRow] < 0) topRow++;
  const colourless = (o.saturation ?? 0.5) < 0.15;
  // the light wrap: gentle, none on a colourless product, and none on a dark one (it would read as a glowing halo)
  const wrap = colourless ? 0 : SAME_PRODUCT.relight.wrap * clamp((meanL - 0.25) / 0.35, 0, 1);
  const spec = o.glossy ? SAME_PRODUCT.relight.specular : 0, sheen = o.glossy ? SAME_PRODUCT.relight.sheen : 0;
  // the see-through map, smoothed (a hard, patchy threshold would show as blotches in the glass)
  const seeSoft = o.seeThrough ? await sharp(Buffer.from(o.seeThrough), { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(1, Math.min(w, h) * 0.006)).extractChannel(0).raw().toBuffer() : null;
  const leftLit = o.lightX < 0.5;
  // the glass tint: the mean colour of its solid, non-see-through body (its liquid and its edges), mostly neutral
  let tr = 0, tg = 0, tb = 0, tn = 0;
  if (o.seeThrough) for (let i = 0; i < w * h; i++) if (ref.data[i * 4 + 3] >= 250 && o.seeThrough[i] < 32) { tr += ref.data[i * 4]; tg += ref.data[i * 4 + 1]; tb += ref.data[i * 4 + 2]; tn++; }
  const tm = tn ? (tr + tg + tb) / (3 * tn) : 1;
  const tint = tn ? [tr / tn / tm, tg / tn / tm, tb / tn / tm].map((x) => 0.88 + 0.12 * clamp(x, 0.6, 1.4)) : [1, 1, 1];
  const shift = Math.round(w * 0.015) * (leftLit ? 1 : -1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, k = i * 4;
    if (!ref.data[k + 3]) continue;
    const s = leftLit ? 0.5 - x / w : x / w - 0.5;
    // the key light across the product: the lit side up to +D/2, the far side down to −D/2; a little more light at the
    // top, the base a little darker where it meets the ground
    const m = 1 + D * s * 2 * 0.5 + 0.06 * (0.5 - y / h) - (y > h * 0.85 ? 0.08 * ((y - h * 0.85) / (h * 0.15)) : 0);
    const wrapW = behind && wrap ? wrap * Math.max(0, 1 - soft[i] / 255) * 2 : 0;
    // the glass's thick base refracts more and shows less of the scene (no busy texture at the bottom)
    const see = seeSoft ? Math.max(o.seeThrough![i], seeSoft[i]) / 255 : 0;
    const thick = y > h * 0.7 ? Math.min(1, (y - h * 0.7) / (h * 0.22)) : 0;
    // exposure on the luminance with a highlight shoulder (a cream stays cream, never clips to white), the same factor
    // on all three channels (hue kept), capped so no channel clips; white balance on top (bounded)
    const r0 = ref.data[k], g0 = ref.data[k + 1], b0 = ref.data[k + 2];
    const lum = (0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0) / 255;
    const ge = ((o.gain[0] + o.gain[1] + o.gain[2]) / 3) * m;
    let lum2 = ge >= 1 ? (lum * ge) / (1 + (ge - 1) * lum) : lum * ge;
    let glossAdd = 0;
    if (spec || sheen) {
      // glossy: the photo's own highlights (brighter than the product's mean) lifted on the key side; a sheen band down
      // the curved body on the key side (placed within each row's own width, so it follows the outline) and along the
      // rim at the top; on a dark product the lift is a lightness added (it would not show as a factor)
      const key = clamp(0.5 + s * 1.6, 0, 1);
      const hl = clamp((lum - meanL - 0.04) / 0.3, 0, 1);
      const rw = rowR[y] - rowL[y];
      const xs = rw > 4 ? (leftLit ? (x - rowL[y]) / rw : (rowR[y] - x) / rw) : 0.5;
      // softer near the top and the base: smooth ramps (a hard step reads as a seam across the product)
      const ramp = (v: number, a: number, b: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
      const band = Math.exp(-(((xs - 0.22) / 0.07) ** 2)) * (0.6 + 0.4 * ramp(y, topRow + h * 0.06, topRow + h * 0.14)) * (1 - 0.6 * ramp(y, h * 0.86, h * 0.94));
      // a broad, softer fill across the key half (the curved body turning toward the light)
      const broad = Math.exp(-(((xs - 0.3) / 0.22) ** 2));
      // (clear glass already shows its own rim in the photo: no added rim line)
      const rim = o.seeThrough ? 0 : Math.exp(-(((y - topRow - h * 0.02) / (h * 0.018)) ** 2)) * clamp(0.3 + key, 0, 1);
      // only near-neutral pixels take the lift (a highlight is the light's colour; lifting a coloured pixel by a factor
      // would make it more saturated, another colour)
      const mx = Math.max(r0, g0, b0), mnc = Math.min(r0, g0, b0);
      // (measured as the absolute spread of the channels: a near-black pixel's noise isn't a colour)
      const neutral = clamp(1.25 - (mx - mnc) / 48, 0, 1);
      const lift = (spec * hl * key + sheen * band * key) * neutral;
      // the sheen follows the photo's own shading (a facet darker than its neighbour stays darker)
      const shade = clamp(0.45 + lum / (meanL * 2 + 0.01), 0.45, 1.8);
      const add = shade * (meanL < 0.35
        ? sheen * (3.2 * band + 0.7 * broad) * key + spec * rim * 0.7
        : 0.12 * (sheen * band * key * 1.6 + spec * rim * 0.6));
      lum2 *= 1 + lift;
      // the added light is neutral grey (the light's own colour), only where the pixel itself is near-neutral
      glossAdd = clamp(add * neutral * 255, 0, 110);
    }
    let f = Math.min(lum > 0.002 ? lum2 / lum : ge, 3);
    // what a capped factor can't reach on a near-black colourless pixel: neutral grey added (no hue to change)
    const grey = colourless && lum2 > lum * f ? clamp((lum2 - lum * f) * 255, 0, 120) : 0;
    if (!Number.isFinite(f)) f = 1;
    const gm = (o.gain[0] + o.gain[1] + o.gain[2]) / 3;
    // the lightness move in Lab: L changes, a and b (hue and chroma, the colour itself) stay the photo's
    const lab = toLab(r0, g0, b0);
    const Y = ((lab[0] + 16) / 116) ** 3;
    const lit = fromLab(116 * Math.cbrt(Math.min(1, Y * f ** 2.2)) - 16, lab[1], lab[2]);
    for (let c = 0; c < 3; c++) {
      let v = lit[c] * (o.gain[c] / gm);
      if (behind) {
        const j = (y * w + clamp(x + shift, 0, w - 1)) * 3 + c;
        const bv = behindThick && thick > 0 ? behind[j] * (1 - thick) + behindThick[j] * thick : behind[j];
        if (see > 0) {
          // the scene through the glass, tinted and a little darker, keeping the photo's own deviation (a highlight,
          // a reflection) from its flat backdrop
          const through = bv * tint[c] * 0.9 + Math.max(0, ref.data[k + c] - 235) * 0.8;
          v = v * (1 - see * 0.85) + through * see * 0.85;
        }
        if (wrapW > 0) v = v * (1 - Math.min(0.25, wrapW)) + behind[i * 3 + c] * Math.min(0.25, wrapW);
      }
      out[k + c] = clamp(Math.round(v + grey + glossAdd), 0, 255);
    }
  }
  return { ...ref, data: out };
}

const toLin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** sRGB (0–255) → CIE Lab (D65). */
export function toLab(r: number, g: number, b: number): [number, number, number] {
  const R = toLin(r), G = toLin(g), B = toLin(b);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, Y = 0.2126 * R + 0.7152 * G + 0.0722 * B, Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
/** CIE Lab (D65) → sRGB (0–255, clipped per channel). */
function fromLab(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const inv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const X = inv(fx) * 0.95047, Y = inv(fy), Z = inv(fz) * 1.08883;
  const lin = [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.204 * Y + 1.057 * Z];
  return lin.map((c) => { const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(0, c) ** (1 / 2.4) - 0.055; return clamp(v * 255, 0, 255); }) as [number, number, number];
}
/** Sobel gradient magnitude of the luminance (RGBA raw). */
function sobel(r: Raw, w: number, h: number): Float32Array {
  const l = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) l[i] = 0.2126 * r.data[i * 4] + 0.7152 * r.data[i * 4 + 1] + 0.0722 * r.data[i * 4 + 2];
  const g = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = l[i - w + 1] + 2 * l[i + 1] + l[i + w + 1] - l[i - w - 1] - 2 * l[i - 1] - l[i + w - 1];
    const gy = l[i + w - 1] + 2 * l[i + w] + l[i + w + 1] - l[i - w - 1] - 2 * l[i - w] - l[i - w + 1];
    g[i] = Math.hypot(gx, gy);
  }
  return g;
}
async function erode(m: Uint8Array, w: number, h: number, r: number): Promise<Uint8Array> {
  const b = await sharp(Buffer.from(m.map((x) => x * 255)), { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(0.6, r / 2)).extractChannel(0).raw().toBuffer();
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = m[i] && b[i] >= 250 ? 1 : 0;
  return out;
}

/** An image's size. */
export async function imageSize(buf: Buffer): Promise<{ width: number; height: number }> {
  const m = await sharp(buf).metadata();
  return { width: m.width ?? 1, height: m.height ?? 1 };
}

/** A library scene measured where a product would stand: the lower middle, above its tagged surface band. */
export async function sceneSpotStats(png: Buffer, surface: [number, number] | null | undefined): Promise<SceneStats> {
  const { width: W, height: H } = await imageSize(png);
  const band = surface ?? [0.55, 0.95];
  const top = Math.max(0, band[0] - 0.35);
  return sceneStats(png, { x: Math.round(W * 0.3), y: Math.round(top * H), w: Math.round(W * 0.4), h: Math.round(Math.min(1 - top, band[0] - top + 0.08) * H) });
}

/** (A8.5 fix 1) The words over a full photo sit on a soft gradient (never a box): dark from the plate's top down to
 *  the product's room, and from its room down to the bottom; it never reaches the product's box. */
export async function fadeForWords(jpeg: Buffer, W: number, H: number, product: Box, room: Box): Promise<Buffer> {
  const topEnd = Math.max(0, Math.min(room.y, product.y) - 1);
  const botStart = Math.min(H, Math.max(room.y + room.h, product.y + product.h) + 1);
  const layers: OverlayOptions[] = [];
  if (topEnd > 4) layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${topEnd}"><defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.62"/><stop offset="0.62" stop-color="#000" stop-opacity="0.46"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect width="${W}" height="${topEnd}" fill="url(#g)"/></svg>`), left: 0, top: 0 });
  if (H - botStart > 4) layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H - botStart}"><defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.4" stop-color="#000" stop-opacity="0.42"/><stop offset="1" stop-color="#000" stop-opacity="0.6"/></linearGradient></defs><rect width="${W}" height="${H - botStart}" fill="url(#g)"/></svg>`), left: 0, top: botStart });
  if (!layers.length) return jpeg;
  return sharp(jpeg).composite(layers).jpeg(ENCODE).toBuffer();
}
