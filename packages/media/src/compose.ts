/* The image engine's pixel work (A7, specs/ai/architecture.md §21), with sharp. Pure functions over buffers: no
   storage, no network, no AI. The AI layer (packages/ai/src/images.ts) decides what to make; this draws it.

   The hard rule: the product's pixels are the real photo. A cut-out is the photo's own pixels with the background
   removal service's mask as transparency (where the mask is fully opaque, the RGB is the photo's, untouched; only the
   soft edge may use the service's cleaned edge colour). The composer pastes it on the scene unchanged (only scaled),
   draws the shadow *under* it and every overlay *outside* it, and checks the result pixel by pixel. */
import sharp, { type OverlayOptions, type Sharp } from "sharp";
import { fitInBox, jpegLimits, overlaps, pixelVerdict, sceneCrop, type Box, type EdgeContact, type ImageCheck, type Layout } from "@contentbee/shared/rules/images";

export type Raw = { data: Buffer; width: number; height: number; channels: number };

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

async function rawOf(input: Buffer, channels: 3 | 4): Promise<Raw> {
  const p = sharp(input, { failOn: "error" });
  const { data, info } = await (channels === 4 ? p.ensureAlpha() : p.removeAlpha()).raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/* =====================================================================================
   Cut-outs
   ===================================================================================== */

/** The photo as the engine uses it: upright (stored photos already are), at most `maxEdge` on the long side, JPEG.
 *  The cut-out service gets this exact file, so its mask lines up with these pixels. */
export async function photoForCutout(photo: Buffer, maxEdge = 2048): Promise<{ jpeg: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(photo, { failOn: "error" }).rotate().resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer({ resolveWithObject: true });
  return { jpeg: data, width: info.width, height: info.height };
}

export type Cutout = {
  png: Buffer;
  width: number;
  height: number;
  /** Share of the photo the product covers. */
  coverage: number;
  /** How much of each photo edge the cut-out touches (a product cut off by the frame, or a prop that leaves it). */
  edges: EdgeContact;
};

/** The size the engine works at for a photo of this size (photoForCutout's rule: at most `maxEdge` on the long side,
 *  never enlarged), so a stored photo's size gives the cut-out's frame without decoding it. */
export function cutoutSpace(width: number, height: number, maxEdge = 2048): { width: number; height: number } {
  const s = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)) };
}

/** Shares of each photo edge where a cut-out (cropped from a photo of `photo`'s size) is solid (alpha ≥ 128). A cut-out is
 *  cropped with a transparent margin unless the product reaches the photo's edge, so its own border rows tell. */
export async function edgeContact(cutoutPng: Buffer, photo: { width: number; height: number }): Promise<EdgeContact> {
  const { data, info } = await sharp(cutoutPng, { failOn: "error" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, c = info.channels;
  const solid = (x: number, y: number) => data[(y * w + x) * c + 3] >= 128;
  let top = 0, bottom = 0, left = 0, right = 0;
  for (let x = 0; x < w; x++) { if (solid(x, 0)) top++; if (solid(x, h - 1)) bottom++; }
  for (let y = 0; y < h; y++) { if (solid(0, y)) left++; if (solid(w - 1, y)) right++; }
  const r = (n: number, of: number) => Math.round((n / Math.max(1, of)) * 10000) / 10000;
  // a side counts only when the crop reached the photo's own edge there (otherwise the margin is transparent anyway)
  return { top: r(top, photo.width), bottom: r(bottom, photo.width), left: r(left, photo.height), right: r(right, photo.height) };
}

/** A cut-out from the photo and a mask: the mask's alpha (or its grey level) becomes the transparency; fully opaque
 *  pixels keep the photo's own RGB. `serviceRgb`: soft edge pixels may take the service's cleaned edge colour. The result
 *  is cropped to the product (plus a small margin). Throws when the mask holds nothing usable. */
export async function cutoutFromMask(photo: Buffer, mask: Buffer, o: { serviceRgb?: boolean } = {}): Promise<Cutout> {
  const ph = await rawOf(photo, 3);
  const mm = await sharp(mask, { failOn: "error" }).metadata();
  const maskSharp = () => sharp(mask, { failOn: "error" }).resize(ph.width, ph.height, { fit: "fill" });
  const alpha = await oneChannel(maskSharp(), mm.hasAlpha ? 3 : 0, ph.width * ph.height);
  const edge = o.serviceRgb && mm.hasAlpha ? (await maskSharp().removeAlpha().raw().toBuffer()) : null;
  const n = ph.width * ph.height;
  // (A8.5) the mask is cleaned before anything else: a solid inside, holes filled, only the outer edge soft, so the
  // sandbox watermark (and glass the service made see-through) never shows the photo's background in a composite
  const cleaned = await cleanAlpha(alpha, ph.width, ph.height, ph.data);
  cleaned.copy(alpha);
  const rim = edge ? rimOf(alpha, ph.width, ph.height, 2) : null;
  let minX = ph.width, minY = ph.height, maxX = -1, maxY = -1, solid = 0;
  for (let i = 0; i < n; i++) {
    if (alpha[i] > 8) {
      const x = i % ph.width, y = (i / ph.width) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (alpha[i] >= 250) solid++;
  }
  const coverage = solid / n;
  if (maxX < 0 || coverage < 0.004) throw new CutoutEmpty("The background removal found no product in this photo.");
  const pad = Math.round(Math.max(ph.width, ph.height) * 0.01);
  const x0 = Math.max(0, minX - pad), y0 = Math.max(0, minY - pad), x1 = Math.min(ph.width - 1, maxX + pad), y1 = Math.min(ph.height - 1, maxY + pad);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y + y0) * ph.width + (x + x0);
      const di = (y * w + x) * 4;
      const a = alpha[si];
      // the service's cleaned colour only on the outer rim (old background showing through a soft edge); everywhere
      // else, glass and shadows inside the product included, the photo's own pixels
      const rgb = a < 250 && edge && rim![si] ? edge : ph.data;
      out[di] = rgb[si * 3];
      out[di + 1] = rgb[si * 3 + 1];
      out[di + 2] = rgb[si * 3 + 2];
      out[di + 3] = a;
    }
  }
  const png = await sharp(out, { raw: { width: w, height: h, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
  let top = 0, bottom = 0, left = 0, right = 0;
  for (let x = 0; x < ph.width; x++) { if (alpha[x] >= 128) top++; if (alpha[(ph.height - 1) * ph.width + x] >= 128) bottom++; }
  for (let y = 0; y < ph.height; y++) { if (alpha[y * ph.width] >= 128) left++; if (alpha[y * ph.width + ph.width - 1] >= 128) right++; }
  const r = (k: number, of: number) => Math.round((k / of) * 10000) / 10000;
  return { png, width: w, height: h, coverage, edges: { top: r(top, ph.width), bottom: r(bottom, ph.width), left: r(left, ph.height), right: r(right, ph.height) } };
}

/* ---------- (A8.5) mask cleaning ---------- */

/** Grows a 0/1 mask by `r` px (a square), in two passes per axis (linear time). */
function dilate01(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const t = new Uint8Array(w * h), o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) { if (m[y * w + x]) last = x; if (x - last <= r) t[y * w + x] = 1; }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (m[y * w + x]) last = x; if (last - x <= r) t[y * w + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) { if (t[y * w + x]) last = y; if (y - last <= r) o[y * w + x] = 1; }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (t[y * w + x]) last = y; if (last - y <= r) o[y * w + x] = 1; }
  }
  return o;
}
const invert01 = (m: Uint8Array) => m.map((v) => (v ? 0 : 1));
const erode01 = (m: Uint8Array, w: number, h: number, r: number) => invert01(dilate01(invert01(m), w, h, r));

/** Connected parts of a 0/1 mask (4-neighbours): labels and sizes. */
function parts01(m: Uint8Array, w: number, h: number, on: 0 | 1): { label: Int32Array; sizes: number[] } {
  const label = new Int32Array(w * h).fill(-1);
  const q = new Int32Array(w * h);
  const sizes: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (m[i] !== on || label[i] >= 0) continue;
    const id = sizes.length;
    let head = 0, tail = 0, n = 0;
    q[tail++] = i;
    label[i] = id;
    while (head < tail) {
      const j = q[head++];
      n++;
      const x = j % w;
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j >= w ? j - w : -1, j + w < w * h ? j + w : -1]) {
        if (k >= 0 && m[k] === on && label[k] < 0) { label[k] = id; q[tail++] = k; }
      }
    }
    sizes.push(n);
  }
  return { label, sizes };
}

/** (A8.5) A cut-out mask made clean before anything else uses it (the owner's request: the sandbox watermark must
 *  never show): binarised at 96/255 (glass edges sit near half; lower lets watermark letters in), only the product's own parts kept (the largest, and any at least a tenth of it, e.g.
 *  a pair), a closing (≈0.7 % of the size) that fills the bites a watermark leaves in the outline, every enclosed hole
 *  filled unless it is a real gap (a large hole that the raw mask also left nearly empty, like the inside of a handle),
 *  then only the OUTER edge feathered (about a pixel). The inside is fully solid, so the photo's own pixels show there. */
export async function cleanAlpha(raw: Buffer, w: number, h: number, rgb?: Buffer | null): Promise<Buffer> {
  const n = w * h;
  let m: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = raw[i] >= 96 ? 1 : 0;
  // the product's own parts
  const fg = parts01(m, w, h, 1);
  const biggest = Math.max(0, ...fg.sizes);
  if (!biggest) return Buffer.alloc(n);
  for (let i = 0; i < n; i++) if (m[i] && fg.sizes[fg.label[i]] < biggest * 0.1) m[i] = 0;
  // closing (a square element keeps straight edges and corners)
  const r = Math.max(3, Math.round(Math.max(w, h) * 0.007));
  m = erode01(dilate01(m, w, h, r), w, h, r);
  // a wider closing only where the raw mask is partly opaque: a sandbox watermark's letters cut bites of ~3 % of the
  // size into the outline but leave some alpha there; real background between parts (leaves, laces) is near zero
  const r2 = Math.max(r + 2, Math.round(Math.max(w, h) * 0.03));
  const wide = erode01(dilate01(m, w, h, r2), w, h, r2);
  for (let i = 0; i < n; i++) if (wide[i] && !m[i] && raw[i] >= 24) m[i] = 1;
  // holes: background parts that don't touch the border
  const bg = parts01(m, w, h, 0);
  const border = new Set<number>();
  for (let x = 0; x < w; x++) { border.add(bg.label[x]); border.add(bg.label[(h - 1) * w + x]); }
  for (let y = 0; y < h; y++) { border.add(bg.label[y * w]); border.add(bg.label[y * w + w - 1]); }
  const area = m.reduce((t, v) => t + v, 0);
  const sum = new Float64Array(bg.sizes.length);
  for (let i = 0; i < n; i++) if (!m[i]) sum[bg.label[i]] += raw[i];
  for (let i = 0; i < n; i++) {
    if (m[i]) continue;
    const id = bg.label[i];
    if (border.has(id)) continue;
    const small = bg.sizes[id] < area * 0.005;
    const seeThrough = sum[id] / bg.sizes[id] >= 100; // glass or a watermark, not empty background
    if (small || seeThrough) m[i] = 1;
  }
  // (A8.5 review) background left on the product's edge (the velvet by a pendant's bail): edge pixels whose colour is
  // the photo's background and not the product's own are dropped, then any piece cut off by that
  if (rgb) m = dropBackgroundEdge(m, w, h, rgb);
  // (A7.5 browser test) slivers of the surface kept at the product's base (a water splash by a watch)
  if (rgb) m = dropBaseSlivers(m, w, h, rgb);
  // (A7.5 re-test) thin spurs joined to the base (a water-splash fin, a thin line of the surface beside the case):
  // whatever their colour, they are not the product
  m = dropBaseSpurs(m, w, h).mask;
  // (A8.5 review) a smooth contour where the product is thick (watermark letters leave stair steps on glass edges);
  // thin parts (a chain, a glasses arm) keep their exact outline
  // (A7.5 re-test) every product at the share glass had (1.2 %): an opaque rim smoothed at 0.9 % kept stair steps
  m = await smoothContour(m, w, h, 0.012);
  // (A7.5 browser test) no stray piece survives: parts under 0.5 % of the product's area go (smoothing can split one off)
  {
    const fg2 = parts01(m, w, h, 1);
    const total = fg2.sizes.reduce((t, v) => t + v, 0);
    for (let i = 0; i < n; i++) if (m[i] && fg2.sizes[fg2.label[i]] < total * 0.005) m[i] = 0;
  }
  // the edge anti-aliased below a pixel (A7.5 browser test: a stepped outline read as jagged): the smoothed binary
  // outline blurred a little, its value is the alpha within 2 px of the edge; the inside stays fully solid
  const bin = Buffer.alloc(n);
  for (let i = 0; i < n; i++) bin[i] = m[i] ? 255 : 0;
  const blurred = await oneChannel(sharp(bin, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(1.1, Math.max(w, h) / 1000)), 0, n);
  const core = erode01(m, w, h, 2);
  const near = dilate01(m, w, h, 2);
  const out = Buffer.alloc(n);
  for (let i = 0; i < n; i++) out[i] = core[i] ? 255 : near[i] ? clamp255((blurred[i] - 128) * 1.3 + 128) : 0;
  return out;
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/** (A7.5 browser test) Slivers at the product's base that are the surface, not the product (a water splash or a wet
 *  line by a watch): the protrusions an opening of ~2 % of the size removes, kept only if they reach the bottom 15 % of
 *  the product, are strip-like (no wider than the opening) and have the colour of the photo's background around the
 *  product; anything left cut off from the body goes with them. A thin part of the product itself (a strap, a sole,
 *  a stem) differs from the background and stays. */
export function dropBaseSlivers(m: Uint8Array, w: number, h: number, rgb: Buffer): Uint8Array {
  const n = w * h;
  let area = 0, y0 = h, y1 = -1;
  for (let i = 0; i < n; i++) if (m[i]) { area++; const y = (i / w) | 0; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (!area) return m;
  const R = Math.max(3, Math.round(Math.max(w, h) * 0.02));
  const opened = dilate01(erode01(m, w, h, R), w, h, R);
  const rem = new Uint8Array(n);
  for (let i = 0; i < n; i++) rem[i] = m[i] && !opened[i] ? 1 : 0;
  const p = parts01(rem, w, h, 1);
  if (!p.sizes.length) return m;
  // the background's colour: the ring just outside the product
  const ring = dilate01(m, w, h, R);
  let br = 0, bg = 0, bb = 0, bk = 0;
  for (let i = 0; i < n; i += 2) if (ring[i] && !m[i]) { br += rgb[i * 3]; bg += rgb[i * 3 + 1]; bb += rgb[i * 3 + 2]; bk++; }
  if (!bk) return m;
  br /= bk; bg /= bk; bb /= bk;
  const K = p.sizes.length;
  const st = Array.from({ length: K }, () => ({ x0: w, x1: -1, y0: h, y1: -1, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < n; i++) {
    const k = p.label[i];
    if (k < 0) continue;
    const x = i % w, y = (i / w) | 0, t = st[k];
    if (x < t.x0) t.x0 = x; if (x > t.x1) t.x1 = x; if (y < t.y0) t.y0 = y; if (y > t.y1) t.y1 = y;
    t.r += rgb[i * 3]; t.g += rgb[i * 3 + 1]; t.b += rgb[i * 3 + 2];
  }
  // the body's own colour near each sliver: the deep core (eroded by R) in a window 3R around the sliver's box
  const core = erode01(m, w, h, R);
  const W1 = w + 1, sat = [new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1))];
  for (let y = 0; y < h; y++) {
    const rs = [0, 0, 0, 0];
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (core[i]) { rs[0] += rgb[i * 3]; rs[1] += rgb[i * 3 + 1]; rs[2] += rgb[i * 3 + 2]; rs[3]++; }
      for (let c = 0; c < 4; c++) sat[c][(y + 1) * W1 + x + 1] = sat[c][y * W1 + x + 1] + rs[c];
    }
  }
  const boxSum = (c: number, xa: number, ya: number, xb: number, yb: number) =>
    sat[c][(yb + 1) * W1 + xb + 1] - sat[c][ya * W1 + xb + 1] - sat[c][(yb + 1) * W1 + xa] + sat[c][ya * W1 + xa];
  const base = y1 - (y1 - y0) * 0.15;
  const drop = new Uint8Array(K);
  let any = false;
  for (let k = 0; k < K; k++) {
    const t = st[k], size = p.sizes[k];
    if (size < area * 0.0005 || t.y1 < base) continue;
    const strip = size <= ((t.x1 - t.x0 + 1) + (t.y1 - t.y0 + 1)) * R * 1.5;
    const mr = t.r / size, mg = t.g / size, mb = t.b / size;
    const d = Math.hypot(mr - br, mg - bg, mb - bb);
    // the background's colour, and clearly not the colour of the body beside it (a dark rim of brass on dark wood stays)
    const xa = Math.max(0, t.x0 - 3 * R), ya = Math.max(0, t.y0 - 3 * R), xb = Math.min(w - 1, t.x1 + 3 * R), yb = Math.min(h - 1, t.y1 + 3 * R);
    const nk = boxSum(3, xa, ya, xb, yb);
    const dBody = nk ? Math.hypot(mr - boxSum(0, xa, ya, xb, yb) / nk, mg - boxSum(1, xa, ya, xb, yb) / nk, mb - boxSum(2, xa, ya, xb, yb) / nk) : Infinity;
    if (strip && d < 40 && dBody > Math.max(60, d * 3)) { drop[k] = 1; any = true; }
  }
  if (!any) return m;
  const out = Uint8Array.from(m);
  for (let i = 0; i < n; i++) if (p.label[i] >= 0 && drop[p.label[i]]) out[i] = 0;
  // pieces cut off from the body by that
  const fg = parts01(out, w, h, 1);
  const big = Math.max(0, ...fg.sizes);
  for (let i = 0; i < n; i++) if (out[i] && fg.sizes[fg.label[i]] < big * 0.1) out[i] = 0;
  return out;
}

/** (A7.5 re-test) Thin spurs joined to the product's base: an opening (a disc of radius 2.5 % of the product's width)
 *  of the mask; what it removes in the lower 60 % of the product and reaching its base line, thin (its area ≤ its length × 2.4 R) and long
 *  (≥ 2 R), and mostly outside the opened body's own span on its rows (it sticks out of the product; a lug or a strap
 *  inside the outline stays) is a spur. Returns the mask without them and their share of the area (the QA measure). */
export function dropBaseSpurs(m: Uint8Array, w: number, h: number): { mask: Uint8Array; share: number } {
  const n = w * h;
  let area = 0, x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let i = 0; i < n; i++) if (m[i]) { area++; const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (!area) return { mask: m, share: 0 };
  const R = Math.max(2, Math.round((x1 - x0 + 1) * 0.025));
  const opened = dilate01(erode01(m, w, h, R), w, h, R);
  // the opened body's span per row
  const rowL = new Int32Array(h).fill(w), rowR = new Int32Array(h).fill(-1);
  for (let i = 0; i < n; i++) if (opened[i]) { const x = i % w, y = (i / w) | 0; if (x < rowL[y]) rowL[y] = x; if (x > rowR[y]) rowR[y] = x; }
  const rem = new Uint8Array(n);
  for (let i = 0; i < n; i++) rem[i] = m[i] && !opened[i] ? 1 : 0;
  const p = parts01(rem, w, h, 1);
  const K = p.sizes.length;
  if (!K) return { mask: m, share: 0 };
  const st = Array.from({ length: K }, () => ({ x0: w, x1: -1, y0: h, y1: -1, out: 0 }));
  for (let i = 0; i < n; i++) {
    const k = p.label[i];
    if (k < 0) continue;
    const x = i % w, y = (i / w) | 0, t = st[k];
    if (x < t.x0) t.x0 = x; if (x > t.x1) t.x1 = x; if (y < t.y0) t.y0 = y; if (y > t.y1) t.y1 = y;
    if (x < rowL[y] - 1 || x > rowR[y] + 1) t.out++;
  }
  const drop = new Uint8Array(K);
  let dropped = 0;
  for (let k = 0; k < K; k++) {
    const t = st[k], size = p.sizes[k];
    // (at the base line itself: a handle or a thin part higher up is the product's own)
    if (size < 4 || t.y0 < y0 + (y1 - y0) * 0.4 || t.y1 < y1 - (y1 - y0) * 0.06) continue;
    const len = Math.max(t.x1 - t.x0 + 1, t.y1 - t.y0 + 1);
    if (len >= 2 * R && size <= len * 2.4 * R && t.out >= size * 0.6) { drop[k] = 1; dropped += size; }
  }
  if (!dropped) return { mask: m, share: 0 };
  const out = Uint8Array.from(m);
  for (let i = 0; i < n; i++) if (p.label[i] >= 0 && drop[p.label[i]]) out[i] = 0;
  const fg = parts01(out, w, h, 1);
  const big = Math.max(0, ...fg.sizes);
  for (let i = 0; i < n; i++) if (out[i] && fg.sizes[fg.label[i]] < big * 0.1) out[i] = 0;
  return { mask: out, share: dropped / area };
}

/** Edge pixels (within ~0.8 % of the size of the outline) whose colour is near the photo's background (the ring just
 *  outside the mask), no brighter than it, on a dark background, and clearly not near the product's inside colour are
 *  background; pieces under 10 % of the
 *  largest part go with them. A product the colour of its background keeps every pixel (no margin between them). */
function dropBackgroundEdge(m: Uint8Array, w: number, h: number, rgb: Buffer): Uint8Array {
  const n = w * h;
  const band = Math.max(2, Math.round(Math.max(w, h) * 0.008));
  const outer = dilate01(m, w, h, band * 2), inner = erode01(m, w, h, band * 2);
  const mean = (pick: (i: number) => boolean) => {
    let r = 0, g = 0, b = 0, k = 0;
    for (let i = 0; i < n; i += 2) if (pick(i)) { r += rgb[i * 3]; g += rgb[i * 3 + 1]; b += rgb[i * 3 + 2]; k++; }
    return k ? [r / k, g / k, b / k] : null;
  };
  const bg = mean((i) => !!outer[i] && !m[i]);
  const core = mean((i) => !!inner[i]);
  if (!bg || !core) return m;
  const d = (i: number, c: number[]) => Math.hypot(rgb[i * 3] - c[0], rgb[i * 3 + 1] - c[1], rgb[i * 3 + 2] - c[2]);
  if (Math.hypot(bg[0] - core[0], bg[1] - core[1], bg[2] - core[2]) < 40) return m;
  // only on a dark background, and only pixels no brighter than it: on a light one, clear glass and pale edges look
  // like the background and must stay (tested on the perfumes, the candle's handle, the pendant)
  const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const bgL = lum(bg[0], bg[1], bg[2]);
  if (bgL > 70) return m;
  const edge = erode01(m, w, h, band);
  const out = Uint8Array.from(m);
  let dropped = 0;
  for (let i = 0; i < n; i++) {
    if (!m[i] || edge[i]) continue;
    const db = d(i, bg);
    if (db < 16 && lum(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) < bgL + 3 && d(i, core) > db * 2.5) { out[i] = 0; dropped++; }
  }
  if (!dropped) return m;
  const fg = parts01(out, w, h, 1);
  const biggest = Math.max(0, ...fg.sizes);
  for (let i = 0; i < n; i++) if (out[i] && fg.sizes[fg.label[i]] < biggest * 0.1) out[i] = 0;
  return out;
}

/** The outline smoothed (a blur of the mask cut at half) only near the product's thick body, so stair steps and small
 *  bites go and thin parts stay exactly as the service drew them. */
async function smoothContour(m: Uint8Array, w: number, h: number, share = 0.006): Promise<Uint8Array> {
  const n = w * h;
  const sigma = Math.max(1.5, Math.max(w, h) * share);
  const r = Math.max(2, Math.round(sigma * 2));
  // the thick body: what survives an erosion by 2σ, grown back by 3σ
  const thick = dilate01(erode01(m, w, h, r), w, h, Math.round(r * 1.5));
  const bin = Buffer.alloc(n);
  for (let i = 0; i < n; i++) bin[i] = m[i] ? 255 : 0;
  const blurred = await oneChannel(sharp(bin, { raw: { width: w, height: h, channels: 1 } }).blur(sigma), 0, n);
  const out = Uint8Array.from(m);
  // fill what the blur says is inside; drop only clear teeth (a thin handle or rim near the body blurs to ~40 %, kept)
  for (let i = 0; i < n; i++) if (thick[i]) out[i] = blurred[i] >= 128 ? 1 : blurred[i] < 70 ? 0 : out[i];
  return out;
}

/** Pixels within `r` of a fully transparent one (the outer rim of the cut-out). */
function rimOf(alpha: Buffer, w: number, h: number, r: number): Uint8Array {
  const rim = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (alpha[y * w + x] > 8) continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && yy < h && xx >= 0 && xx < w) rim[yy * w + xx] = 1;
    }
  }
  return rim;
}

/** One channel of an image as one byte per pixel (read by the output's own stride: sharp may hand back sRGB). */
async function oneChannel(img: Sharp, channel: number, pixels: number): Promise<Buffer> {
  const { data, info } = await (channel === 3 ? img.ensureAlpha() : img).raw().toBuffer({ resolveWithObject: true });
  const c = Math.min(channel, info.channels - 1);
  const out = Buffer.alloc(pixels);
  for (let i = 0; i < pixels; i++) out[i] = data[i * info.channels + c];
  return out;
}

export class CutoutEmpty extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CutoutEmpty";
  }
}

/** A mask without any service: pixels that differ clearly from the photo's border colour are the product. Used by the
 *  fake cut-out in tests and the e2e server (good on plain studio photos, poor on busy ones; never in production). */
export async function borderMask(photo: Buffer): Promise<Buffer> {
  const r = await rawOf(photo, 3);
  const { width: w, height: h, data } = r;
  let sr = 0, sg = 0, sb = 0, k = 0;
  const add = (i: number) => { sr += data[i * 3]; sg += data[i * 3 + 1]; sb += data[i * 3 + 2]; k++; };
  for (let x = 0; x < w; x++) { add(x); add((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { add(y * w); add(y * w + w - 1); }
  const bg = [sr / k, sg / k, sb / k];
  const m = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) {
    const d = Math.abs(data[i * 3] - bg[0]) + Math.abs(data[i * 3 + 1] - bg[1]) + Math.abs(data[i * 3 + 2] - bg[2]);
    m[i] = d > 60 ? 255 : d > 36 ? Math.round(((d - 36) / 24) * 255) : 0;
  }
  // a slight blur, then hard again: removes specks and fills pin holes
  // (sharp turns a blurred one-channel image into sRGB: take one channel back by the output's own stride)
  const b = await sharp(m, { raw: { width: w, height: h, channels: 1 } }).blur(1.2).raw().toBuffer({ resolveWithObject: true });
  const soft = Buffer.alloc(w * h);
  for (let i = 0; i < soft.length; i++) {
    const v = b.data[i * b.info.channels];
    soft[i] = v > 200 ? 255 : v < 40 ? 0 : v;
  }
  return sharp(soft, { raw: { width: w, height: h, channels: 1 } }).toColourspace("b-w").png().toBuffer();
}

/* =====================================================================================
   Library scenes (procedural): gradients, soft studio sweeps, simple surfaces with light
   ===================================================================================== */

export type SceneDraw = {
  kind: "sweep" | "surface" | "gradient" | "spot";
  /** Wall colours, top to the horizon. */
  wall: [string, string];
  /** Floor colours, horizon to the bottom. */
  floor: [string, string];
  /** Where the light comes from (shares of the width and height) and how strong (0–1). */
  light: { x: number; y: number; strength: number };
  /** Share of the height where the floor starts. */
  horizon: number;
  /** Film grain 0–1 (a touch of texture so flat colour doesn't look digital). */
  grain: number;
};

/** Draws a scene at an exact size (so every ratio gets its own composition, not a crop). Deterministic. */
export async function drawScene(d: SceneDraw, width: number, height: number): Promise<Buffer> {
  const hy = Math.round(height * d.horizon);
  const lx = Math.round(width * d.light.x), ly = Math.round(height * d.light.y);
  const r = Math.round(Math.max(width, height) * 0.85);
  const band = d.kind === "sweep" ? Math.round(height * 0.12) : d.kind === "gradient" ? height : 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs>
  <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${d.wall[0]}"/><stop offset="1" stop-color="${d.wall[1]}"/></linearGradient>
  <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${d.floor[0]}"/><stop offset="1" stop-color="${d.floor[1]}"/></linearGradient>
  <linearGradient id="blend" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${d.wall[1]}" stop-opacity="0"/><stop offset="0.5" stop-color="${d.floor[0]}" stop-opacity="0.7"/><stop offset="1" stop-color="${d.floor[0]}" stop-opacity="1"/></linearGradient>
  <radialGradient id="light" cx="${lx}" cy="${ly}" r="${r}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffffff" stop-opacity="${clamp(d.light.strength, 0, 1) * 0.55}"/><stop offset="0.6" stop-color="#ffffff" stop-opacity="${clamp(d.light.strength, 0, 1) * 0.12}"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
  <radialGradient id="vig" cx="${width / 2}" cy="${height / 2}" r="${Math.round(Math.hypot(width, height) * 0.62)}" gradientUnits="userSpaceOnUse"><stop offset="0.55" stop-color="#000000" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity="0.22"/></radialGradient>
  <radialGradient id="pool" cx="${width / 2}" cy="${Math.round(hy + (height - hy) * 0.45)}" r="${Math.round(width * 0.5)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffffff" stop-opacity="${d.kind === "spot" ? 0.35 : 0.12}"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
</defs>
<rect width="${width}" height="${height}" fill="url(#wall)"/>
${d.kind === "gradient" ? "" : `<rect y="${hy}" width="${width}" height="${height - hy}" fill="url(#floor)"/>`}
${d.kind === "sweep" ? `<rect y="${hy - band}" width="${width}" height="${band * 2}" fill="url(#blend)"/>` : ""}
${d.kind === "surface" ? `<rect y="${hy}" width="${width}" height="${Math.max(2, Math.round(height * 0.004))}" fill="#ffffff" fill-opacity="0.35"/><rect y="${hy + Math.max(2, Math.round(height * 0.004))}" width="${width}" height="${Math.round(height * 0.02)}" fill="#000000" fill-opacity="0.06"/>` : ""}
<rect width="${width}" height="${height}" fill="url(#pool)"/>
<rect width="${width}" height="${height}" fill="url(#light)"/>
<rect width="${width}" height="${height}" fill="url(#vig)"/>
</svg>`;
  const base = sharp(Buffer.from(svg)).removeAlpha();
  if (d.grain <= 0) return base.png().toBuffer();
  const noise = await sharp({ create: { width, height, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 40 } } }).greyscale().raw().toBuffer();
  const g = Buffer.alloc(width * height * 4);
  const a = Math.round(clamp(d.grain, 0, 1) * 28);
  for (let i = 0; i < width * height; i++) {
    g[i * 4] = g[i * 4 + 1] = g[i * 4 + 2] = noise[i];
    g[i * 4 + 3] = a;
  }
  return base.composite([{ input: g, raw: { width, height, channels: 4 }, blend: "soft-light" }]).png().toBuffer();
}

/** How a scene photo is placed: its surface band (shares of its height) and where the product's floor line is in the
 *  output, and a seed that varies zoom and position (rules/images.ts sceneCrop). */
export type ScenePlace = { surface?: [number, number] | null; floorY: number; seed: number };

/** A scene from any image (a library file or an AI scene): cover-cropped to the size (centred, or placed so the
 *  product's floor line lands on the scene's surface). */
export async function fitScene(scene: Buffer, width: number, height: number, place?: ScenePlace): Promise<Buffer> {
  if (!place) return sharp(scene, { failOn: "error" }).resize(width, height, { fit: "cover", position: "centre" }).removeAlpha().png().toBuffer();
  const meta = await sharp(scene, { failOn: "error" }).metadata();
  if (!meta.width || !meta.height) return fitScene(scene, width, height);
  const c = sceneCrop({ width: meta.width, height: meta.height }, { width, height }, place);
  return sharp(scene, { failOn: "error" }).resize(c.width, c.height, { fit: "fill" }).extract({ left: c.left, top: c.top, width, height }).removeAlpha().png().toBuffer();
}

/* =====================================================================================
   Overlays: logo, headline, price (exact, from the brand kit; never drawn by a model)
   ===================================================================================== */

export type TextStyle = { font: string; rtl?: boolean };
export type Overlays = {
  headline?: { text: string; style: TextStyle } | null;
  price?: { text: string; style: TextStyle; color: string } | null;
  logo?: { png: Buffer } | { initials: string; color: string; style: TextStyle } | null;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function rgbOf(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x333333;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const lum = ([r, g, b]: [number, number, number]) => {
  const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
export const contrast = (a: [number, number, number], b: [number, number, number]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/** The mean colour of a region of a raw RGB image. */
function meanColour(img: Raw, box: Box): [number, number, number] {
  let r = 0, g = 0, b = 0, k = 0;
  const x1 = Math.min(img.width, box.x + box.w), y1 = Math.min(img.height, box.y + box.h);
  for (let y = Math.max(0, box.y); y < y1; y += 2) for (let x = Math.max(0, box.x); x < x1; x += 2) {
    const i = (y * img.width + x) * img.channels;
    r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; k++;
  }
  return k ? [r / k, g / k, b / k] : [255, 255, 255];
}

/** How busy a region is: the standard deviation of its luminance (0–1). Leaves, knit fabric and bokeh are busy even
 *  when their mean colour contrasts well with the ink. */
function busyness(img: Raw, box: Box): number {
  let sum = 0, sq = 0, k = 0;
  const x1 = Math.min(img.width, box.x + box.w), y1 = Math.min(img.height, box.y + box.h);
  for (let y = Math.max(0, box.y); y < y1; y += 2) for (let x = Math.max(0, box.x); x < x1; x += 2) {
    const i = (y * img.width + x) * img.channels;
    const l = (0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]) / 255;
    sum += l; sq += l * l; k++;
  }
  if (!k) return 0;
  const m = sum / k;
  return Math.sqrt(Math.max(0, sq / k - m * m));
}

/** Text fitted into a box (Pango shapes every script; right-to-left text is aligned right). */
async function textImage(text: string, box: Box, style: TextStyle, colour: string, weight = "Bold"): Promise<{ png: Buffer; width: number; height: number }> {
  const { data, info } = await sharp({
    text: { text: `<span foreground="${colour}">${esc(text)}</span>`, font: `${style.font} ${weight}`, width: Math.max(8, box.w), height: Math.max(8, box.h), align: style.rtl ? "right" : "left", rgba: true, wrap: "word" },
  }).png().toBuffer({ resolveWithObject: true });
  return { png: data, width: info.width, height: info.height };
}

type Layer = OverlayOptions;
export type OverlayReport = { boxes: Box[]; minContrast: number | null };

/** Draws the overlays for a layout on a base image (raw RGB, used to pick text colours that read). Returns the layers
 *  and where they went (code checks none touches the product). */
async function overlayLayers(base: Raw, layout: Layout, o: Overlays, brand: string): Promise<{ layers: Layer[]; report: OverlayReport }> {
  const layers: Layer[] = [];
  const boxes: Box[] = [];
  let minContrast: number | null = null;
  const note = (c: number) => { minContrast = minContrast == null ? c : Math.min(minContrast, c); };
  if (o.logo && layout.logo) {
    const b = layout.logo;
    let png: Buffer;
    if ("png" in o.logo) png = await sharp(o.logo.png).resize(b.w, b.h, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    else {
      const [r, g, bl] = rgbOf(o.logo.color);
      const ink = contrast([r, g, bl], [255, 255, 255]) >= contrast([r, g, bl], [20, 20, 20]) ? "#ffffff" : "#141414";
      const circle = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${b.w}" height="${b.h}"><circle cx="${b.w / 2}" cy="${b.h / 2}" r="${Math.min(b.w, b.h) / 2}" fill="${o.logo.color}"/></svg>`)).png().toBuffer();
      const t = await textImage(o.logo.initials.slice(0, 3), { x: 0, y: 0, w: Math.round(b.w * 0.62), h: Math.round(b.h * 0.42) }, o.logo.style, ink);
      png = await sharp(circle).composite([{ input: t.png, left: Math.round((b.w - t.width) / 2), top: Math.round((b.h - t.height) / 2) }]).png().toBuffer();
    }
    layers.push({ input: png, left: b.x, top: b.y });
    boxes.push(b);
  }
  if (o.headline?.text.trim() && layout.headline) {
    const b = layout.headline;
    const bg = meanColour(base, b);
    const dark = contrast(bg, [20, 20, 20]) >= contrast(bg, [255, 255, 255]);
    const ink = dark ? "#141414" : "#ffffff";
    const t = await textImage(o.headline.text.trim(), b, o.headline.style, ink);
    const c = contrast(bg, dark ? [20, 20, 20] : [255, 255, 255]);
    const left = o.headline.style.rtl ? b.x + b.w - t.width : b.x;
    // a panel when the ink doesn't contrast enough, or the background behind the words is busy (A7 browser test)
    if (c < 4.5 || busyness(base, b) > 0.09) {
      // a soft panel behind the words so they read on a busy scene
      const pw = t.width + 24, ph = t.height + 16;
      const panel = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}"><rect width="${pw}" height="${ph}" rx="${Math.round(ph / 4)}" fill="${dark ? "#ffffff" : "#000000"}" fill-opacity="0.55"/></svg>`);
      layers.push({ input: panel, left: Math.max(0, left - 12), top: Math.max(0, b.y - 8) });
      boxes.push({ x: Math.max(0, left - 12), y: Math.max(0, b.y - 8), w: pw, h: ph });
      note(Math.max(c, 4.5));
    } else note(c);
    layers.push({ input: t.png, left, top: b.y });
    boxes.push({ x: left, y: b.y, w: t.width, h: t.height });
  }
  if (o.price?.text.trim() && layout.price) {
    const b = layout.price;
    const fill = o.price.color || brand;
    const [r, g, bl] = rgbOf(fill);
    const ink = contrast([r, g, bl], [255, 255, 255]) >= contrast([r, g, bl], [20, 20, 20]) ? "#ffffff" : "#141414";
    note(contrast([r, g, bl], ink === "#ffffff" ? [255, 255, 255] : [20, 20, 20]));
    const t = await textImage(o.price.text.trim(), { x: 0, y: 0, w: Math.round(b.w * 0.5), h: Math.round(b.h * 0.62) }, o.price.style, ink);
    const pw = t.width + Math.round(b.h * 0.7), ph = Math.min(b.h, t.height + Math.round(b.h * 0.36));
    const pill = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}"><rect width="${pw}" height="${ph}" rx="${Math.round(ph / 2)}" fill="${fill}"/></svg>`);
    const pillPng = await sharp(pill).composite([{ input: t.png, left: Math.round((pw - t.width) / 2), top: Math.round((ph - t.height) / 2) }]).png().toBuffer();
    const left = o.price.style.rtl ? b.x + b.w - pw : b.x;
    const top = b.y + Math.round((b.h - ph) / 2);
    layers.push({ input: pillPng, left, top });
    boxes.push({ x: left, y: top, w: pw, h: ph });
  }
  return { layers, report: { boxes, minContrast } };
}

/* =====================================================================================
   Composition
   ===================================================================================== */

/** What the composer placed: the encoded image, where the product is, and the product's own pixels at that size (the
 *  reference for the check). */
export type Composed = {
  jpeg: Buffer;
  width: number;
  height: number;
  product: Box | null;
  reference: Raw | null;
  /** Before encoding, the product's opaque pixels equal the reference exactly (true) or not. */
  exact: boolean;
  overlays: OverlayReport;
};

/** Puts the overlay layers' boxes against the product: any overlap is our bug, and the image must not be used. */
function assertClear(product: Box | null, boxes: Box[]) {
  if (product && boxes.some((b) => overlaps(b, product))) throw new Error("An overlay touches the product area.");
}

/** One soft shadow shape from the product's alpha, drawn into a full-size layer (clipped at the edges). */
async function shadowLayer(alpha: Raw, canvasW: number, canvasH: number, at: { x: number; y: number; w: number; h: number }, blur: number, opacity: number): Promise<Layer> {
  const sw = Math.max(2, Math.round(at.w)), sh = Math.max(2, Math.round(at.h));
  const pad = Math.ceil(blur * 3);
  const { data, info } = await sharp(alpha.data, { raw: { width: alpha.width, height: alpha.height, channels: 1 } })
    .resize(sw, sh, { fit: "fill" })
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 1 } })
    .blur(Math.max(0.3, blur))
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(canvasW * canvasH * 4);
  const ox = Math.round(at.x) - pad, oy = Math.round(at.y) - pad;
  for (let y = 0; y < info.height; y++) {
    const cy = oy + y;
    if (cy < 0 || cy >= canvasH) continue;
    for (let x = 0; x < info.width; x++) {
      const cx = ox + x;
      if (cx < 0 || cx >= canvasW) continue;
      out[(cy * canvasW + cx) * 4 + 3] = Math.round(data[(y * info.width + x) * info.channels] * opacity);
    }
  }
  return { input: out, raw: { width: canvasW, height: canvasH, channels: 4 } };
}

/** A soft dark ellipse (the contact shadow), drawn into a full-size layer. */
function ellipseLayer(canvasW: number, canvasH: number, cx: number, cy: number, rx: number, ry: number, blur: number, opacity: number): Layer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasW}" height="${canvasH}"><defs><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${blur.toFixed(2)}"/></filter></defs><ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${Math.max(1, rx).toFixed(1)}" ry="${Math.max(0.5, ry).toFixed(1)}" fill="#000" fill-opacity="${opacity}" filter="url(#b)"/></svg>`;
  return { input: Buffer.from(svg), left: 0, top: 0 };
}

/** Where the product touches the ground: its lowest solid rows (alpha ≥ 128) and how wide they are. `bottom` is the
 *  last solid row; `x0`–`x1` the solid columns within the lowest 3% of the product's height (at least 2 rows). */
export function footprint(alpha: Raw): { bottom: number; x0: number; x1: number; top: number; left: number; right: number } | null {
  const { width: w, height: h, data } = alpha;
  let top = -1, bottom = -1, left = w, right = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[y * w + x] < 128) continue;
    if (top < 0) top = y;
    bottom = y;
    if (x < left) left = x;
    if (x > right) right = x;
  }
  if (bottom < 0) return null;
  const band = Math.max(2, Math.round((bottom - top + 1) * 0.03));
  let x0 = w, x1 = -1;
  for (let y = Math.max(top, bottom - band + 1); y <= bottom; y++) for (let x = 0; x < w; x++) if (data[y * w + x] >= 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
  return { bottom, x0, x1, top, left, right };
}

/** The cut-out without its transparent margin (the product's solid-or-soft area, alpha > 8), so the product itself stands
 *  on the floor line. The pixels are not touched, only cropped. */
async function trimCutout(cutout: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(cutout, { failOn: "error" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, c = info.channels;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * c + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0 || (x0 === 0 && y0 === 0 && x1 === w - 1 && y1 === h - 1)) return cutout;
  return sharp(cutout).extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }).png().toBuffer();
}

/** Light and colour match: the scene (never the product) takes a faint wash of the product's own average colour, and its
 *  brightness moves a little toward the product's, so the two read as one photo. */
async function matchScene(scene: Buffer, cut: Raw, width: number, height: number): Promise<Buffer> {
  let r = 0, g = 0, b = 0, k = 0;
  for (let i = 0; i < cut.width * cut.height; i += 3) {
    if (cut.data[i * 4 + 3] < 250) continue;
    r += cut.data[i * 4]; g += cut.data[i * 4 + 1]; b += cut.data[i * 4 + 2]; k++;
  }
  if (!k) return scene;
  const mean: [number, number, number] = [r / k, g / k, b / k];
  const sceneRaw = await rawOf(scene, 3);
  const sm = meanColour(sceneRaw, { x: 0, y: 0, w: width, h: height });
  const pl = (mean[0] + mean[1] + mean[2]) / 3, sl = (sm[0] + sm[1] + sm[2]) / 3;
  // at most ±8% brightness: a dark product keeps a bright scene bright enough, a light one keeps it from glaring
  const brightness = clamp(1 + ((pl - sl) / 255) * 0.15, 0.92, 1.08);
  const wash = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="rgb(${mean.map((c) => Math.round(c)).join(",")})" fill-opacity="0.07"/></svg>`);
  return sharp(scene).modulate({ brightness }).composite([{ input: wash, blend: "soft-light" }]).removeAlpha().png().toBuffer();
}

const ENCODE = { quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true } as const;

/** Where the shadows went (for tests): the contact shadow's centre line sits on the product's lowest solid row. */
export type ShadowReport = { groundY: number; contact: { cx: number; cy: number; rx: number; ry: number } };

/** The product cut-out on a scene with a contact shadow, light match and the brand overlays. The product stands with its
 *  lowest solid pixels on the layout's floor line; a tight, dark contact shadow sits exactly under those pixels and a
 *  long soft cast shadow falls away from the light. `place`: how a scene photo is cropped (its surface band). */
export async function composeScene(o: { scene: Buffer; width: number; height: number; cutout: Buffer; layout: Layout; overlays: Overlays; brand: string; lightX?: number; place?: Omit<ScenePlace, "floorY">; floor?: "make" | null; layers?: boolean }): Promise<Composed & { shadow: ShadowReport; layers?: PlateLayers }> {
  const { width, height, layout } = o;
  const trimmed = await trimCutout(o.cutout);
  const cutMeta = await sharp(trimmed).metadata();
  const placed = fitInBox(cutMeta.width!, cutMeta.height!, layout.product, 2.5);
  const reference = await rawOf(await sharp(trimmed).resize(placed.w, placed.h, { fit: "fill", kernel: "lanczos3" }).png().toBuffer(), 4);
  const alpha: Raw = { data: Buffer.alloc(placed.w * placed.h), width: placed.w, height: placed.h, channels: 1 };
  for (let i = 0; i < placed.w * placed.h; i++) alpha.data[i] = reference.data[i * 4 + 3];
  const foot = footprint(alpha);
  // the ground line: the product's lowest solid row on the canvas (the box's floor when nothing is solid)
  const groundY = placed.y + (foot ? foot.bottom + 1 : placed.h);
  let fitted = await fitScene(o.scene, width, height, o.place ? { ...o.place, floorY: groundY } : undefined);
  // (A8 fix) where the wall meets the floor: a photographed floor's back edge, a made floor's, or the ground line
  let horizon = groundY;
  if (o.floor === "make") {
    horizon = Math.round(groundY - height * MADE_FLOOR_DEPTH);
    fitted = await madeFloor(fitted, width, height, horizon);
  } else if (o.place?.surface && o.place.surface[0] > 0.05) {
    const meta = await sharp(o.scene, { failOn: "error" }).metadata();
    if (meta.width && meta.height) {
      const c = sceneCrop({ width: meta.width, height: meta.height }, { width, height }, { ...o.place, floorY: groundY });
      horizon = Math.round(clamp(o.place.surface[0] * c.height - c.top, 0, groundY));
    }
  }
  const scene = await matchScene(fitted, reference, width, height);
  const lightX = o.lightX ?? 0.3;
  const fw = foot ? Math.max(4, foot.x1 - foot.x0 + 1) : placed.w * 0.9;
  const fcx = placed.x + (foot ? (foot.x0 + foot.x1 + 1) / 2 : placed.w / 2);
  // contact shadow: a tight, dark ellipse whose centre line is the ground line, as wide as the touching pixels
  const ry = Math.max(2, Math.min(placed.h * 0.018, fw * 0.08));
  const contactShape = { cx: fcx, cy: groundY - ry * 0.15, rx: fw * 0.55, ry };
  const contact = ellipseLayer(width, height, contactShape.cx, contactShape.cy, contactShape.rx, contactShape.ry, Math.max(1.2, ry * 0.55), 0.6);
  // ambient occlusion: a wider, fainter ellipse around the base
  const ambient = ellipseLayer(width, height, fcx, groundY + ry * 0.3, Math.max(fw * 0.75, placed.w * 0.45), ry * 2.6, Math.max(3, ry * 1.6), 0.22);
  // cast shadow: the silhouette squashed flat on the ground, leaning away from the light, very soft; its bottom on the ground line
  const castH = Math.max(6, placed.h * 0.16);
  const lean = (0.5 - lightX) * placed.w * 0.45;
  const cast = await shadowLayer(alpha, width, height, { x: placed.x + lean, y: groundY - castH + castH * 0.12, w: placed.w * 1.02, h: castH }, Math.max(4, placed.w * 0.07), 0.13);
  const sceneRaw = await rawOf(scene, 3);
  const { layers, report } = await overlayLayers(sceneRaw, layout, o.overlays, o.brand);
  assertClear(placed, report.boxes);
  const product: Layer = { input: reference.data, raw: { width: placed.w, height: placed.h, channels: 4 }, left: placed.x, top: placed.y };
  const flat = await sharp(scene).composite([cast, ambient, contact, product, ...layers]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const final: Raw = { data: flat.data, width: flat.info.width, height: flat.info.height, channels: flat.info.channels };
  const exact = sameOpaque(final, reference, placed).max === 0;
  const jpeg = await sharp(final.data, { raw: { width, height, channels: 3 } }).jpeg(ENCODE).toBuffer();
  const out = { jpeg, width, height, product: placed, reference, exact, overlays: report, shadow: { groundY, contact: contactShape } };
  if (!o.layers) return out;
  // (A8 fix) the layers a video moves apart (parallax): the wall alone, and the floor with the product and its shadows
  const shadows = await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([cast, ambient, contact]).raw().toBuffer();
  const back = await sharp(scene).jpeg(ENCODE).toBuffer();
  const front = await frontLayer(final, reference, placed, shadows, horizon);
  return { ...out, layers: { back, front, horizon } };
}

/** (A8 fix) A plate in two layers: `back` (the wall, the floor and nothing on them, JPEG) and `front` (PNG with alpha:
 *  the floor from just above the horizon down, the product and its shadows; transparent above). The front's product
 *  pixels are the composed plate's own (the photo's, unchanged). */
export type PlateLayers = { back: Buffer; front: Buffer; horizon: number };

/** How far above the product's ground line a made floor meets the wall (share of the height). */
export const MADE_FLOOR_DEPTH = 0.075;

async function frontLayer(final: Raw, ref: Raw, at: Box, shadows: Buffer, horizon: number): Promise<Buffer> {
  const { width: W, height: H } = final;
  const out = Buffer.alloc(W * H * 4);
  const feather = Math.max(4, Math.round(H * 0.025));
  for (let y = 0; y < H; y++) {
    // the floor: fully in front below the horizon, fading in over `feather` rows above it
    const floorA = y >= horizon ? 255 : y >= horizon - feather ? Math.round((255 * (y - (horizon - feather))) / feather) : 0;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let a = floorA;
      const sa = Math.min(255, shadows[i * 4 + 3] * 5);
      if (sa > a) a = sa;
      const px = x - at.x, py = y - at.y;
      if (px >= 0 && py >= 0 && px < ref.width && py < ref.height) {
        const pa = ref.data[(py * ref.width + px) * 4 + 3];
        if (pa > a) a = pa;
      }
      out[i * 4] = final.data[i * final.channels];
      out[i * 4 + 1] = final.data[i * final.channels + 1];
      out[i * 4 + 2] = final.data[i * final.channels + 2];
      out[i * 4 + 3] = a;
    }
  }
  return sharp(out, { raw: { width: W, height: H, channels: 4 } }).png({ compressionLevel: 6 }).toBuffer();
}

/** (A8 fix) A floor for a scene that is only a wall: below `horizon` the wall's own lower band, mirrored, softened and
 *  a little darker (a surface catching the same light), with a faint shadow where the two meet. Nothing is invented:
 *  it is the scene's own texture and colour. */
export async function madeFloor(scene: Buffer, width: number, height: number, horizon: number): Promise<Buffer> {
  const h = clamp(Math.round(horizon), 8, height - 8);
  const floorH = height - h;
  const band = Math.max(8, Math.min(h, Math.round(floorH * 0.6)));
  const src = await sharp(scene).extract({ left: 0, top: h - band, width, height: band }).flip().resize(width, floorH, { fit: "fill" }).blur(Math.max(1, width * 0.006)).linear(0.84, 0).png().toBuffer();
  // the floor gets a little lighter toward the viewer; a soft shadow line where it meets the wall
  const grad = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${floorH}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.22"/><stop offset="0.12" stop-color="#000" stop-opacity="0.08"/><stop offset="1" stop-color="#fff" stop-opacity="0.06"/></linearGradient></defs><rect width="${width}" height="${floorH}" fill="url(#g)"/></svg>`);
  const floor = await sharp(src).composite([{ input: grad }]).png().toBuffer();
  const seam = Math.max(4, Math.round(height * 0.02));
  const wallShade = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${seam}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.12"/></linearGradient></defs><rect width="${width}" height="${seam}" fill="url(#g)"/></svg>`);
  return sharp(scene).composite([{ input: wallShade, left: 0, top: h - seam }, { input: floor, left: 0, top: h }]).removeAlpha().png().toBuffer();
}

/** (A8 fix) A brand card for a video with no product photo: the brand's colours with shapes and a pattern (circles, a
 *  dotted grid, a soft panel where the words go), different per seed, never a flat colour field. No AI, no text here
 *  (the renderer writes the words over the panel). */
export async function composeVideoCard(o: { width: number; height: number; colors: string[]; seed: number; panel: Box }): Promise<Composed> {
  const { width: W, height: H } = o;
  const c1 = o.colors[0] ?? "#3d5a80";
  const c2 = o.colors[1] ?? shade(c1, 0.35);
  const c3 = o.colors[2] ?? shade(c1, -0.25);
  const r = (k: number) => ((o.seed >>> (k * 3)) % 97) / 97;
  const big = Math.round(W * (0.55 + 0.25 * r(1)));
  const dots: string[] = [];
  const step = Math.round(W * 0.045);
  const gx = Math.round(W * (0.55 + 0.2 * r(2))), gy = Math.round(H * (0.05 + 0.08 * r(3)));
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) dots.push(`<circle cx="${gx + x * step}" cy="${gy + y * step}" r="${Math.max(2, Math.round(W * 0.006))}" fill="#fff" fill-opacity="0.35"/>`);
  const angle = Math.round(-20 + 40 * r(4));
  const stripes = Array.from({ length: 6 }, (_, i) => `<rect x="${-W}" y="${Math.round(H * 0.78 + i * H * 0.03)}" width="${W * 3}" height="${Math.round(H * 0.012)}" fill="#fff" fill-opacity="0.12"/>`).join("");
  const p = o.panel;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
<radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fff" stop-opacity="0.35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
<rect width="${W}" height="${H}" fill="url(#g)"/>
<circle cx="${Math.round(W * (0.85 + 0.1 * r(5)))}" cy="${Math.round(H * (0.12 + 0.1 * r(6)))}" r="${big}" fill="${c3}" fill-opacity="0.45"/>
<circle cx="${Math.round(W * (0.05 + 0.1 * r(7)))}" cy="${Math.round(H * (0.88 - 0.08 * r(8)))}" r="${Math.round(big * 0.8)}" fill="${shade(c2, 0.25)}" fill-opacity="0.5"/>
<circle cx="${Math.round(W * 0.5)}" cy="${Math.round(H * 0.5)}" r="${Math.round(W * 0.7)}" fill="url(#glow)"/>
<g transform="rotate(${angle} ${W / 2} ${H / 2})">${stripes}</g>
${dots.join("")}
<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${Math.round(W * 0.05)}" fill="#fff" fill-opacity="0.14" stroke="#fff" stroke-opacity="0.35" stroke-width="${Math.max(2, Math.round(W * 0.004))}"/>
</svg>`;
  const jpeg = await sharp(Buffer.from(svg)).removeAlpha().jpeg(ENCODE).toBuffer();
  return { jpeg, width: W, height: H, product: null, reference: null, exact: true, overlays: { boxes: [], minContrast: null } };
}

/** A colour moved toward white (amount > 0) or black (< 0). */
function shade(hex: string, amount: number): string {
  const [r, g, b] = rgbOf(hex);
  const t = amount > 0 ? 255 : 0, a = Math.abs(amount);
  return `#${[r, g, b].map((v) => Math.round(v + (t - v) * a).toString(16).padStart(2, "0")).join("")}`;
}

/** No cut-out: the original photo, whole, in a white frame with a soft shadow on a scene. The photo's pixels inside
 *  the frame are untouched (only scaled). */
export async function composeFramed(o: { scene: Buffer; width: number; height: number; photo: Buffer; layout: Layout; overlays: Overlays; brand: string; place?: Omit<ScenePlace, "floorY"> }): Promise<Composed> {
  const { width, height, layout } = o;
  const meta = await sharp(o.photo).metadata();
  const border = Math.round(Math.min(width, height) * 0.018);
  const inner: Box = { x: layout.product.x + border, y: layout.product.y + border, w: layout.product.w - 2 * border, h: layout.product.h - 2 * border };
  const placed = fitInBox(meta.width!, meta.height!, inner, 2.5);
  const reference = await rawOf(await sharp(o.photo).resize(placed.w, placed.h, { fit: "fill", kernel: "lanczos3" }).ensureAlpha().png().toBuffer(), 4);
  const frame: Box = { x: placed.x - border, y: placed.y - border, w: placed.w + 2 * border, h: placed.h + 2 * border };
  const card = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${frame.w}" height="${frame.h}"><rect width="${frame.w}" height="${frame.h}" rx="${Math.round(border * 0.6)}" fill="#ffffff"/></svg>`);
  const fa: Raw = { data: Buffer.alloc(frame.w * frame.h, 255), width: frame.w, height: frame.h, channels: 1 };
  const scene = await fitScene(o.scene, width, height, o.place ? { ...o.place, floorY: frame.y + frame.h } : undefined);
  const shadow = await shadowLayer(fa, width, height, { x: frame.x + frame.w * 0.02, y: frame.y + frame.h * 0.03, w: frame.w, h: frame.h }, Math.max(4, frame.w * 0.03), 0.28);
  const sceneRaw = await rawOf(scene, 3);
  const { layers, report } = await overlayLayers(sceneRaw, layout, o.overlays, o.brand);
  assertClear(frame, report.boxes);
  const flat = await sharp(scene)
    .composite([shadow, { input: card, left: frame.x, top: frame.y }, { input: reference.data, raw: { width: placed.w, height: placed.h, channels: 4 }, left: placed.x, top: placed.y }, ...layers])
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const final: Raw = { data: flat.data, width, height, channels: flat.info.channels };
  const exact = sameOpaque(final, reference, placed).max === 0;
  const jpeg = await sharp(final.data, { raw: { width, height, channels: 3 } }).jpeg(ENCODE).toBuffer();
  return { jpeg, width, height, product: placed, reference, exact, overlays: report };
}

/** A template card (tips, quotes, price, no product photo): the brand's colours, the words, the logo. No AI. */
export async function composeCard(o: { width: number; height: number; colors: string[]; layout: Layout; overlays: Overlays; brand: string; scene?: Buffer | null }): Promise<Composed> {
  const { width, height } = o;
  const [c1, c2] = [o.colors[0] ?? "#3d5a80", o.colors[1] ?? o.colors[0] ?? "#98c1d9"];
  const bg = o.scene ? await fitScene(o.scene, width, height)
    : await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#g)"/></svg>`)).removeAlpha().png().toBuffer();
  // on a card the headline takes the product's place: big, in the middle
  const layout: Layout = { ...o.layout, headline: o.overlays.headline ? { x: o.layout.product.x, y: o.layout.product.y + Math.round(o.layout.product.h * 0.2), w: o.layout.product.w, h: Math.round(o.layout.product.h * 0.5) } : null };
  const baseRaw = await rawOf(bg, 3);
  const { layers, report } = await overlayLayers(baseRaw, layout, o.overlays, o.brand);
  const flat = await sharp(bg).composite(layers).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const jpeg = await sharp(flat.data, { raw: { width, height, channels: 3 } }).jpeg(ENCODE).toBuffer();
  return { jpeg, width, height, product: null, reference: null, exact: true, overlays: report };
}

/* =====================================================================================
   The product-pixel check
   ===================================================================================== */

/** Differences of the product's fully opaque pixels (eroded by `erode` px, so JPEG ringing at the edge doesn't count)
 *  between an image and the reference placed at `box`: the per-pixel largest channel difference. */
function sameOpaque(img: Raw, ref: Raw, box: Box, erode = 0): { mean: number; p99: number; max: number; pixels: number } {
  const hist = new Uint32Array(256);
  let sum = 0, n = 0, max = 0;
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < ref.width && y < ref.height && ref.data[(y * ref.width + x) * 4 + 3] === 255;
  for (let y = 0; y < ref.height; y++) {
    for (let x = 0; x < ref.width; x++) {
      if (!solid(x, y)) continue;
      if (erode && !(solid(x - erode, y) && solid(x + erode, y) && solid(x, y - erode) && solid(x, y + erode))) continue;
      const ix = box.x + x, iy = box.y + y;
      if (ix < 0 || iy < 0 || ix >= img.width || iy >= img.height) continue;
      const ri = (y * ref.width + x) * 4, ii = (iy * img.width + ix) * img.channels;
      const d = Math.max(Math.abs(img.data[ii] - ref.data[ri]), Math.abs(img.data[ii + 1] - ref.data[ri + 1]), Math.abs(img.data[ii + 2] - ref.data[ri + 2]));
      hist[d]++;
      sum += d;
      n++;
      if (d > max) max = d;
    }
  }
  let acc = 0, p99 = 0;
  for (let d = 0; d < 256; d++) {
    acc += hist[d];
    if (acc >= n * 0.99) { p99 = d; break; }
  }
  return { mean: n ? sum / n : 0, p99, max, pixels: n };
}

/** The check on the encoded image: decode it and compare the product area with the photo's own pixels. */
export async function checkProduct(c: Pick<Composed, "jpeg" | "product" | "reference" | "exact">): Promise<ImageCheck> {
  if (!c.product || !c.reference) return pixelVerdict({ mean: 0, p99: 0, pixels: 0 });
  if (!c.exact) return { ...pixelVerdict({ mean: 255, p99: 255, pixels: 1 }), note: "Something was drawn over the product." };
  const img = await rawOf(c.jpeg, 3);
  // A finely textured product (jewellery, leaves, knit) loses more to JPEG than a smooth one: the limits grow with what
  // JPEG alone does to this product (the cut-out encoded by itself the same way), never below the base limits.
  const ref = c.reference;
  const alone = await rawOf(await sharp(ref.data, { raw: { width: ref.width, height: ref.height, channels: 4 } }).flatten({ background: "#808080" }).jpeg(ENCODE).toBuffer(), 3);
  const base = sameOpaque(alone, ref, { x: 0, y: 0, w: ref.width, h: ref.height }, 2);
  return pixelVerdict(sameOpaque(img, ref, c.product, 2), jpegLimits(base));
}

/** For tests and the contact sheet: a grid of images with captions. */
export async function contactSheet(items: { image: Buffer; caption: string }[], o: { cell?: number; columns?: number; caption?: number } = {}): Promise<Buffer> {
  const cell = o.cell ?? 360, cols = o.columns ?? 4, capH = o.caption ?? 56;
  const rows = Math.ceil(items.length / cols);
  const W = cols * cell, H = rows * (cell + capH);
  const layers: Layer[] = [];
  for (let i = 0; i < items.length; i++) {
    const x = (i % cols) * cell, y = Math.floor(i / cols) * (cell + capH);
    layers.push({ input: await sharp(items[i].image).resize(cell - 8, cell - 8, { fit: "contain", background: "#f3f3f3" }).png().toBuffer(), left: x + 4, top: y + 4 });
    const t = await sharp({ text: { text: esc(items[i].caption), font: "sans 11", width: cell - 12, height: capH - 6, rgba: true } }).png().toBuffer();
    layers.push({ input: t, left: x + 6, top: y + cell + 2 });
  }
  return sharp({ create: { width: W, height: H, channels: 3, background: "#ffffff" } }).composite(layers).jpeg({ quality: 88 }).toBuffer();
}
