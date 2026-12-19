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
import { MIN_TYPE, overlapsBox } from "@contentbee/shared/rules/still-design";
import { checkProduct, fitScene, footprint, type Composed, type Raw } from "./compose";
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
};

/** Everything code can measure on the photo and its cut-out (same size). `edgeHit`: the cut-out touches the photo's
 *  edge (A7's edge check). `mask`: the mask verdict when known. */
export async function measureProduct(photo: Buffer, cutout: Buffer, o: { edgeHit?: boolean; mask?: "good" | "poor" | null } = {}): Promise<ProductMeasure> {
  const facts = await productFacts(cutout);
  const quality = await photoQuality(photo, cutout, facts.view);
  const meta = await sharp(photo).metadata();
  const { data, info } = await sharp(cutout).ensureAlpha().resize({ width: 600, height: 600, fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, c = info.channels;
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
  const box = x1 >= x0 ? { x: r3(x0 / w), y: r3(y0 / h), w: r3((x1 - x0 + 1) / w), h: r3((y1 - y0 + 1) / h) } : { x: 0, y: 0, w: 0, h: 0 };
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
  };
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
  return { coverage: r3(area / (w * h)), roughness: r3(b0 / b1), islands, watermark: r3(watermark), edgeHit: !!o.edgeHit };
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
  const clear = (b: Box) => avoid.every((a) => !overlapsBox(a, b)) && b.x > -b.w * 0.6 && b.x + b.w < W + b.w * 0.6;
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
  const svg = `${svgOpen(W, H)}<defs>${defs.join("")}</defs>${back.join("")}${floorEls.join("")}${set.wall === "leaves" || set.wall === "window" || set.wall === "blinds" ? gobo : ""}${propsBack.join("")}${standEls.join("")}${propsFront.join("")}<rect width="${W}" height="${H}" fill="url(#vig)"/></svg>`;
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
}): Promise<StillComposed> {
  const { width: W, height: H, layout, params } = o;
  const S = Math.min(W, H);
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
  const gain: Gain = o.gain === "none" ? [1, 1, 1] : exposureGain(o.facts ?? { lightness: 0.5 }, { lightness: stage, key: o.palette.key });
  const product = applyGain(reference0, gain);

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
  if (dark && !o.background) {
    const rim = LOOKS[o.family].variants[0].light.rim * params.light * Math.max(0.3, Math.min(1, 1 - (productL - stage) * 1.4));
    if (rim > 0.05) layers.push(await silhouette(alpha, W, H, at, Math.max(6, at.h * 0.025), o.palette.accent, Math.min(0.8, rim * 0.5)));
  }
  layers.push({ input: product.data, raw: { width: at.w, height: at.h, channels: 4 }, left: at.x, top: at.y });
  const plate = await sharp(base).composite(layers).removeAlpha().png().toBuffer();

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
          if (k >= 4 || p2.headline * 0.88 < MIN_TYPE.headline) throw e;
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
  const check = await checkProduct(composed);
  const report: RenderReport = {
    ratio: o.ratio, width: W, height: H, expected: { width: W, height: H }, product: at, check, gain,
    words, lightX, castDx: Math.round(cast.dx), reflection, surface,
    productLightness: r3(productL), stageLightness: r3(stage), safe: layout.safe,
  };
  return { ...composed, report, gain, stage: r3(stage) };
}

/** The words in the look's type. The block's ink is chosen on the frame's own pixels behind it (4.5:1); when no ink
 *  reaches it, a feathered scrim (no box, no rounded corners) with the least opacity that does. */
async function drawWords(plate: Buffer, layout: StillLayout, w: StillWords, P: Palette, params: StillParams, family: LookFamily, product: Box, W: number, H: number, minScrim = 0): Promise<{ png: Buffer; words: RenderReport["words"] }> {
  const S0 = Math.min(W, H);
  // a story-like frame is seen bigger on the phone: its words a little larger; a wide one a little too
  const S = S0 * (layout.format === "tall" ? 1.4 : layout.format === "wide" ? 1.08 : 1);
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
    const minCap = 0.026 * S;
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
      // a feathered scrim the size of the block, no box edges
      const pad = Math.round(S * 0.05);
      const sw = blockBox.w + pad * 2, sh = blockBox.h + pad * 2;
      const svg = `${svgOpen(sw, sh)}<defs>${blurDef("f", pad * 0.45)}</defs><rect x="${pad * 0.6}" y="${pad * 0.6}" width="${sw - pad * 1.2}" height="${sh - pad * 1.2}" fill="${scrim.colour}" fill-opacity="${Math.min(0.92, scrim.alpha * 1.1)}" filter="url(#f)"/></svg>`;
      layers.push({ input: Buffer.from(svg), left: Math.max(0, blockBox.x - pad), top: Math.max(0, blockBox.y - pad) });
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

/** The framed fallback in the look: the owner's whole photo as a print with a white border, standing on the look's set
 *  (its shadows follow the set's light), with the words. The photo's pixels are untouched. */
/** The owner's whole photo as a print: a thin white border, fully opaque (the framed fallback's "product"). */
export async function framedPrint(photo: Buffer): Promise<Buffer> {
  const meta = await sharp(photo).metadata();
  const border = Math.round(Math.max(meta.width!, meta.height!) * 0.035);
  return sharp(photo).extend({ top: border, bottom: border, left: border, right: border, background: "#fbfaf7" }).removeAlpha().ensureAlpha().png().toBuffer();
}

export async function composeStillFramed(o: Omit<Parameters<typeof composeStill>[0], "cutout"> & { photo: Buffer }): Promise<StillComposed> {
  const print = await framedPrint(o.photo);
  // a photo gets no gain at all: its pixels stay exactly the owner's
  return composeStill({ ...o, cutout: print, facts: null, gain: "none" });
}

/* =====================================================================================
   4. The independent product check
   ===================================================================================== */

/** The product's pixels in a finished still against the owner's cut-out, re-derived here (trimmed, resized to the
 *  placed box, the uniform gain applied): a swapped, warped or recoloured product fails; the allowed gain passes. */
export async function checkStill(jpeg: Buffer, o: { cutout: Buffer; placed: Box; gain: Gain | null }): Promise<ImageCheck> {
  const trimmed = await trimToAlpha(o.cutout);
  const ref = await rawRgba(await sharp(trimmed).resize(o.placed.w, o.placed.h, { fit: "fill", kernel: "lanczos3" }).png().toBuffer());
  const expected = applyGain(ref, o.gain);
  return checkProduct({ jpeg, product: o.placed, reference: expected, exact: true });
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
