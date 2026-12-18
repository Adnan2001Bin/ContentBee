/* Test fixtures: a plate with a textured "product" placed where the composer puts it, and a render input around it. */
import sharp from "sharp";
import { cameraMove, checkMoment, curveOf, plateProduct, PLATE_SCALE, timeline, VIDEO_FPS, VIDEO_ZONES, type Clip, type VideoMotion } from "@contentbee/shared/rules/video";
import type { FrameProbe, Raw } from "../check";
import type { RenderInput, RenderScene } from "../types";

/** A product: a striped, coloured disc on a transparent square (alpha 255 inside). */
export async function productPng(size: number, hue = 0): Promise<Buffer> {
  const stripes = Array.from({ length: 12 }, (_, i) => `<rect x="0" y="${(i * size) / 12}" width="${size}" height="${size / 24}" fill="hsl(${(hue + i * 25) % 360},70%,45%)"/>`).join("");
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><defs><clipPath id="c"><circle cx="${size / 2}" cy="${size / 2}" r="${size * 0.46}"/></clipPath></defs><g clip-path="url(#c)"><rect width="${size}" height="${size}" fill="hsl(${hue},60%,70%)"/>${stripes}</g></svg>`)).png().toBuffer();
}

/** A plate: a gradient background with the product in its box (exact pixels), and the probe data for the check. */
export async function plateWith(width: number, height: number, hue = 20, gain?: readonly [number, number, number]): Promise<{ jpeg: Buffer; plateWidth: number; plateHeight: number; box: { x: number; y: number; w: number; h: number }; reference: Raw }> {
  const pw = Math.round((width * PLATE_SCALE) / 2) * 2, ph = Math.round((height * PLATE_SCALE) / 2) * 2;
  const z = plateProduct();
  const side = Math.round(Math.min(z.w * pw, z.h * ph));
  const box = { x: Math.round(z.x * pw + (z.w * pw - side) / 2), y: Math.round(z.y * ph + z.h * ph - side), w: side, h: side };
  const plain = await productPng(side, hue);
  // (A8.5) the composer's uniform gain on the product's pixels (the reference stays the photo's own)
  const product = gain ? await gainPng(plain, gain) : plain;
  const bg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9e1d6"/><stop offset="0.7" stop-color="#cdbfae"/><stop offset="1" stop-color="#8f7f6d"/></linearGradient></defs><rect width="${pw}" height="${ph}" fill="url(#g)"/></svg>`);
  const jpeg = await sharp(bg).composite([{ input: product, left: box.x, top: box.y }]).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();
  const { data, info } = await sharp(plain).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { jpeg, plateWidth: pw, plateHeight: ph, box, reference: { data, width: info.width, height: info.height, channels: 4 } };
}

async function gainPng(png: Buffer, g: readonly [number, number, number]): Promise<Buffer> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < info.width * info.height; i++) for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.min(255, Math.round(data[i * 4 + c] * g[c]));
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

export const ZONES = VIDEO_ZONES as unknown as RenderInput["zones"];

export async function renderInput(width: number, height: number, motions: VideoMotion[] = ["zoom_in", "pan_left", "zoom_out"], o: { seconds?: number; music?: Buffer | null; gain?: readonly [number, number, number] } = {}): Promise<{ input: RenderInput; probes: FrameProbe[] }> {
  const per = (o.seconds ?? 6) / motions.length;
  const scenes = motions.map((motion, i) => ({ n: i + 1, from: i * per, to: (i + 1) * per, transition: i === 0 ? "Fade" : i % 2 ? "Slide" : "Fade", motion }));
  const { clips, total } = timeline(scenes);
  const rs: RenderScene[] = [];
  const probes: FrameProbe[] = [];
  for (const c of clips) {
    const p = await plateWith(width, height, 20 + c.index * 90, o.gain);
    const move = cameraMove(c.motion);
    rs.push({ plate: p.jpeg, plateWidth: p.plateWidth, plateHeight: p.plateHeight, start: c.start, end: c.end, enter: c.enter, out: c.out, transition: c.transition, motion: c.motion, move, curve: curveOf(c.motion), layout: "product", text: `Scene ${c.index + 1}`, sub: "A soft line of words", price: c.index === clips.length - 1 ? "$24.00" : null });
    probes.push({ ...probeFor(c, move, p, VIDEO_FPS), ...(o.gain ? { gain: o.gain } : {}) });
  }
  return { input: { width, height, fps: VIDEO_FPS, seconds: total, scenes: rs, brand: { name: "Test shop", initials: "TS", colors: ["#c2477a"], logo: null, showLogo: true, displayFont: "Arial", textFont: "Arial", rtl: false }, textStyle: "bold", subtitles: true, template: "Lookbook", words: "side", music: o.music ?? null, zones: ZONES }, probes };
}

/** The same probe the engine makes: the clip's check moment, the camera there. */
export function probeFor(c: Clip, move: ReturnType<typeof cameraMove>, p: { plateWidth: number; plateHeight: number; box: FrameProbe["box"]; reference: Raw }, fps: number): FrameProbe {
  const m = checkMoment(c, move, fps);
  return { time: m.time, window: m.window, plateWidth: p.plateWidth, plateHeight: p.plateHeight, box: p.box, reference: p.reference };
}
