/* The frame-pixel check (A8): the product in a finished video must be the owner's photo. For each sampled frame (one
   per product scene, where the scene is alone on screen) code knows where the camera was (the shared windows), so it
   moves the plate's own product pixels the same way and compares them with the decoded frame inside the product's solid
   area (eroded, lightly blurred on both sides, best of ±1 px). Video encoding and scaling soften the picture a little; a
   swapped, redrawn or recoloured product is far off. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { FRAME_LIMITS, frameVerdict, type CamWindow, type VideoCheck } from "@contentbee/shared/rules/video";
import { gainAllowed, gained } from "@contentbee/shared/rules/looks";
import { runFfmpeg } from "./ffmpeg";

export type Raw = { data: Buffer; width: number; height: number; channels: number };

export type FrameProbe = {
  /** Seconds on the video's timeline. */
  time: number;
  window: CamWindow;
  plateWidth: number;
  plateHeight: number;
  /** Where the product sits on the plate (px) and its own pixels there (RGBA; alpha 255 = solid product). */
  box: { x: number; y: number; w: number; h: number };
  reference: Raw;
  /** (A8.5) The one uniform exposure / white-balance gain the composer put on the product's pixels (per channel, within
   *  EXPOSURE_MATCH). The check applies the same known gain to the photo's pixels before it compares: never more, and a
   *  gain outside the allowed bounds fails the video. Missing: none. */
  gain?: readonly [number, number, number] | null;
};

/** One decoded frame (RGB) at `time` seconds, `width`×`height`. */
export async function frameAt(file: string, time: number, width: number, height: number): Promise<Raw> {
  const { stdout } = await runFfmpeg(["-i", file, "-ss", time.toFixed(3), "-frames:v", "1", "-vf", `scale=${width}:${height}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]);
  if (stdout.length < width * height * 3) throw new Error(`No frame at ${time.toFixed(2)} s.`);
  return { data: stdout.subarray(0, width * height * 3), width, height, channels: 3 };
}

/** A frame as JPEG (the cover). */
export async function frameJpeg(file: string, time: number, width: number, height: number, quality = 88): Promise<Buffer> {
  const f = await frameAt(file, time, width, height);
  return sharp(f.data, { raw: { width, height, channels: 3 } }).jpeg({ quality, mozjpeg: true }).toBuffer();
}

/** The product as the camera shows it on a frame: position and its pixels resized to that size (RGBA). */
export async function expectedProduct(p: FrameProbe, frame: { width: number; height: number }): Promise<{ x: number; y: number; img: Raw }> {
  const k = frame.width / (p.window.s * p.plateWidth);
  const x = (p.box.x - p.window.x * p.plateWidth) * k;
  const y = (p.box.y - p.window.y * p.plateHeight) * k;
  const w = Math.max(2, Math.round(p.box.w * k)), h = Math.max(2, Math.round(p.box.h * k));
  const r = withGain(p.reference, p.gain);
  const { data, info } = await sharp(r.data, { raw: { width: r.width, height: r.height, channels: 4 } }).resize(w, h, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer({ resolveWithObject: true });
  return { x: Math.round(x), y: Math.round(y), img: { data, width: info.width, height: info.height, channels: 4 } };
}

/** The photo's pixels under the composer's known uniform gain (RGB only; the shape, alpha and position never change). */
function withGain(r: Raw, g: FrameProbe["gain"]): Raw {
  if (!g || (g[0] === 1 && g[1] === 1 && g[2] === 1)) return r;
  const out = Buffer.from(r.data);
  for (let i = 0; i < r.width * r.height; i++) {
    const k = i * r.channels;
    for (let c = 0; c < 3; c++) out[k + c] = gained(r.data[k + c], g[c]);
  }
  return { ...r, data: out };
}

/** How much both sides are blurred (half-size px): enough to hide resampling-filter differences on fine detail. */
export const SOFT_SIGMA = Number(process.env.VIDEO_CHECK_SIGMA ?? 1.2);

/** Half size (2×2 averages, like the codec's colour resolution), then a light blur. */
async function soften(img: Raw, w: number, h: number): Promise<Raw> {
  const { data, info } = await sharp(img.data, { raw: { width: img.width, height: img.height, channels: img.channels as 3 } }).resize(w, h, { kernel: "linear", fit: "fill" }).blur(SOFT_SIGMA).raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

type Soft = { mean: number; p99: number; pixels: number };

/** The region of a frame around the expected product (with a margin), as its own picture. */
function crop(img: Raw, r: { x: number; y: number; w: number; h: number }): Raw {
  const out = Buffer.alloc(r.w * r.h * 3);
  for (let y = 0; y < r.h; y++) img.data.copy(out, y * r.w * 3, ((r.y + y) * img.width + r.x) * 3, ((r.y + y) * img.width + r.x + r.w) * 3);
  return { data: out, width: r.w, height: r.h, channels: 3 };
}

/** The frame region with the product pasted where the camera put it, and which of its pixels are solid product. */
function pasteExpected(region: Raw, at: { x: number; y: number }, ref: Raw): { pasted: Raw; solid: Uint8Array } {
  const data = Buffer.from(region.data);
  const solid = new Uint8Array(region.width * region.height);
  for (let y = 0; y < ref.height; y++) for (let x = 0; x < ref.width; x++) {
    const fx = at.x + x, fy = at.y + y;
    if (fx < 0 || fy < 0 || fx >= region.width || fy >= region.height) continue;
    const ri = (y * ref.width + x) * 4, a = ref.data[ri + 3] / 255;
    const fi = (fy * region.width + fx) * 3;
    for (let c = 0; c < 3; c++) data[fi + c] = Math.round(ref.data[ri + c] * a + region.data[fi + c] * (1 - a));
    if (ref.data[ri + 3] === 255) solid[fy * region.width + fx] = 1;
  }
  return { pasted: { ...region, data }, solid };
}

/** Differences inside the solid, eroded area between two same-size pictures, compared at half size (video keeps
 *  colour at half size) with a light blur. */
async function diffSoft(actual: Raw, expected: Raw, solidFull: Uint8Array, erode = 2): Promise<Soft> {
  const W = actual.width;
  const hw = Math.floor(W / 2), hh = Math.floor(actual.height / 2);
  if (hw < 2 || hh < 2) return { mean: 0, p99: 0, pixels: 0 };
  const A = await soften(actual, hw, hh);
  const B = await soften(expected, hw, hh);
  const solid = new Uint8Array(hw * hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
    const i = 2 * y * W + 2 * x;
    solid[y * hw + x] = solidFull[i] & solidFull[i + 1] & solidFull[i + W] & solidFull[i + W + 1];
  }
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < hw && y < hh && solid[y * hw + x] === 1;
  const hist = new Uint32Array(256);
  let sum = 0, n = 0;
  for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
    if (!at(x, y) || !(at(x - erode, y) && at(x + erode, y) && at(x, y - erode) && at(x, y + erode))) continue;
    const i = (y * hw + x) * 3;
    const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
    hist[d]++;
    sum += d;
    n++;
  }
  if (!n) return { mean: 0, p99: 0, pixels: 0 };
  let acc = 0, p99 = 0;
  for (let d = 0; d < 256; d++) { acc += hist[d]; if (acc >= n * 0.99) { p99 = d; break; } }
  return { mean: sum / n, p99, pixels: n };
}

/** The expected picture through the video's colour format alone (4:2:0): what the codec loses even when nothing changed. */
async function through420(img: Raw): Promise<Raw> {
  const w = img.width - (img.width % 2), h = img.height - (img.height % 2);
  const even = w === img.width && h === img.height ? img : crop(img, { x: 0, y: 0, w, h });
  const { stdout } = await runFfmpeg(["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-i", "pipe:0", "-vf", "format=yuv420p,format=rgb24", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: even.data });
  return { data: stdout.subarray(0, w * h * 3), width: w, height: h, channels: 3 };
}

const MARGIN = 8;
/** How far (frame px, each way) the product may sit from where the camera math puts it: FFmpeg's zoompan crops on
 *  whole plate pixels, and both renderers round. */
const SEARCH = 2;

/** One frame against the expected product, best of ±SEARCH px. */
export async function compareFrame(frame: Raw, exp: { x: number; y: number; img: Raw }): Promise<Soft> {
  const r = regionOf(frame, exp);
  if (!r) return { mean: 0, p99: 0, pixels: 0 };
  const region = crop(frame, r);
  let best: Soft | null = null;
  for (let dy = -SEARCH; dy <= SEARCH; dy++) for (let dx = -SEARCH; dx <= SEARCH; dx++) {
    const { pasted, solid } = pasteExpected(region, { x: exp.x - r.x + dx, y: exp.y - r.y + dy }, exp.img);
    const d = await diffSoft(region, pasted, solid);
    if (d.pixels && (!best || d.mean < best.mean)) best = d;
  }
  return best ?? { mean: 0, p99: 0, pixels: 0 };
}

function regionOf(frame: Raw, exp: { x: number; y: number; img: Raw }) {
  const x0 = Math.max(0, exp.x - MARGIN), y0 = Math.max(0, exp.y - MARGIN);
  const x1 = Math.min(frame.width, exp.x + exp.img.width + MARGIN), y1 = Math.min(frame.height, exp.y + exp.img.height + MARGIN);
  const w = (x1 - x0) - ((x1 - x0) % 2), h = (y1 - y0) - ((y1 - y0) % 2);
  return w >= 8 && h >= 8 ? { x: x0, y: y0, w, h } : null;
}

/** The limits for one probe: what the colour format alone does to this product, with a margin, never below FRAME_LIMITS. */
export function frameLimits(alone: { mean: number; p99: number }): { mean: number; p99: number } {
  return { mean: Math.max(FRAME_LIMITS.mean, alone.mean * 1.5 + 4), p99: Math.max(FRAME_LIMITS.p99, alone.p99 + 28) };
}

/** The check on a finished video: every probe's frame (±2 frames, ±SEARCH px) against the product moved by the camera. */
export async function checkVideo(mp4: Buffer, probes: FrameProbe[], frame: { width: number; height: number }, fps = 30): Promise<VideoCheck> {
  if (!probes.length) return frameVerdict({ mean: 0, p99: 0, pixels: 0, frames: 0 });
  // (A8.5) only a small uniform gain may touch the product: anything else is a changed product
  if (probes.some((p) => p.gain && !gainAllowed(p.gain))) return { ...frameVerdict({ mean: 0, p99: 0, pixels: 0, frames: 0 }), status: "fail", note: "The product's light was changed more than allowed." };
  const dir = await mkdtemp(join(tmpdir(), "cb-chk-"));
  try {
    const file = join(dir, "v.mp4");
    await writeFile(file, mp4);
    let sum = 0, n = 0, p99 = 0, frames = 0, failed = 0;
    for (const p of probes) {
      const exp = await expectedProduct(p, frame);
      let best: Soft | null = null;
      let base: Soft | null = null;
      for (const dt of [0, -1, 1, -2, 2]) {
        const f = await frameAt(file, Math.max(0, p.time + dt / fps), frame.width, frame.height);
        const r = await compareFrame(f, exp);
        if (!base) {
          const reg = regionOf(f, exp);
          if (reg) {
            const { pasted, solid } = pasteExpected(crop(f, reg), { x: exp.x - reg.x, y: exp.y - reg.y }, exp.img);
            base = await diffSoft(await through420(pasted), pasted, solid);
          }
        }
        if (r.pixels && (!best || r.mean < best.mean)) best = r;
      }
      if (!best || !best.pixels) continue;
      const lim = frameLimits(base ?? { mean: 0, p99: 0 });
      if (process.env.VIDEO_CHECK_DEBUG) console.log("probe", p.time.toFixed(2), best, base, lim);
      if (best.mean > lim.mean || best.p99 > lim.p99) failed++;
      sum += best.mean * best.pixels;
      n += best.pixels;
      p99 = Math.max(p99, best.p99);
      frames++;
    }
    const v = frameVerdict({ mean: n ? sum / n : 0, p99, pixels: n, frames }, { mean: 255, p99: 255 });
    return failed ? { ...v, status: "fail", note: "The product in the video doesn't match your photo." } : v;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** A still as the video's cover (the fake renderer's videos: the first plate). */
export async function coverFrom(image: Buffer, width: number, height: number): Promise<Buffer> {
  return sharp(image).resize(width, height, { fit: "cover" }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
}
