/* Text and logo layers for the FFmpeg renderer, drawn with sharp (Pango shapes every script; right-to-left text is
   aligned right). One full-frame transparent PNG per scene (headline, price, subtitle) and one for the logo. The
   Remotion templates draw the same zones in HTML. Nothing here touches the product's zone. */
import sharp, { type OverlayOptions } from "sharp";
import type { Frac } from "@contentbee/shared/rules/video";
import type { VideoTextStyle } from "@contentbee/shared/types";
import type { RenderBrand } from "./types";
import { headlineSize, PRICE_SIZE, SUBTITLE_SIZE } from "./remotion/props";

type Box = { x: number; y: number; w: number; h: number };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const px = (f: Frac, W: number, H: number): Box => ({ x: Math.round(f.x * W), y: Math.round(f.y * H), w: Math.round(f.w * W), h: Math.round(f.h * H) });

export function rgbOf(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x333333;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const lum = ([r, g, b]: [number, number, number]) => {
  const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
/** White or near-black ink, whichever reads better on a fill. */
export const inkOn = (hex: string) => {
  const l = lum(rgbOf(hex));
  return (1.05) / (l + 0.05) >= (l + 0.05) / (lum([20, 20, 20]) + 0.05) ? "#ffffff" : "#141414";
};

/** Words drawn by Pango: at `sizePx` (wrapped to the box width) when they fit the box, else shrunk to fit. */
async function text(t: string, box: { w: number; h: number }, font: string, colour: string, rtl: boolean, weight = "Bold", sizePx?: number): Promise<{ png: Buffer; width: number; height: number }> {
  const markup = `<span foreground="${colour}">${esc(t)}</span>`;
  const base = { text: markup, width: Math.max(8, box.w), align: rtl ? ("right" as const) : ("centre" as const), rgba: true, wrap: "word" as const };
  if (sizePx) {
    // at 72 dpi a point is a pixel
    const { data, info } = await sharp({ text: { ...base, font: `${font} ${weight} ${Math.max(6, Math.round(sizePx))}`, dpi: 72 } }).png().toBuffer({ resolveWithObject: true });
    if (info.height <= box.h && info.width <= box.w) return { png: data, width: info.width, height: info.height };
  }
  const { data, info } = await sharp({ text: { ...base, font: `${font} ${weight}`, height: Math.max(8, box.h) } }).png().toBuffer({ resolveWithObject: true });
  return { png: data, width: info.width, height: info.height };
}

const pill = (w: number, h: number, fill: string, opacity = 1, radius?: number) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${radius ?? Math.round(h / 2)}" fill="${fill}" fill-opacity="${opacity}"/></svg>`);

/** The words of one scene as a full-frame PNG (transparent where nothing is drawn). */
export async function sceneOverlay(o: { width: number; height: number; zones: Record<string, Frac>; text: string; sub: string; price: string | null; textStyle: VideoTextStyle; subtitles: boolean; brand: RenderBrand }): Promise<Buffer> {
  const { width: W, height: H, brand } = o;
  const layers: OverlayOptions[] = [];
  const brandColour = brand.colors[0] ?? "#3d5a80";
  if (o.text.trim()) {
    const b = px(o.zones.headline, W, H);
    const colour = o.textStyle === "label" ? inkOn(brandColour) : "#ffffff";
    const size = headlineSize(o.text.trim(), H);
    const t = await text(o.text.trim(), { w: b.w - Math.round(W * 0.05), h: Math.round(b.h * 0.72) }, brand.displayFont, colour, brand.rtl, "Bold", size);
    const padX = Math.round(W * 0.025), padY = Math.round(H * 0.008);
    const pw = Math.min(b.w, t.width + 2 * padX), ph = Math.min(b.h, t.height + 2 * padY);
    const left = brand.rtl ? b.x + b.w - pw : b.x + Math.round((b.w - pw) / 2);
    const top = b.y + Math.round((b.h - ph) / 2);
    if (o.textStyle === "bold") layers.push({ input: pill(pw, ph, "#141414", 0.82, Math.round(H * 0.008)), left, top });
    if (o.textStyle === "label") layers.push({ input: pill(pw, ph, brandColour, 1), left, top });
    if (o.textStyle === "clean") {
      // a soft shadow behind white words
      const shadow = await text(o.text.trim(), { w: b.w - Math.round(W * 0.05), h: Math.round(b.h * 0.72) }, brand.displayFont, "#000000", brand.rtl, "Bold", size);
      layers.push({ input: await sharp(shadow.png).blur(Math.max(1, W * 0.004)).png().toBuffer(), left: left + padX, top: top + padY + Math.max(1, Math.round(H * 0.002)) });
    }
    layers.push({ input: t.png, left: left + Math.round((pw - t.width) / 2), top: top + Math.round((ph - t.height) / 2) });
  }
  if (o.price?.trim()) {
    const b = px(o.zones.price, W, H);
    const t = await text(o.price.trim(), { w: Math.round(b.w * 0.6), h: Math.round(b.h * 0.62) }, brand.displayFont, inkOn(brandColour), brand.rtl, "Bold", H * PRICE_SIZE);
    const pw = t.width + Math.round(b.h * 0.8), ph = Math.min(b.h, t.height + Math.round(b.h * 0.36));
    const left = brand.rtl ? b.x + b.w - pw : b.x + Math.round((b.w - pw) / 2);
    layers.push({ input: await sharp(pill(pw, ph, brandColour)).composite([{ input: t.png, left: Math.round((pw - t.width) / 2), top: Math.round((ph - t.height) / 2) }]).png().toBuffer(), left, top: b.y + Math.round((b.h - ph) / 2) });
  }
  if (o.subtitles && o.sub.trim()) {
    const b = px(o.zones.subtitle, W, H);
    const t = await text(o.sub.trim(), { w: b.w - Math.round(W * 0.04), h: Math.round(b.h * 0.8) }, brand.textFont, "#ffffff", brand.rtl, "Medium", H * SUBTITLE_SIZE);
    const pw = t.width + Math.round(W * 0.03), ph = t.height + Math.round(H * 0.008);
    const left = brand.rtl ? b.x + b.w - pw : b.x + Math.round((b.w - pw) / 2);
    layers.push({ input: pill(pw, ph, "#000000", 0.55, Math.round(H * 0.006)), left, top: b.y + b.h - ph });
    layers.push({ input: t.png, left: left + Math.round((pw - t.width) / 2), top: b.y + b.h - ph + Math.round((ph - t.height) / 2) });
  }
  return sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toBuffer();
}

/** The logo (or the initials in a brand circle) as a full-frame PNG; null when the workspace turned it off. */
export async function logoOverlay(o: { width: number; height: number; zone: Frac; brand: RenderBrand }): Promise<Buffer | null> {
  const { width: W, height: H, brand } = o;
  if (!brand.showLogo) return null;
  const b = px(o.zone, W, H);
  const size = Math.min(b.w, b.h);
  let png: Buffer;
  if (brand.logo) png = await sharp(brand.logo).resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  else {
    const colour = brand.colors[0] ?? "#3d5a80";
    const circle = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${colour}"/></svg>`)).png().toBuffer();
    const t = await text(brand.initials.slice(0, 3), { w: Math.round(size * 0.62), h: Math.round(size * 0.42) }, brand.textFont, inkOn(colour), false);
    png = await sharp(circle).composite([{ input: t.png, left: Math.round((size - t.width) / 2), top: Math.round((size - t.height) / 2) }]).png().toBuffer();
  }
  return sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: png, left: b.x, top: b.y }]).png().toBuffer();
}
