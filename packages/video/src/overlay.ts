/* Text and logo layers for the FFmpeg renderer, drawn with sharp (Pango shapes every script; right-to-left text is
   aligned right). One full-frame transparent PNG per scene (headline, price, subtitle) and one for the logo. The
   Remotion templates draw the same zones in HTML. Nothing here touches the product's zone. */
import sharp, { type OverlayOptions } from "sharp";
import type { Frac } from "@contentbee/shared/rules/video";
import type { VideoTextStyle } from "@contentbee/shared/types";
import type { RenderBrand } from "./types";
import { CARD_HEADLINE_MAX, fitText, HEADLINE_MAX, PRICE_SIZE, SUBTITLE_SIZE } from "./remotion/props";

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

/** The words of one scene as a full-frame PNG (transparent where nothing is drawn): the headline (centred, a Lookbook
 *  tag on the left, or big over a brand card's panel) and one row under the product for the price (or, without a
 *  price, the subtitle). Sizes are the Remotion template's (fitText), so both renderers look alike. */
export async function sceneOverlay(o: { width: number; height: number; zones: Record<string, Frac>; text: string; sub: string; price: string | null; textStyle: VideoTextStyle; subtitles: boolean; brand: RenderBrand; layout?: "product" | "card"; words?: "centre" | "side"; look?: number; tip?: number }): Promise<Buffer> {
  const { width: W, height: H, brand } = o;
  const layers: OverlayOptions[] = [];
  const brandColour = brand.colors[0] ?? "#3d5a80";
  const card = o.layout === "card";
  const side = o.words === "side" && !card;
  const words = o.text.trim();
  if (words) {
    const pz = o.zones.product;
    const zone: Frac = card ? { x: pz.x + pz.w * 0.06, y: pz.y + pz.h * 0.2, w: pz.w * 0.88, h: pz.h * 0.6 } : o.zones.headline;
    const b = px(zone, W, H);
    const fit = fitText(words, { w: b.w * (side ? 0.8 : 0.9), h: b.h * 0.92 }, H, card ? CARD_HEADLINE_MAX : HEADLINE_MAX, card ? 4 : 2);
    const colour = card ? inkOn(brandColour) : side || o.textStyle === "label" ? inkOn(brandColour) : "#ffffff";
    const t = await text(words, { w: Math.round(b.w * (side ? 0.8 : 0.9)), h: Math.round(b.h * 0.92) }, brand.displayFont, colour, brand.rtl, "Heavy", fit.size);
    const badge = o.tip ?? o.look;
    const bs = badge ? Math.round(fit.size * 1.15) : 0;
    const padX = Math.round(fit.size * 0.45), padY = Math.round(fit.size * 0.22);
    const pw = Math.min(b.w, t.width + 2 * padX + (bs ? bs + Math.round(fit.size * 0.35) : 0)), ph = Math.min(b.h, Math.max(t.height, bs) + 2 * padY);
    const left = side ? (brand.rtl ? b.x + b.w - pw : b.x) : brand.rtl && !card ? b.x + b.w - pw : b.x + Math.round((b.w - pw) / 2);
    const top = b.y + Math.round((b.h - ph) / 2);
    const radius = Math.round(fit.size * 0.24);
    if (!card) {
      if (side || o.textStyle === "label") layers.push({ input: pill(pw, ph, brandColour, 1, o.textStyle === "label" && !side ? undefined : radius), left, top });
      else if (o.textStyle === "bold") layers.push({ input: pill(pw, ph, "#101010", 0.86, radius), left, top });
    }
    if (card || o.textStyle === "clean") {
      // a soft shadow behind light words
      const shadow = await text(words, { w: Math.round(b.w * 0.9), h: Math.round(b.h * 0.92) }, brand.displayFont, "#000000", brand.rtl, "Heavy", fit.size);
      layers.push({ input: await sharp(shadow.png).blur(Math.max(1, W * 0.006)).linear(0.5, 0).png().toBuffer(), left: left + Math.round((pw - shadow.width) / 2), top: top + Math.round((ph - shadow.height) / 2) + Math.max(1, Math.round(H * 0.002)) });
    }
    let x = left + padX;
    if (bs) {
      const ring = side ? inkOn(brandColour) : brandColour;
      const n = await text(String(badge), { w: bs, h: Math.round(bs * 0.7) }, brand.displayFont, side ? brandColour : inkOn(brandColour), false, "Heavy", fit.size * 0.62);
      layers.push({ input: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${bs}" height="${bs}"><circle cx="${bs / 2}" cy="${bs / 2}" r="${bs / 2}" fill="${ring}"/></svg>`)).composite([{ input: n.png, left: Math.max(0, Math.round((bs - n.width) / 2)), top: Math.max(0, Math.round((bs - n.height) / 2)) }]).png().toBuffer(), left: x, top: top + Math.round((ph - bs) / 2) });
      x += bs + Math.round(fit.size * 0.35);
    }
    layers.push({ input: t.png, left: bs ? x : left + Math.round((pw - t.width) / 2), top: top + Math.round((ph - t.height) / 2) });
  }
  const row = px(o.zones.price, W, H);
  if (o.price?.trim()) {
    const size = Math.min(H * PRICE_SIZE, row.h * 0.72);
    const t = await text(o.price.trim(), { w: Math.round(row.w * 0.7), h: Math.round(row.h * 0.8) }, brand.displayFont, inkOn(brandColour), brand.rtl, "Heavy", size);
    const pw = t.width + Math.round(W * 0.1), ph = Math.min(row.h, t.height + Math.round(H * 0.012));
    const left = brand.rtl ? row.x + row.w - pw : row.x + Math.round((row.w - pw) / 2);
    layers.push({ input: await sharp(pill(pw, ph, brandColour)).composite([{ input: t.png, left: Math.round((pw - t.width) / 2), top: Math.round((ph - t.height) / 2) }]).png().toBuffer(), left, top: row.y + Math.round((row.h - ph) / 2) });
  } else if (o.subtitles && o.sub.trim()) {
    const size = fitText(o.sub.trim(), { w: row.w * 0.92, h: row.h * 0.9 }, H, SUBTITLE_SIZE, 2, 1.22).size;
    const t = await text(o.sub.trim(), { w: Math.round(row.w * 0.92), h: Math.round(row.h * 0.9) }, brand.textFont, "#ffffff", brand.rtl, "Semi-Bold", size);
    const pw = t.width + Math.round(W * 0.04), ph = Math.min(row.h, t.height + Math.round(H * 0.008));
    const left = brand.rtl ? row.x + row.w - pw : row.x + Math.round((row.w - pw) / 2);
    const top = row.y + Math.round((row.h - ph) / 2);
    layers.push({ input: pill(pw, ph, "#000000", 0.62, Math.round(H * 0.008)), left, top });
    layers.push({ input: t.png, left: left + Math.round((pw - t.width) / 2), top: top + Math.round((ph - t.height) / 2) });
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

/** (A8 fix) The cover: the hook's picture as the camera frames it (`window` on the plate), with the product's name and
 *  its price written on it by code (and the logo), so the grid shows what the video sells. */
export async function coverImage(o: { plate: Buffer; plateWidth: number; plateHeight: number; window: { x: number; y: number; s: number }; width: number; height: number; zones: Record<string, Frac>; name: string; price: string | null; textStyle: VideoTextStyle; brand: RenderBrand; layout: "product" | "card"; words: "centre" | "side" }): Promise<Buffer> {
  const { width: W, height: H } = o;
  const left = Math.max(0, Math.round(o.window.x * o.plateWidth)), top = Math.max(0, Math.round(o.window.y * o.plateHeight));
  const w = Math.min(o.plateWidth - left, Math.round(o.window.s * o.plateWidth)), h = Math.min(o.plateHeight - top, Math.round(o.window.s * o.plateHeight));
  const base = await sharp(o.plate).extract({ left, top, width: w, height: h }).resize(W, H, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
  const words = await sceneOverlay({ width: W, height: H, zones: o.zones, text: o.name, sub: "", price: o.price, textStyle: o.textStyle, subtitles: false, brand: o.brand, layout: o.layout, words: o.words });
  const logo = await logoOverlay({ width: W, height: H, zone: o.zones.logo, brand: o.brand });
  return sharp(base).composite([{ input: words }, ...(logo ? [{ input: logo }] : [])]).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
}
