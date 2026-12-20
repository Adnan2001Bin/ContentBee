/* The video looks' pixels (A8.5, specs/ai/architecture.md §22.4), with sharp and SVG (librsvg): no image service, no AI.
   Code draws each look's set (a wall, a floor or a pedestal, light, haze), then places the owner's product on it with a
   contact shadow, a reflection of the product's OWN pixels on the floor, a rim glow behind it, and one small uniform
   exposure / white-balance gain on its pixels (rules/looks.ts EXPOSURE_MATCH). Nothing is drawn over the product.

   Out: the flat plate (the FFmpeg fallback, the cover and the check), and its layers for the Remotion template's
   parallax: the wall (far), an optional haze (middle, drifts), the front (floor, pedestal, shadows, reflection, rim and
   the product: PNG with alpha). Also: what the product's pixels say (its colours, lightness, shine, shape, the angle the
   photo was taken from) for the look's pick. */
import sharp, { type OverlayOptions } from "sharp";
import { gained, hexToRgb, LOOKS, type BackStats, type CardDesign, type Gain, type LookFamily, type LookVariant, type Palette, type PhotoView, type ProductLookFacts, type Rgb, rgbToHex, rgbToHsl } from "@contentbee/shared/rules/looks";
import { fitInBox, type Box } from "@contentbee/shared/rules/images";
import { cleanAlpha, footprint, type Composed, type Raw } from "./compose";
import { photoIssues, type PhotoQuality } from "@contentbee/shared/rules/look-params";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const f1 = (n: number) => (Math.round(n * 10) / 10).toString();
const ENCODE = { quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true } as const;

/** A tiny seeded random (mulberry32), so a look draws the same way for the same seed. */
export function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* =====================================================================================
   What the product's pixels say
   ===================================================================================== */

/** The product's facts from its cut-out (RGBA PNG): its main colours, lightness, saturation, shine, shape and the angle
 *  the photo was taken from (the base of a product seen from above is a curved ellipse, at eye level a flat line). */
export async function productFacts(cutoutPng: Buffer): Promise<ProductLookFacts> {
  const { data, info } = await sharp(cutoutPng, { failOn: "error" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, c = info.channels;
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  let n = 0, lsum = 0, ssum = 0, shine = 0, area = 0, tex = 0, texN = 0, partial = 0;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  const step = Math.max(1, Math.round(Math.sqrt((w * h) / 120_000)));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * c;
    if (data[i + 3] >= 20 && data[i + 3] < 230) partial++;
    if (data[i + 3] >= 128) { area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x % step || y % step || data[i + 3] < 250) continue;
    // surface texture: the luminance step to the next sampled solid pixel right and below
    for (const j of [x + step < w ? i + step * c : -1, y + step < h ? i + step * w * c : -1]) {
      if (j < 0 || data[j + 3] < 250) continue;
      const l0 = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2], l1 = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
      tex += Math.abs(l1 - l0) / 255; texN++;
    }
    const rgb: Rgb = [data[i], data[i + 1], data[i + 2]];
    const [, s, l] = rgbToHsl(rgb);
    n++; lsum += l; ssum += s;
    if (l > 0.85 && s < 0.18) shine++;
    const key = ((rgb[0] >> 4) << 8) | ((rgb[1] >> 4) << 4) | (rgb[2] >> 4);
    const b = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n++; b.r += rgb[0]; b.g += rgb[1]; b.b += rgb[2];
    bins.set(key, b);
  }
  const texture = texN ? Math.min(1, (tex / texN) * 4) : 0;
  const shapeFacts = () => ({ seeThrough: round3(area ? Math.max(0, partial - perimeter()) / area : 0), detail: round3(Math.min(1, texture * 2 + 0.12 * Math.max(0, centres.filter((_, k) => (counts[k] ?? 0) > 0.1).length - 1))), texture: round3(texture), fill: round3(x1 >= x0 ? area / ((x1 - x0 + 1) * (y1 - y0 + 1)) : 0), size: round3(x1 >= x0 ? ((x1 - x0 + 1) * (y1 - y0 + 1)) / (w * h) : 0) });
  // a few rounds of k-means (k = 4) started from the fullest bins
  const seeds = [...bins.values()].sort((a, b) => b.n - a.n).slice(0, 4).map((b) => [b.r / b.n, b.g / b.n, b.b / b.n]);
  const pts = [...bins.values()].map((b) => ({ c: [b.r / b.n, b.g / b.n, b.b / b.n], n: b.n }));
  let centres = seeds;
  let counts: number[] = [];
  // the soft outer edge of any cut-out is partly see-through too: about two pixels round the outline don't count
  const perimeter = () => Math.round(2 * 2 * ((x1 - x0 + 1) + (y1 - y0 + 1)) * 1.2);
  for (let it = 0; it < 6 && centres.length; it++) {
    const acc = centres.map(() => ({ n: 0, s: [0, 0, 0] }));
    for (const p of pts) {
      let best = 0, bd = Infinity;
      centres.forEach((q, k) => { const d = (p.c[0] - q[0]) ** 2 + (p.c[1] - q[1]) ** 2 + (p.c[2] - q[2]) ** 2; if (d < bd) { bd = d; best = k; } });
      acc[best].n += p.n;
      for (let k = 0; k < 3; k++) acc[best].s[k] += p.c[k] * p.n;
    }
    centres = acc.map((a, k) => (a.n ? a.s.map((v) => v / a.n) : centres[k]));
    if (it === 5) {
      const total = acc.reduce((t, a) => t + a.n, 0) || 1;
      counts = acc.map((a) => a.n / total);
      const out = acc.map((a, k) => ({ hex: rgbToHex(centres[k]), share: Math.round((a.n / total) * 1000) / 1000 })).filter((x) => x.share > 0).sort((a, b) => b.share - a.share);
      return { colours: out, lightness: round3(n ? lsum / n : 0.5), saturation: round3(n ? ssum / n : 0), shine: round3(n ? shine / n : 0), aspect: round3(x1 >= x0 ? (y1 - y0 + 1) / (x1 - x0 + 1) : 1), ...angleOf(data, w, h, c), ...shapeFacts() };
    }
  }
  return { colours: [], lightness: round3(n ? lsum / n : 0.5), saturation: round3(n ? ssum / n : 0), shine: round3(n ? shine / n : 0), aspect: round3(x1 >= x0 ? (y1 - y0 + 1) / (x1 - x0 + 1) : 1), ...angleOf(data, w, h, c), ...shapeFacts() };
}
const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** The photo's angle from the product's base: the lowest solid row of each column across the base. At eye level the
 *  base is nearly a straight line; seen from a little above it bows into an ellipse; from straight above there is no
 *  base, the outline curves all round. `depth` = how far the middle of the base hangs below its ends, per base width. */
export function baseDepth(data: Buffer, w: number, h: number, c: number): number {
  let top = -1, bottom = -1;
  for (let y = 0; y < h && top < 0; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * c + 3] >= 128) { top = y; break; }
  for (let y = h - 1; y >= 0 && bottom < 0; y--) for (let x = 0; x < w; x++) if (data[(y * w + x) * c + 3] >= 128) { bottom = y; break; }
  if (top < 0 || bottom <= top) return 0;
  const band = top + (bottom - top) * 0.7;
  const low: number[] = [];
  for (let x = 0; x < w; x++) {
    let y = bottom;
    while (y >= band && data[(y * w + x) * c + 3] < 128) y--;
    if (y >= band) low.push(y);
    else low.push(-1);
  }
  const cols = low.map((y, x) => ({ x, y })).filter((p) => p.y >= 0);
  if (cols.length < 8) return 0;
  const width = cols[cols.length - 1].x - cols[0].x + 1;
  const edge = Math.max(2, Math.round(cols.length * 0.08));
  const ends = [...cols.slice(0, edge), ...cols.slice(-edge)].reduce((t, p) => t + p.y, 0) / (2 * edge);
  const mid = Math.max(...cols.slice(Math.floor(cols.length * 0.3), Math.ceil(cols.length * 0.7)).map((p) => p.y));
  return Math.max(0, (mid - ends) / width);
}

/** (A8.5 review) The photo's angle, and whether code is sure of it. The base's bow is the only cue, and a round or
 *  bulging product (a round bottle, a mug, a watch case: a compact outline that fills its box) bows at eye level too,
 *  so for those a bow says nothing: the layout takes "eye" and the profile says "unknown". "top" (a flat lay) only for
 *  a very deep bow on an open outline. Thresholds checked on the 12 test photos (round perfume 0.33, mug 0.32 at eye
 *  level; sunglasses 0.32, candle 0.26 seen from a little above). */
export const VIEW_BOW = { eye: 0.1, sureEye: 0.06, top: 0.5 } as const;
export function angleOf(data: Buffer, w: number, h: number, c: number): { view: PhotoView; depth: number; viewSure: boolean } {
  const d = baseDepth(data, w, h, c);
  let x0 = w, x1 = -1, y0 = h, y1 = -1, area = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * c + 3] >= 128) { area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const aspect = x1 >= x0 ? (y1 - y0 + 1) / (x1 - x0 + 1) : 1;
  const fill = x1 >= x0 ? area / ((x1 - x0 + 1) * (y1 - y0 + 1)) : 0;
  const bulging = fill >= 0.5 && aspect >= 0.6 && aspect <= 1.8;
  const depth = round3(d);
  if (d <= VIEW_BOW.eye) return { view: "eye", depth, viewSure: d <= VIEW_BOW.sureEye || !bulging };
  if (bulging) return { view: "eye", depth, viewSure: false };
  return d > VIEW_BOW.top ? { view: "top", depth, viewSure: true } : { view: "high", depth, viewSure: true };
}

/** (A8.5 review) How ragged a cut-out's outline is: its perimeter (alpha ≥ 128) against the perimeter of the same shape
 *  smoothed (a blur of σ = 1 % of its size), minus 1. A clean bottle ≈ 0.01–0.03; a torn glass edge > 0.12. */
export const ROUGH_GLASS = 0.12;
export async function edgeRoughness(cutoutPng: Buffer): Promise<number> {
  const { data, info } = await sharp(cutoutPng, { failOn: "error" }).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  const bin = Buffer.alloc(w * h);
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let i = 0; i < w * h; i++) if (data[i] >= 128) { bin[i] = 255; const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < x0) return 0;
  const per = (b: Buffer) => { let p = 0; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (b[i] && (!b[i - 1] || !b[i + 1] || !b[i - w] || !b[i + w])) p++; } return p; };
  const sig = Math.max(1, Math.max(x1 - x0, y1 - y0) * 0.01);
  const sm = await sharp(bin, { raw: { width: w, height: h, channels: 1 } }).blur(sig).extractChannel(0).raw().toBuffer();
  const sb = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) sb[i] = sm[i] >= 128 ? 255 : 0;
  return round3(Math.max(0, per(bin) / Math.max(1, per(sb)) - 1));
}

/* =====================================================================================
   Drawing a look's set
   ===================================================================================== */

/** Where things are on the plate (px): the product's box, where it stands (the ground line) and where the floor meets
 *  the wall (the horizon). */
export type LookGeometry = { product: Box; groundY: number; horizon: number };

export type LookSet = {
  /** The wall: everything far behind (opaque PNG). */
  wall: Buffer;
  /** The floor (and the pedestal) in front of the wall, transparent above it (PNG with alpha), or null (floorless). */
  floor: Buffer | null;
  /** A drifting haze between the wall and the product (PNG with alpha), or null. */
  haze: Buffer | null;
};

const svgOpen = (W: number, H: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
const blurDef = (id: string, sd: number) => `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${f1(sd)}"/></filter>`;

/** The floor's horizon for a ground line: the floor reaches this far back (more of it shows when the photo was taken
 *  from a little above, so the angle matches). */
export function lookHorizon(groundY: number, H: number, view: PhotoView | null | undefined, floor: LookVariant["floor"]): number {
  if (floor === "none") return groundY;
  if (floor === "pedestal") return Math.round(groundY + H * 0.12);
  return Math.round(groundY - H * (view === "high" ? 0.17 : 0.075));
}

/** Draws a look's set at the plate's size. Deterministic for a seed. */
/** (A8.5 layer 2) The light rig drawn for one video: the key light's direction and intensity, inside the style's ranges. */
export type Rig = { x: number; intensity: number };
const rigged = (family: LookFamily, variant: number, rig?: Rig | null): LookVariant => {
  const v = LOOKS[family].variants[variant] ?? LOOKS[family].variants[0];
  return rig ? { ...v, light: { ...v.light, x: rig.x, spot: Math.min(1, v.light.spot * rig.intensity), rim: Math.min(1, v.light.rim * rig.intensity) } } : v;
};

export async function drawLookSet(o: { family: LookFamily; variant: number; palette: Palette; width: number; height: number; geo: LookGeometry; seed: number; view?: PhotoView | null; rig?: Rig | null }): Promise<LookSet> {
  const { width: W, height: H, palette: P, geo } = o;
  const v = rigged(o.family, o.variant, o.rig);
  const r = rng(o.seed);
  const pb = geo.product;
  const cx = pb.x + pb.w / 2;
  const cy = pb.y + pb.h * 0.45;
  const dark = LOOKS[o.family].tone === "dark";
  const defs: string[] = [blurDef("b6", W * 0.006), blurDef("b20", W * 0.02), blurDef("b40", W * 0.04), blurDef("b80", W * 0.08)];
  const wall: string[] = [];
  const floor: string[] = [];
  const hz = geo.horizon;
  defs.push(`<linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.wall[0]}"/><stop offset="1" stop-color="${P.wall[1]}"/></linearGradient>`);
  defs.push(`<linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.floor[1]}"/><stop offset="1" stop-color="${P.floor[0]}"/></linearGradient>`);
  wall.push(`<rect width="${W}" height="${H}" fill="url(#wall)"/>`);
  // the spot behind the product (the main light on the set)
  const spotR = Math.max(pb.h * 0.85, W * 0.55);
  defs.push(`<radialGradient id="spot" cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(spotR)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${dark ? P.accent : P.light}" stop-opacity="${f1(v.light.spot * (dark ? 0.42 : 0.7))}"/><stop offset="0.45" stop-color="${dark ? P.accent : P.light}" stop-opacity="${f1(v.light.spot * (dark ? 0.14 : 0.3))}"/><stop offset="1" stop-color="${dark ? P.accent : P.light}" stop-opacity="0"/></radialGradient>`);
  const spot = `<rect width="${W}" height="${H}" fill="url(#spot)"/>`;

  switch (v.backdrop) {
    case "stage": {
      // soft vertical folds of a curtain, a diagonal beam from the key light onto the pedestal, motes
      for (let k = 0; k < 9; k++) wall.push(`<rect x="${f1((k / 9) * W)}" y="0" width="${f1(W / 18)}" height="${H}" fill="${P.light}" fill-opacity="0.025" filter="url(#b20)"/>`);
      wall.push(spot);
      const bx = W * v.light.x, ang = (v.light.x - 0.5) * 50;
      wall.push(`<g transform="rotate(${f1(ang)} ${f1(cx)} ${f1(geo.groundY)})"><rect x="${f1(cx - W * 0.2)}" y="${f1(geo.groundY - H * 1.3)}" width="${f1(W * 0.4)}" height="${f1(H * 1.3)}" fill="${P.light}" fill-opacity="0.16" filter="url(#b40)"/><rect x="${f1(cx - W * 0.08)}" y="${f1(geo.groundY - H * 1.3)}" width="${f1(W * 0.16)}" height="${f1(H * 1.3)}" fill="${P.light}" fill-opacity="0.12" filter="url(#b20)"/></g>`);
      void bx;
      break;
    }
    case "chains": {
      wall.push(spot);
      for (let k = 0; k < 18; k++) {
        const depth = 0.2 + r() * 0.8;
        const x = (0.04 + (k / 17) * 0.92 + (r() - 0.5) * 0.04) * W;
        const len = (0.25 + r() * 0.4) * H;
        const sw = 2 + depth * 5;
        if (Math.abs(x - cx) < pb.w * 0.35 && len > pb.y) continue; // never through the product
        wall.push(`<g opacity="${f1(0.35 + depth * 0.55)}"${depth < 0.45 ? ` filter="url(#b6)"` : ""}><line x1="${f1(x)}" y1="0" x2="${f1(x)}" y2="${f1(len)}" stroke="${P.accent}" stroke-width="${f1(sw)}" stroke-dasharray="${f1(sw * 1.6)} ${f1(sw * 0.7)}"/><circle cx="${f1(x)}" cy="${f1(len + sw)}" r="${f1(sw * 1.3)}" fill="${P.light}"/></g>`);
      }
      // a dark band behind the words at the top
      defs.push(`<linearGradient id="topshade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.85"/><stop offset="0.6" stop-color="#000" stop-opacity="0.4"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>`);
      wall.push(`<rect width="${W}" height="${f1(pb.y * 0.9)}" fill="url(#topshade)"/>`);
      break;
    }
    case "smoke": {
      defs.push(`<radialGradient id="back" cx="${f1(cx)}" cy="${f1(pb.y + pb.h * 0.35)}" r="${f1(W * 0.6)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${P.accent}" stop-opacity="0.3"/><stop offset="0.55" stop-color="${P.accent}" stop-opacity="0.07"/><stop offset="1" stop-color="${P.accent}" stop-opacity="0"/></radialGradient>`);
      wall.push(`<rect width="${W}" height="${H}" fill="url(#back)"/>`, spot);
      break;
    }
    case "sweep": {
      // a seamless studio sweep: the wall curves into the floor, two big soft shapes in the product's own tones
      wall.push(`<circle cx="${f1(W * (0.15 + r() * 0.15))}" cy="${f1(H * (0.22 + r() * 0.1))}" r="${f1(W * 0.42)}" fill="${P.accent2}" fill-opacity="0.55" filter="url(#b80)"/>`);
      wall.push(`<circle cx="${f1(W * (0.8 + r() * 0.12))}" cy="${f1(H * (0.62 + r() * 0.1))}" r="${f1(W * 0.36)}" fill="${P.accent}" fill-opacity="0.22" filter="url(#b80)"/>`);
      wall.push(spot);
      break;
    }
    case "arches": {
      const aw = Math.max(pb.w * 1.5, W * 0.6), ax = cx - aw / 2, at = pb.y - H * 0.06;
      wall.push(`<path d="M${f1(ax)} ${f1(geo.groundY + H)} L${f1(ax)} ${f1(at + aw / 2)} A${f1(aw / 2)} ${f1(aw / 2)} 0 0 1 ${f1(ax + aw)} ${f1(at + aw / 2)} L${f1(ax + aw)} ${f1(geo.groundY + H)} Z" fill="${P.accent2}" fill-opacity="0.75"/>`);
      const sx = ax + aw * (r() > 0.5 ? 0.78 : -0.38), sw = aw * 0.6;
      wall.push(`<path d="M${f1(sx)} ${f1(geo.groundY + H)} L${f1(sx)} ${f1(at + H * 0.12 + sw / 2)} A${f1(sw / 2)} ${f1(sw / 2)} 0 0 1 ${f1(sx + sw)} ${f1(at + H * 0.12 + sw / 2)} L${f1(sx + sw)} ${f1(geo.groundY + H)} Z" fill="${P.accent}" fill-opacity="0.22"/>`);
      wall.push(spot);
      break;
    }
    case "blobs": {
      for (let k = 0; k < 5; k++) wall.push(`<circle cx="${f1(W * r())}" cy="${f1(H * (0.1 + r() * 0.85))}" r="${f1(W * (0.2 + r() * 0.25))}" fill="${k % 2 ? P.accent : P.accent2}" fill-opacity="${f1(0.18 + r() * 0.25)}" filter="url(#b80)"/>`);
      wall.push(spot);
      break;
    }
    case "window": {
      // window light: four bright panes thrown on the wall, skewed by the angle of the sun, soft-edged
      wall.push(spot);
      const sx = W * (v.light.x < 0.5 ? 0.05 : 0.5), sy = H * 0.12, pw = W * 0.2, ph = H * 0.22, sk = v.light.x < 0.5 ? 0.35 : -0.35;
      const panes = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => `<rect x="${f1(sx + i * pw * 1.08)}" y="${f1(sy + j * ph * 1.06)}" width="${f1(pw)}" height="${f1(ph)}"/>`).join("");
      wall.push(`<g transform="matrix(1 0 ${sk} 1 ${f1(-sk * sy)} 0)" fill="#fffdf6" fill-opacity="0.85" filter="url(#b20)">${panes}</g>`);
      break;
    }
    case "leaves": {
      wall.push(spot);
      const g: string[] = [];
      for (let k = 0; k < 14; k++) {
        const x = W * (v.light.x > 0.5 ? 0.55 + r() * 0.5 : -0.05 + r() * 0.5), y = H * (0.02 + r() * 0.45), a = r() * 180, len = W * (0.1 + r() * 0.12);
        g.push(`<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${f1(len)}" ry="${f1(len * 0.32)}" transform="rotate(${f1(a)} ${f1(x)} ${f1(y)})"/>`);
      }
      wall.push(`<g fill="${P.accent2}" fill-opacity="0.3" filter="url(#b20)">${g.join("")}</g>`);
      break;
    }
    case "plinth":
    case "cube": {
      // (A8.5 review) a soft shaft of light falling from the key light's side onto the plinth (a gradient that fades at
      // both ends, never a block with edges)
      wall.push(spot);
      const sx = W * (v.light.x < 0.5 ? 0.18 : 0.82);
      defs.push(`<linearGradient id="shaft" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.light}" stop-opacity="0"/><stop offset="0.35" stop-color="${P.light}" stop-opacity="0.5"/><stop offset="1" stop-color="${P.light}" stop-opacity="0"/></linearGradient>`);
      wall.push(`<g transform="rotate(${f1((v.light.x < 0.5 ? -1 : 1) * 16)} ${f1(sx)} 0)"><rect x="${f1(sx - W * 0.16)}" y="${f1(-H * 0.1)}" width="${f1(W * 0.32)}" height="${f1(geo.groundY + H * 0.12)}" fill="url(#shaft)" filter="url(#b80)"/></g>`);
      break;
    }
    case "blocks": {
      wall.push(`<rect x="${f1(-W * 0.1)}" y="${f1(H * (0.55 + r() * 0.1))}" width="${f1(W * 0.75)}" height="${f1(H * 0.6)}" fill="${P.accent}" transform="rotate(${f1(-8 + r() * 16)} ${f1(W * 0.3)} ${f1(H * 0.8)})"/>`);
      wall.push(`<circle cx="${f1(W * (0.82 + r() * 0.1))}" cy="${f1(H * (0.2 + r() * 0.1))}" r="${f1(W * 0.28)}" fill="${P.accent2}"/>`);
      wall.push(`<rect x="${f1(W * 0.06)}" y="${f1(H * 0.12)}" width="${f1(W * 0.18)}" height="${f1(W * 0.18)}" fill="none" stroke="${P.light}" stroke-width="${f1(W * 0.012)}" transform="rotate(${f1(r() * 30)} ${f1(W * 0.15)} ${f1(H * 0.12 + W * 0.09)})"/>`);
      wall.push(spot);
      break;
    }
    case "stripes": {
      const g: string[] = [];
      const sw = W * 0.09;
      for (let k = -12; k < 30; k += 2) g.push(`<rect x="${f1(k * sw)}" y="${f1(-H)}" width="${f1(sw)}" height="${f1(H * 3)}"/>`);
      wall.push(`<g transform="rotate(-24 ${W / 2} ${H / 2})" fill="${P.accent2}" fill-opacity="0.35">${g.join("")}</g>`);
      wall.push(spot);
      break;
    }
    case "dots": {
      const g: string[] = [];
      const step = W * 0.06;
      for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
        const d = Math.hypot(x - cx, y - cy) / (W * 0.9);
        const rr = step * 0.42 * clamp(d, 0.1, 1);
        g.push(`<circle cx="${f1(x + ((y / step) % 2 ? step / 2 : 0))}" cy="${f1(y)}" r="${f1(rr)}"/>`);
      }
      wall.push(`<g fill="${P.accent2}" fill-opacity="0.5">${g.join("")}</g>`, spot);
      break;
    }
    case "bokeh": {
      wall.push(spot);
      for (let k = 0; k < 26; k++) {
        const big = r();
        wall.push(`<circle cx="${f1(W * r())}" cy="${f1(H * (0.03 + r() * 0.6))}" r="${f1(W * (0.02 + big * 0.07))}" fill="${r() > 0.4 ? P.accent : P.light}" fill-opacity="${f1(0.08 + r() * 0.22)}"${big > 0.5 ? ` filter="url(#b6)"` : ""}/>`);
      }
      break;
    }
    case "fireside": {
      defs.push(`<radialGradient id="fire" cx="${f1(W * v.light.x)}" cy="${f1(H * 0.95)}" r="${f1(H * 0.75)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${P.accent}" stop-opacity="0.55"/><stop offset="0.5" stop-color="${P.accent2}" stop-opacity="0.18"/><stop offset="1" stop-color="${P.accent2}" stop-opacity="0"/></radialGradient>`);
      wall.push(`<rect width="${W}" height="${H}" fill="url(#fire)"/>`, spot);
      break;
    }
    case "grid": {
      const g: string[] = [];
      const step = W * 0.08;
      for (let x = step / 2; x < W; x += step) g.push(`<line x1="${f1(x)}" y1="0" x2="${f1(x)}" y2="${f1(hz)}"/>`);
      for (let y = step / 2; y < hz; y += step) g.push(`<line x1="0" y1="${f1(y)}" x2="${W}" y2="${f1(y)}"/>`);
      wall.push(`<g stroke="${P.accent2}" stroke-opacity="0.18" stroke-width="${f1(Math.max(1, W * 0.0015))}">${g.join("")}</g>`, spot);
      break;
    }
    case "graphite": {
      wall.push(spot);
      wall.push(`<rect x="0" y="${f1(H * 0.04)}" width="${W}" height="${f1(Math.max(2, H * 0.002))}" fill="${P.accent}" fill-opacity="0.35" filter="url(#b6)"/>`);
      break;
    }
    case "concrete": {
      defs.push(`<filter id="grain" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${o.seed % 997}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.12"/></feComponentTransfer></filter>`);
      defs.push(`<filter id="stains" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.006 0.01" numOctaves="3" seed="${(o.seed >> 4) % 997}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.22"/></feComponentTransfer></filter>`);
      wall.push(`<rect width="${W}" height="${H}" filter="url(#stains)"/>`, `<rect width="${W}" height="${H}" filter="url(#grain)"/>`);
      wall.push(`<rect x="0" y="${f1(H * 0.33)}" width="${W}" height="${f1(Math.max(2, H * 0.002))}" fill="#000" fill-opacity="0.25"/>`);
      wall.push(spot);
      break;
    }
    case "neon": {
      wall.push(spot);
      const tube = (x1: number, y1: number, x2: number, y2: number, col: string) =>
        `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${col}" stroke-width="${f1(W * 0.03)}" stroke-opacity="0.45" stroke-linecap="round" filter="url(#b20)"/><line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${col}" stroke-width="${f1(W * 0.008)}" stroke-linecap="round"/><line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="#ffffff" stroke-opacity="0.8" stroke-width="${f1(W * 0.003)}" stroke-linecap="round"/>`;
      const top = pb.y - H * 0.04;
      wall.push(tube(W * 0.12, top, W * 0.12, hz - H * 0.02, P.accent), tube(W * 0.88, top + H * 0.06, W * 0.88, hz - H * 0.02, P.accent2));
      wall.push(tube(W * 0.2, H * 0.1, W * 0.48, H * 0.1, P.accent2));
      break;
    }
    case "confetti":
    case "sparkle":
    case "ribbon": {
      wall.push(spot);
      if (v.backdrop === "confetti") for (let k = 0; k < 70; k++) {
        const x = W * r(), y = H * r() * 0.8;
        if (Math.abs(x - cx) < pb.w * 0.45 && y > pb.y && y < pb.y + pb.h) continue;
        const s = W * (0.008 + r() * 0.012);
        wall.push(`<rect x="${f1(x)}" y="${f1(y)}" width="${f1(s)}" height="${f1(s * 2.2)}" fill="${[P.accent, P.accent2, P.light][k % 3]}" fill-opacity="${f1(0.45 + r() * 0.5)}" transform="rotate(${f1(r() * 180)} ${f1(x)} ${f1(y)})"${r() > 0.6 ? ` filter="url(#b6)"` : ""}/>`);
      }
      if (v.backdrop === "sparkle") for (let k = 0; k < 40; k++) {
        const x = W * r(), y = H * r() * 0.75, s = W * (0.008 + r() * 0.03);
        wall.push(`<path d="M${f1(x)} ${f1(y - s)} L${f1(x + s * 0.18)} ${f1(y - s * 0.18)} L${f1(x + s)} ${f1(y)} L${f1(x + s * 0.18)} ${f1(y + s * 0.18)} L${f1(x)} ${f1(y + s)} L${f1(x - s * 0.18)} ${f1(y + s * 0.18)} L${f1(x - s)} ${f1(y)} L${f1(x - s * 0.18)} ${f1(y - s * 0.18)} Z" fill="${r() > 0.5 ? P.light : P.accent}" fill-opacity="${f1(0.35 + r() * 0.6)}"/>`);
      }
      if (v.backdrop === "ribbon") for (let k = 0; k < 3; k++) {
        const y0 = H * (0.12 + k * 0.16 + r() * 0.05);
        wall.push(`<path d="M${f1(-W * 0.1)} ${f1(y0)} C ${f1(W * 0.3)} ${f1(y0 - H * 0.12)}, ${f1(W * 0.6)} ${f1(y0 + H * 0.14)}, ${f1(W * 1.1)} ${f1(y0 - H * 0.02)}" fill="none" stroke="${k % 2 ? P.accent2 : P.accent}" stroke-opacity="0.5" stroke-width="${f1(W * 0.025)}" filter="url(#b6)"/>`);
      }
      break;
    }
    default:
      wall.push(spot);
  }
  // the vignette (stronger on dark sets)
  defs.push(`<radialGradient id="vig" cx="${W / 2}" cy="${f1(H * 0.48)}" r="${f1(Math.hypot(W, H) * 0.6)}" gradientUnits="userSpaceOnUse"><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${dark ? 0.6 : 0.16}"/></radialGradient>`);
  wall.push(`<rect width="${W}" height="${H}" fill="url(#vig)"/>`);

  // the floor (front layer): from the horizon down; a pedestal; a glitter or a wood grain on some
  let floorSvg: string | null = null;
  if (v.floor !== "none") {
    const fy = v.floor === "pedestal" ? Math.round(geo.groundY + H * 0.12) : hz;
    floor.push(`<rect x="0" y="${fy}" width="${W}" height="${H - fy}" fill="url(#floor)"/>`);
    // a soft line of light where the floor meets the wall
    floor.push(`<rect x="0" y="${fy - 1}" width="${W}" height="${f1(Math.max(2, H * 0.0015))}" fill="${dark ? P.accent : P.light}" fill-opacity="${dark ? 0.4 : 0.6}" filter="url(#b6)"/>`);
    // the pool of light on the floor under the product
    defs.push(`<radialGradient id="pool" cx="${f1(cx)}" cy="${f1(geo.groundY + H * 0.02)}" r="${f1(W * 0.55)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${dark ? P.accent : P.light}" stop-opacity="${f1(dark ? 0.22 : 0.45)}"/><stop offset="1" stop-color="${dark ? P.accent : P.light}" stop-opacity="0"/></radialGradient>`);
    floor.push(`<rect x="0" y="${fy}" width="${W}" height="${H - fy}" fill="url(#pool)"/>`);
    if (v.backdrop === "chains" || (v.backdrop === "confetti" && v.floor === "glossy")) {
      for (let k = 0; k < 420; k++) {
        const d = Math.pow(r(), 1.7);
        const y = fy + d * (H - fy);
        const x = W / 2 + (r() - 0.5) * W * (0.6 + d * 1.2);
        const s = 0.8 + d * 3.2 * (0.4 + r());
        const lit = clamp(1.1 - Math.abs(x - cx) / (W * 0.6), 0.2, 1);
        floor.push(`<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(s)}" fill="${r() > 0.3 ? P.accent : P.light}" fill-opacity="${f1((0.2 + r() * 0.7) * lit)}"/>`);
      }
    }
    if (v.backdrop === "bokeh" || v.backdrop === "concrete") {
      for (let k = 0; k < 14; k++) {
        const y = fy + (H - fy) * Math.pow(k / 14, 1.4);
        floor.push(`<rect x="0" y="${f1(y)}" width="${W}" height="${f1(Math.max(1, H * 0.0012 * (1 + k / 5)))}" fill="#000" fill-opacity="0.12"/>`);
      }
    }
    if (v.floor === "pedestal") {
      // (A8.5 review) a designed plinth under the product: sized to the product (not the frame), centred under it, a
      // lit top face seen a little from above, a front face shaded away from the key light, a crisp front edge, and a
      // soft shadow where it meets the floor. Dark sets: a round plinth (a cylinder), light sets: a block.
      const pw = clamp(Math.max(pb.w * 1.3, pb.h * 0.5), W * 0.38, W * 0.78);
      const pcx = clamp(cx, pw / 2 + W * 0.04, W - pw / 2 - W * 0.04);
      const px0 = pcx - pw / 2;
      const topH = pw * 0.12, frontTop = geo.groundY + topH * 0.4, body = Math.max(H * 0.04, fy - frontTop);
      const keyLeft = v.light.x < 0.5;
      floor.push(`<ellipse cx="${f1(pcx)}" cy="${f1(frontTop + body)}" rx="${f1(pw * 0.62)}" ry="${f1(H * 0.012)}" fill="#000" fill-opacity="${dark ? 0.6 : 0.22}" filter="url(#b20)"/>`);
      if (v.backdrop === "cube" || v.backdrop === "plinth") {
        defs.push(`<linearGradient id="pfront" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${keyLeft ? P.light : P.floor[0]}"/><stop offset="0.55" stop-color="${P.floor[1]}"/><stop offset="1" stop-color="${keyLeft ? P.floor[0] : P.light}"/></linearGradient>`);
        defs.push(`<linearGradient id="pdown" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.12"/></linearGradient>`);
        defs.push(`<linearGradient id="ptop" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.floor[1]}"/><stop offset="1" stop-color="${P.light}"/></linearGradient>`);
        const inset = pw * 0.035;
        floor.push(`<rect x="${f1(px0)}" y="${f1(frontTop)}" width="${f1(pw)}" height="${f1(body)}" fill="url(#pfront)"/>`);
        floor.push(`<rect x="${f1(px0)}" y="${f1(frontTop)}" width="${f1(pw)}" height="${f1(body)}" fill="url(#pdown)"/>`);
        floor.push(`<path d="M${f1(px0 + inset)} ${f1(frontTop - topH)} L${f1(px0 + pw - inset)} ${f1(frontTop - topH)} L${f1(px0 + pw)} ${f1(frontTop)} L${f1(px0)} ${f1(frontTop)} Z" fill="url(#ptop)"/>`);
        floor.push(`<rect x="${f1(px0)}" y="${f1(frontTop - 1)}" width="${f1(pw)}" height="${f1(Math.max(2, H * 0.0018))}" fill="#ffffff" fill-opacity="0.85"/>`);
      } else {
        defs.push(`<linearGradient id="ped" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${dark ? "#050505" : P.floor[0]}"/><stop offset="0.35" stop-color="${dark ? "#17140f" : P.floor[1]}"/><stop offset="0.75" stop-color="${dark ? "#2b251c" : P.light}"/><stop offset="0.9" stop-color="${P.accent}" stop-opacity="${dark ? 0.55 : 0.4}"/><stop offset="1" stop-color="${dark ? "#0b0a08" : P.floor[0]}"/></linearGradient>`);
        defs.push(`<radialGradient id="pedtop" cx="0.6" cy="0.45" r="0.7"><stop offset="0" stop-color="${dark ? "#3a3226" : P.light}"/><stop offset="1" stop-color="${dark ? "#0e0c09" : P.floor[0]}"/></radialGradient>`);
        const top = frontTop - topH / 2;
        floor.push(`<path d="M${f1(px0)} ${f1(top)} L${f1(px0)} ${f1(top + body)} A${f1(pw / 2)} ${f1(topH / 2)} 0 0 0 ${f1(px0 + pw)} ${f1(top + body)} L${f1(px0 + pw)} ${f1(top)} Z" fill="url(#ped)"/>`);
        floor.push(`<ellipse cx="${f1(pcx)}" cy="${f1(top)}" rx="${f1(pw / 2)}" ry="${f1(topH / 2)}" fill="url(#pedtop)" stroke="${P.accent}" stroke-opacity="${dark ? 0.6 : 0.35}" stroke-width="${f1(Math.max(1.5, W * 0.002))}"/>`);
      }
    }
    floorSvg = `${svgOpen(W, H)}<defs>${defs.join("")}</defs>${floor.join("")}</svg>`;
  }
  const wallSvg = `${svgOpen(W, H)}<defs>${defs.join("")}</defs>${wall.join("")}</svg>`;
  const wallPng = await sharp(Buffer.from(wallSvg)).removeAlpha().png().toBuffer();
  const floorPng = floorSvg ? await sharp(Buffer.from(floorSvg)).png().toBuffer() : null;
  const haze = v.light.haze > 0 ? await drawHaze(W, H, P, v.light.haze, o.seed, geo) : null;
  return { wall: wallPng, floor: floorPng, haze };
}

/** A soft drifting haze (fractal noise, drawn at a third of the size, it is soft anyway): kept to the lower part of the
 *  frame and the sides, tinted with the look's light. PNG with alpha. */
async function drawHaze(W: number, H: number, P: Palette, strength: number, seed: number, geo: LookGeometry): Promise<Buffer> {
  const w = Math.round(W / 3), h = Math.round(H / 3);
  const [r, g, b] = hexToRgb(P.light).map((c) => c / 255);
  const top = clamp((geo.product.y + geo.product.h * 0.25) / H, 0.2, 0.8);
  const svg = `${svgOpen(w, h)}<defs><filter id="t" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.012 0.02" numOctaves="3" seed="${seed % 997}"/><feColorMatrix type="matrix" values="0 0 0 0 ${f1(r * 0.9)}  0 0 0 0 ${f1(g * 0.85)}  0 0 0 0 ${f1(b * 0.8)}  2.0 0 0 0 -0.85"/></filter>
<linearGradient id="m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="${f1(top)}" stop-color="#fff" stop-opacity="0.35"/><stop offset="1" stop-color="#fff" stop-opacity="1"/></linearGradient><mask id="mm"><rect width="${w}" height="${h}" fill="url(#m)"/></mask></defs>
<g mask="url(#mm)" opacity="${f1(clamp(strength, 0, 1))}"><rect width="${w}" height="${h}" filter="url(#t)"/></g></svg>`;
  return sharp(Buffer.from(svg)).resize(W, H, { kernel: "cubic" }).png().toBuffer();
}

/* =====================================================================================
   The product in the look's light
   ===================================================================================== */

/** The product's pixels under the uniform gain (only RGB; alpha, shape and position never change). */
export function applyGain(ref: Raw, g: Gain | null | undefined): Raw {
  if (!g || (g[0] === 1 && g[1] === 1 && g[2] === 1)) return ref;
  const out = Buffer.from(ref.data);
  for (let i = 0; i < ref.width * ref.height; i++) {
    const k = i * ref.channels;
    out[k] = gained(ref.data[k], g[0]);
    out[k + 1] = gained(ref.data[k + 1], g[1]);
    out[k + 2] = gained(ref.data[k + 2], g[2]);
  }
  return { ...ref, data: out };
}

/** Mean lightness (HSL L, 0–1) of a picture inside a box. */
export async function boxLightness(png: Buffer, box: Box): Promise<number> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let sum = 0, n = 0;
  for (let y = Math.max(0, box.y); y < Math.min(info.height, box.y + box.h); y += 3) for (let x = Math.max(0, box.x); x < Math.min(info.width, box.x + box.w); x += 3) {
    const i = (y * info.width + x) * info.channels;
    sum += (Math.max(data[i], data[i + 1], data[i + 2]) + Math.min(data[i], data[i + 1], data[i + 2])) / 510;
    n++;
  }
  return n ? sum / n : 0.5;
}

/** Stats of what is behind a text box on a picture (mean, its brightest and darkest tenth by luminance). */
export async function backStats(image: Buffer, box: Box): Promise<BackStats> {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px: { l: number; c: Rgb }[] = [];
  const x0 = clamp(Math.round(box.x), 0, info.width - 1), y0 = clamp(Math.round(box.y), 0, info.height - 1);
  const x1 = clamp(Math.round(box.x + box.w), x0 + 1, info.width), y1 = clamp(Math.round(box.y + box.h), y0 + 1, info.height);
  const step = Math.max(1, Math.round(Math.sqrt(((x1 - x0) * (y1 - y0)) / 6000)));
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const i = (y * info.width + x) * info.channels;
    const c: Rgb = [data[i], data[i + 1], data[i + 2]];
    px.push({ l: 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], c });
  }
  px.sort((a, b) => a.l - b.l);
  const avg = (list: { c: Rgb }[]): Rgb => { const s = [0, 0, 0]; for (const p of list) for (let k = 0; k < 3; k++) s[k] += p.c[k]; const n = Math.max(1, list.length); return [s[0] / n, s[1] / n, s[2] / n]; };
  const tenth = Math.max(1, Math.floor(px.length / 10));
  return { mean: avg(px), light: avg(px.slice(-tenth)), dark: avg(px.slice(0, tenth)) };
}

export type LookComposed = Composed & {
  /** The plate's layers (Remotion moves them apart): the wall (JPEG), the haze (PNG with alpha) and the front (floor,
   *  pedestal, shadows, reflection, rim glow and the product: PNG with alpha). */
  layers: { back: Buffer; front: Buffer; haze: Buffer | null; horizon: number };
  /** The uniform gain on the product's pixels (rules/looks.ts EXPOSURE_MATCH). */
  gain: Gain;
  /** The stage's lightness where the product stands (what the gain matched to). */
  stage: number;
};

/** A look's plate with the product (a cut-out) standing in it: the product sized into `box` (standing on its bottom
 *  edge), the set drawn around it, the light rig behind it (rim glow, the spot), a contact shadow, a reflection of its
 *  own pixels (glossy floors; faint on matte ones; none floorless), and the product's pixels under one uniform gain
 *  (`gainFor` gets the stage's lightness where the product stands and returns the gain). */
export async function composeLook(o: {
  family: LookFamily; variant: number; palette: Palette; width: number; height: number; cutout: Buffer; box: Box; seed: number; view?: PhotoView | null;
  gainFor: (stageLightness: number) => Gain; rig?: Rig | null;
}): Promise<LookComposed> {
  const { width: W, height: H } = o;
  const v = rigged(o.family, o.variant, o.rig);
  const trimmed = await trimToAlpha(o.cutout);
  const meta = await sharp(trimmed).metadata();
  const placed = fitInBox(meta.width!, meta.height!, o.box, 2.5);
  const reference = await rawRgba(await sharp(trimmed).resize(placed.w, placed.h, { fit: "fill", kernel: "lanczos3" }).png().toBuffer());
  const alpha: Raw = { data: Buffer.alloc(placed.w * placed.h), width: placed.w, height: placed.h, channels: 1 };
  for (let i = 0; i < placed.w * placed.h; i++) alpha.data[i] = reference.data[i * 4 + 3];
  const foot = footprint(alpha);
  const groundY = placed.y + (foot ? foot.bottom + 1 : placed.h);
  const horizon = lookHorizon(groundY, H, o.view, v.floor);
  const set = await drawLookSet({ family: o.family, variant: o.variant, palette: o.palette, width: W, height: H, geo: { product: placed, groundY, horizon }, seed: o.seed, view: o.view ?? null, rig: o.rig ?? null });
  const stage = await boxLightness(set.wall, placed);
  const gain = o.gainFor(stage);
  const product = applyGain(reference, gain);
  const layers: OverlayOptions[] = [];
  if (set.floor) layers.push({ input: set.floor });
  // the reflection: the product's own (gained) pixels mirrored under the ground line, fading away from it
  const reflect = v.floor === "glossy" ? (o.view === "high" ? 0.16 : 0.3) : v.floor === "matte" ? 0.07 : v.floor === "pedestal" ? 0.1 : 0;
  if (reflect > 0) layers.push(await reflectionLayer(product, placed, groundY, W, H, reflect));
  // shadows: a tight contact shadow, a wider ambient one (floorless: a soft drop shadow under the product's shape)
  const fw = foot ? Math.max(4, foot.x1 - foot.x0 + 1) : placed.w * 0.9;
  const fcx = placed.x + (foot ? (foot.x0 + foot.x1 + 1) / 2 : placed.w / 2);
  const view = o.view ?? "eye";
  const ry = Math.max(2, Math.min(placed.h * (view === "high" ? 0.04 : 0.018), fw * (view === "high" ? 0.18 : 0.08)));
  const dark = LOOKS[o.family].tone === "dark";
  layers.push(ellipse(W, H, fcx, groundY - ry * 0.15, fw * 0.55, ry, Math.max(1.2, ry * 0.55), dark ? 0.85 : 0.55));
  // the cast shadow is a separate, wider shape that falls away from the key light (a contact shadow alone, or one big
  // blur for both, leaves the product looking detached)
  const away = (0.5 - v.light.x) * fw * 0.5;
  layers.push(ellipse(W, H, fcx + away, groundY + ry * 0.3, Math.max(fw * 0.75, placed.w * 0.45), ry * 2.6, Math.max(3, ry * 1.6), dark ? 0.4 : 0.2));
  if (v.floor === "none") layers.push(await silhouette(alpha, W, H, { x: placed.x + placed.w * 0.03, y: placed.y + placed.h * 0.035 }, Math.max(6, placed.w * 0.05), "#000000", dark ? 0.5 : 0.22));
  // the rim glow: the product's silhouette, blurred, in the look's light, UNDER the product (only the glow outside shows)
  // a rim separates a product that is darker than (or as dark as) its stage; a product already brighter than the stage
  // only needs a hint of it (a strong glow round a pale product reads as a cut-out halo)
  let lsum = 0, asum = 0;
  for (let i = 0; i < placed.w * placed.h; i += 3) {
    const a = reference.data[i * 4 + 3] / 255;
    lsum += a * (0.2126 * reference.data[i * 4] + 0.7152 * reference.data[i * 4 + 1] + 0.0722 * reference.data[i * 4 + 2]) / 255;
    asum += a;
  }
  const productL = asum ? lsum / asum : 0.5;
  const rim = v.light.rim * Math.max(0.3, Math.min(1, 1 - (productL - stage) * 1.4));
  if (rim > 0.02) {
    const col = dark ? o.palette.accent : o.palette.light;
    layers.push(await silhouette(alpha, W, H, placed, Math.max(2, placed.h * 0.005), dark ? o.palette.light : "#ffffff", Math.min(1, rim * (dark ? 0.7 : 0.5))));
    layers.push(await silhouette(alpha, W, H, placed, Math.max(6, placed.h * 0.02), col, Math.min(1, rim * (dark ? 0.55 : 0.35))));
  }
  layers.push({ input: product.data, raw: { width: placed.w, height: placed.h, channels: 4 }, left: placed.x, top: placed.y });
  const front = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png({ compressionLevel: 6 }).toBuffer();
  const flatLayers: OverlayOptions[] = [...(set.haze ? [{ input: set.haze }] : []), { input: front }];
  const flat = await sharp(set.wall).composite(flatLayers).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const final: Raw = { data: flat.data, width: flat.info.width, height: flat.info.height, channels: flat.info.channels };
  const exact = sameSolid(final, product, placed) === 0;
  const jpeg = await sharp(final.data, { raw: { width: W, height: H, channels: 3 } }).jpeg(ENCODE).toBuffer();
  const back = await sharp(set.wall).jpeg(ENCODE).toBuffer();
  return { jpeg, width: W, height: H, product: placed, reference, exact, overlays: { boxes: [], minContrast: null }, layers: { back, front, haze: set.haze, horizon }, gain, stage: Math.round(stage * 1000) / 1000 };
}

/** A look's set alone (no product): a brand card's background in the look (the words go over it). (A8.5 fix 1) With a
 *  `card` design the card is designed per look (rules/looks.ts CARD_DESIGN): a frame, an arch, a band, a colour block,
 *  a soft disc, two rules, a tape strip or a ring behind the words' panel, in the look's own colours; shapes only,
 *  never a product. */
export async function composeLookCard(o: { family: LookFamily; variant: number; palette: Palette; width: number; height: number; seed: number; panel: Box; rig?: Rig | null; card?: CardDesign | null }): Promise<Composed> {
  const { width: W, height: H } = o;
  // a floorless set: the floor's line would cut through the words
  const fam = LOOKS[o.family];
  const vi = fam.variants.findIndex((x) => x.floor === "none");
  const variant = vi >= 0 ? vi : o.variant;
  const geo: LookGeometry = { product: o.panel, groundY: o.panel.y + o.panel.h, horizon: Math.round(o.panel.y + o.panel.h + H * 0.08) };
  const set = await drawLookSet({ family: o.family, variant, palette: o.palette, width: W, height: H, geo, seed: o.seed, rig: o.rig ?? null });
  const layers: OverlayOptions[] = [...(set.haze ? [{ input: set.haze }] : []), ...(set.floor ? [{ input: set.floor }] : [])];
  if (o.card && o.card.shape !== "none") layers.push({ input: Buffer.from(cardShape(o.card, o.palette, W, H, o.panel, LOOKS[o.family].tone === "dark")), left: 0, top: 0 });
  const jpeg = await sharp(set.wall).composite(layers).removeAlpha().jpeg(ENCODE).toBuffer();
  return { jpeg, width: W, height: H, product: null, reference: null, exact: true, overlays: { boxes: [], minContrast: null } };
}

/** (A8.5 fix 1) The card's shape behind its words (SVG, full frame). The words' panel is `p`; inks are measured on the
 *  result by the caller (readableInk), so a shape never costs readability. */
export function cardShape(card: CardDesign, P: Palette, W: number, H: number, p: Box, dark: boolean): string {
  const S = Math.min(W, H);
  const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
  const sw = Math.max(2, S * 0.0035);
  const g: string[] = [];
  switch (card.shape) {
    case "frame": {
      // a thin double frame in the look's metal, inset, with a short gap at the top for the brand's line
      const fx = p.x + p.w * 0.04, fy = p.y + p.h * 0.02, fw = p.w * 0.92, fh = p.h * 0.96;
      g.push(`<rect x="${f1(fx)}" y="${f1(fy)}" width="${f1(fw)}" height="${f1(fh)}" fill="none" stroke="${P.accent}" stroke-opacity="0.75" stroke-width="${f1(sw)}"/>`);
      g.push(`<rect x="${f1(fx + S * 0.018)}" y="${f1(fy + S * 0.018)}" width="${f1(fw - S * 0.036)}" height="${f1(fh - S * 0.036)}" fill="none" stroke="${P.accent}" stroke-opacity="0.4" stroke-width="${f1(sw * 0.6)}"/>`);
      break;
    }
    case "arch": {
      const aw = p.w * 0.82, ah = p.h * 0.98, ax = cx - aw / 2, ay = p.y + p.h * 0.01;
      g.push(`<path d="M${f1(ax)} ${f1(ay + ah)} L${f1(ax)} ${f1(ay + aw / 2)} A${f1(aw / 2)} ${f1(aw / 2)} 0 0 1 ${f1(ax + aw)} ${f1(ay + aw / 2)} L${f1(ax + aw)} ${f1(ay + ah)} Z" fill="${P.light}" fill-opacity="${dark ? 0.1 : 0.55}"/>`);
      g.push(`<path d="M${f1(ax)} ${f1(ay + ah)} L${f1(ax)} ${f1(ay + aw / 2)} A${f1(aw / 2)} ${f1(aw / 2)} 0 0 1 ${f1(ax + aw)} ${f1(ay + aw / 2)} L${f1(ax + aw)} ${f1(ay + ah)}" fill="none" stroke="${P.accent}" stroke-opacity="0.5" stroke-width="${f1(sw)}"/>`);
      break;
    }
    case "band": {
      // a soft band of light across the words, with an accent bar on the left
      g.push(`<rect x="0" y="${f1(cy - p.h * 0.3)}" width="${W}" height="${f1(p.h * 0.6)}" fill="${P.light}" fill-opacity="${dark ? 0.08 : 0.45}"/>`);
      // thin accent rules along the band's edges (the renderer centres the words, so no side bar)
      g.push(`<rect x="0" y="${f1(cy - p.h * 0.3)}" width="${W}" height="${f1(Math.max(2, S * 0.004))}" fill="${P.accent}" fill-opacity="0.85"/>`);
      g.push(`<rect x="0" y="${f1(cy + p.h * 0.3 - Math.max(2, S * 0.004))}" width="${W}" height="${f1(Math.max(2, S * 0.004))}" fill="${P.accent}" fill-opacity="0.85"/>`);
      break;
    }
    case "block": {
      // a bold colour block offset behind the words, and a second smaller one
      g.push(`<rect x="${f1(p.x - W * 0.02)}" y="${f1(cy - p.h * 0.34)}" width="${f1(p.w * 0.86)}" height="${f1(p.h * 0.62)}" fill="${P.accent}" transform="rotate(-3 ${f1(cx)} ${f1(cy)})"/>`);
      g.push(`<rect x="${f1(p.x + p.w * 0.62)}" y="${f1(cy + p.h * 0.2)}" width="${f1(p.w * 0.34)}" height="${f1(p.h * 0.18)}" fill="${P.accent2}" transform="rotate(4 ${f1(cx)} ${f1(cy)})"/>`);
      break;
    }
    case "disc": {
      g.push(`<defs><radialGradient id="cd" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${P.accent}" stop-opacity="${dark ? 0.32 : 0.4}"/><stop offset="0.7" stop-color="${P.accent}" stop-opacity="${dark ? 0.16 : 0.2}"/><stop offset="1" stop-color="${P.accent}" stop-opacity="0"/></radialGradient></defs>`);
      g.push(`<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(Math.max(p.w, p.h) * 0.52)}" fill="url(#cd)"/>`);
      break;
    }
    case "lines": {
      // the renderer centres a card's words: centred rules
      const x0 = p.x + p.w * 0.3, x1 = p.x + p.w * 0.7;
      g.push(`<rect x="${f1(x0)}" y="${f1(cy - p.h * 0.3)}" width="${f1(x1 - x0)}" height="${f1(sw)}" fill="${P.ink}" fill-opacity="0.8"/>`);
      g.push(`<rect x="${f1(cx - (x1 - x0) * 0.2)}" y="${f1(cy + p.h * 0.3)}" width="${f1((x1 - x0) * 0.4)}" height="${f1(sw)}" fill="${P.accent}"/>`);
      break;
    }
    case "tape": {
      g.push(`<rect x="${f1(-W * 0.1)}" y="${f1(cy - p.h * 0.17)}" width="${f1(W * 1.2)}" height="${f1(p.h * 0.34)}" fill="${P.accent}" fill-opacity="0.9" transform="rotate(-6 ${f1(cx)} ${f1(cy)})"/>`);
      g.push(`<rect x="${f1(-W * 0.1)}" y="${f1(cy + p.h * 0.24)}" width="${f1(W * 1.2)}" height="${f1(S * 0.01)}" fill="${P.accent2}" transform="rotate(-6 ${f1(cx)} ${f1(cy)})"/>`);
      break;
    }
    case "ring": {
      const r = Math.min(p.w, p.h) * 0.5;
      g.push(`<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" fill="none" stroke="${P.accent}" stroke-opacity="0.8" stroke-width="${f1(sw * 1.4)}"/>`);
      g.push(`<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r * 0.93)}" fill="none" stroke="${P.light}" stroke-opacity="0.35" stroke-width="${f1(sw * 0.7)}"/>`);
      break;
    }
  }
  return `${svgOpen(W, H)}${g.join("")}</svg>`;
}

export async function rawRgba(png: Buffer): Promise<Raw> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

export async function trimToAlpha(cutout: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(cutout, { failOn: "error" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, c = info.channels;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * c + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return cutout;
  return sharp(cutout).extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }).png().toBuffer();
}

/** The largest per-channel difference on the product's solid pixels between the flat plate and the (gained) product. */
export function sameSolid(img: Raw, ref: Raw, at: Box): number {
  let max = 0;
  for (let y = 0; y < ref.height; y++) for (let x = 0; x < ref.width; x++) {
    const ri = (y * ref.width + x) * 4;
    if (ref.data[ri + 3] !== 255) continue;
    const ix = at.x + x, iy = at.y + y;
    if (ix < 0 || iy < 0 || ix >= img.width || iy >= img.height) continue;
    const ii = (iy * img.width + ix) * img.channels;
    for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(img.data[ii + c] - ref.data[ri + c]));
  }
  return max;
}

export function ellipse(W: number, H: number, cx: number, cy: number, rx: number, ry: number, blur: number, opacity: number): OverlayOptions {
  const svg = `${svgOpen(W, H)}<defs>${blurDef("b", blur)}</defs><ellipse cx="${f1(cx)}" cy="${f1(cy)}" rx="${f1(Math.max(1, rx))}" ry="${f1(Math.max(0.5, ry))}" fill="#000" fill-opacity="${opacity}" filter="url(#b)"/></svg>`;
  return { input: Buffer.from(svg), left: 0, top: 0 };
}

/** The product's silhouette (its alpha) as a blurred colour glow or shadow, full-frame, at `at`. */
export async function silhouette(alpha: Raw, W: number, H: number, at: { x: number; y: number }, blur: number, colour: string, opacity: number): Promise<OverlayOptions> {
  const pad = Math.ceil(blur * 3);
  const { data, info } = await sharp(alpha.data, { raw: { width: alpha.width, height: alpha.height, channels: 1 } })
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 1 } })
    .blur(Math.max(0.3, blur))
    .raw()
    .toBuffer({ resolveWithObject: true });
  const [r, g, b] = hexToRgb(colour);
  const out = Buffer.alloc(W * H * 4);
  const ox = Math.round(at.x) - pad, oy = Math.round(at.y) - pad;
  for (let y = 0; y < info.height; y++) {
    const yy = oy + y;
    if (yy < 0 || yy >= H) continue;
    for (let x = 0; x < info.width; x++) {
      const xx = ox + x;
      if (xx < 0 || xx >= W) continue;
      const k = (yy * W + xx) * 4;
      out[k] = r; out[k + 1] = g; out[k + 2] = b;
      out[k + 3] = Math.round(Math.min(255, data[(y * info.width + x) * info.channels] * 1.6) * opacity);
    }
  }
  return { input: out, raw: { width: W, height: H, channels: 4 } };
}

/** The product's own pixels mirrored under the ground line, faded out over a third of its height, slightly soft. */
export async function reflectionLayer(product: Raw, at: Box, groundY: number, W: number, H: number, strength: number): Promise<OverlayOptions> {
  const { data, info } = await sharp(product.data, { raw: { width: product.width, height: product.height, channels: 4 } }).flip().blur(1.2).raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(W * H * 4);
  const fade = Math.max(4, product.height * 0.38);
  // the mirror line is the ground line: the reflection's top row is the product's bottom row
  const bottomGap = at.y + at.h - groundY;
  for (let y = 0; y < info.height; y++) {
    const yy = Math.round(groundY + y - bottomGap);
    if (yy < groundY || yy >= H) continue;
    const k = clamp(1 - (yy - groundY) / fade, 0, 1) * strength;
    if (k <= 0) continue;
    for (let x = 0; x < info.width; x++) {
      const xx = at.x + x;
      if (xx < 0 || xx >= W) continue;
      const si = (y * info.width + x) * 4, di = (yy * W + xx) * 4;
      out[di] = data[si]; out[di + 1] = data[si + 1]; out[di + 2] = data[si + 2];
      out[di + 3] = Math.round(data[si + 3] * k);
    }
  }
  return { input: out, raw: { width: W, height: H, channels: 4 } };
}

/** A cut-out's alpha cleaned (see `cleanAlpha`): for cut-outs cached before A8.5. The RGB stays the photo's. */
export async function cleanCutout(png: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(png, { failOn: "error" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, c = info.channels;
  const a = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) a[i] = data[i * c + 3];
  const rgb = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = data[i * c + k];
  const clean = await cleanAlpha(a, w, h, rgb);
  const out = Buffer.from(data);
  for (let i = 0; i < w * h; i++) out[i * c + 3] = clean[i];
  return sharp(out, { raw: { width: w, height: h, channels: c as 4 } }).png({ compressionLevel: 9 }).toBuffer();
}

/** (A8.5) How fit the owner's photo is for a cinematic video, measured on the photo and the product's cut-out (same
 *  size): the product's size in pixels, its sharpness, its exposure, how cluttered the background is. Thresholds:
 *  rules/look-params.ts photoIssues. */
export async function photoQuality(photo: Buffer, cutout: Buffer, view: PhotoView | null = null): Promise<PhotoQuality> {
  const meta = await sharp(cutout).metadata();
  const W0 = meta.width ?? 1, H0 = meta.height ?? 1;
  const k = Math.min(1, 900 / Math.max(W0, H0));
  const w = Math.max(1, Math.round(W0 * k)), h = Math.max(1, Math.round(H0 * k));
  const a = await sharp(cutout).ensureAlpha().extractChannel(3).resize(w, h).raw().toBuffer();
  const g = await sharp(photo).rotate().resize(w, h, { fit: "fill" }).greyscale().raw().toBuffer();
  let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0, lap = 0, lsum = 0, clip = 0, bgN = 0, bgEdge = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const lp = Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]);
    if (a[i] >= 200) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      n++; lap += lp; lsum += g[i]; if (g[i] >= 250) clip++;
    } else if (a[i] < 20) { bgN++; if (lp > 40) bgEdge++; }
  }
  const productPx = x1 >= x0 ? Math.round(Math.min(x1 - x0 + 1, y1 - y0 + 1) / k) : 0;
  // sharpness: mean Laplacian on the product at a normalised size (a soft, enlarged or shaken photo has little)
  const sharpness = Math.round(Math.min(1, (n ? lap / n : 0) / 40) * 1000) / 1000;
  const mean = n ? lsum / n / 255 : 0.5;
  const exposure = n && clip / n > 0.18 ? "bright" : mean < 0.16 ? "dark" : "ok";
  const clutter = Math.round((bgN ? Math.min(1, (bgEdge / bgN) * 4) : 0) * 1000) / 1000;
  const base = { productPx, sharpness, exposure, clutter } as const;
  return { ...base, ...photoIssues(base, view) };
}
