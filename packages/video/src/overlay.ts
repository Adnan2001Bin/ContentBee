/* Text and logo layers for the FFmpeg renderer, drawn with sharp (Pango shapes every script; right-to-left text is
   aligned right). One full-frame transparent PNG per scene (headline, price, subtitle) and one for the logo. The
   Remotion templates draw the same zones in HTML. Nothing here touches the product's zone. */
import sharp, { type OverlayOptions } from "sharp";
import { HEADLINE_CAP, headlineCuts, type Frac } from "@contentbee/shared/rules/video";
import type { VideoTextStyle } from "@contentbee/shared/types";
import type { Ink, RenderBrand, RenderLook } from "./types";
import { fontFace, registerFonts } from "./fonts";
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

/** Words drawn by Pango: at `sizePx` (wrapped to the box width) when they fit the box, else shrunk to fit. `oneLine`
 *  (A8 re-test 2: a headline): never wrapped, always at `sizePx` (fitHeadline chose a size and words that fit). */
async function text(t: string, box: { w: number; h: number }, font: string, colour: string, rtl: boolean, weight = "Bold", sizePx?: number, oneLine = false, opt: { tracking?: number; fontfile?: string } = {}): Promise<{ png: Buffer; width: number; height: number }> {
  // (A8.5) letter spacing in Pango units (1/1024 pt; at 72 dpi a point is a pixel)
  const ls = opt.tracking && sizePx ? ` letter_spacing="${Math.round(opt.tracking * sizePx * 1024)}"` : "";
  const markup = `<span foreground="${colour}"${ls}>${esc(t)}</span>`;
  const base = { text: markup, width: Math.max(8, oneLine ? box.w * 4 : box.w), align: rtl ? ("right" as const) : ("centre" as const), rgba: true, wrap: "word" as const, ...(opt.fontfile ? { fontfile: opt.fontfile } : {}) };
  if (sizePx && oneLine) {
    const { data, info } = await sharp({ text: { ...base, font: `${font} ${weight} ${Math.max(6, Math.round(sizePx))}`, dpi: 72 } }).png().toBuffer({ resolveWithObject: true });
    return { png: data, width: info.width, height: info.height };
  }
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
export async function sceneOverlay(o: { width: number; height: number; zones: Record<string, Frac>; text: string; sub: string; price: string | null; textStyle: VideoTextStyle; subtitles: boolean; brand: RenderBrand; layout?: "product" | "card"; words?: "centre" | "side"; look?: number; tip?: number; size?: number; style?: RenderLook | null; ink?: { head: Ink; row: Ink } | null; headline?: Frac | null; latin?: boolean }): Promise<Buffer> {
  if (o.style && o.ink) return lookOverlay({ ...o, style: o.style, ink: o.ink });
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
    // (A8 re-test 2) a product scene's headline is one line at the size fitHeadline chose
    const one = !card && !!o.size;
    const fit = one ? { size: o.size!, lines: 1 } : fitText(words, { w: b.w * (side ? 0.8 : 0.9), h: b.h * 0.92 }, H, card ? CARD_HEADLINE_MAX : HEADLINE_MAX, card ? 4 : 2);
    const colour = card ? inkOn(brandColour) : side || o.textStyle === "label" ? inkOn(brandColour) : "#ffffff";
    const t = await text(words, { w: Math.round(b.w * (side ? 0.8 : 0.9)), h: Math.round(b.h * 0.92) }, brand.displayFont, colour, brand.rtl, "Heavy", fit.size, one);
    const badge = o.tip ?? o.look;
    const bs = badge ? Math.round(fit.size * 1.15) : 0;
    const padX = Math.round(fit.size * (one ? PAD_ONE : 0.45)), padY = Math.round(fit.size * 0.22);
    const pw = Math.min(one ? W : b.w, t.width + 2 * padX + (bs ? bs + Math.round(fit.size * 0.35) : 0)), ph = Math.min(b.h, Math.max(t.height, bs) + 2 * padY);
    const left = side ? (brand.rtl ? b.x + b.w - pw : b.x) : brand.rtl && !card ? b.x + b.w - pw : b.x + Math.round((b.w - pw) / 2);
    const top = b.y + Math.round((b.h - ph) / 2);
    const radius = Math.round(fit.size * 0.24);
    if (!card) {
      if (side || o.textStyle === "label") layers.push({ input: pill(pw, ph, brandColour, 1, o.textStyle === "label" && !side ? undefined : radius), left, top });
      else if (o.textStyle === "bold") layers.push({ input: pill(pw, ph, "#101010", 0.86, radius), left, top });
    }
    if (card || o.textStyle === "clean") {
      // a soft shadow behind light words
      const shadow = await text(words, { w: Math.round(b.w * 0.9), h: Math.round(b.h * 0.92) }, brand.displayFont, "#000000", brand.rtl, "Heavy", fit.size, one);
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
export async function coverImage(o: { plate: Buffer; plateWidth: number; plateHeight: number; window: { x: number; y: number; s: number }; width: number; height: number; zones: Record<string, Frac>; name: string; price: string | null; textStyle: VideoTextStyle; brand: RenderBrand; layout: "product" | "card"; words: "centre" | "side"; size?: number; style?: RenderLook | null; ink?: { head: Ink; row: Ink } | null; headline?: Frac | null; latin?: boolean }): Promise<Buffer> {
  const { width: W, height: H } = o;
  const left = Math.max(0, Math.round(o.window.x * o.plateWidth)), top = Math.max(0, Math.round(o.window.y * o.plateHeight));
  const w = Math.min(o.plateWidth - left, Math.round(o.window.s * o.plateWidth)), h = Math.min(o.plateHeight - top, Math.round(o.window.s * o.plateHeight));
  const base = await sharp(o.plate).extract({ left, top, width: w, height: h }).resize(W, H, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
  const words = await sceneOverlay({ width: W, height: H, zones: o.zones, text: o.name, sub: "", price: o.price, textStyle: o.textStyle, subtitles: false, brand: o.brand, layout: o.layout, words: o.words, ...(o.size ? { size: o.size } : {}), style: o.style ?? null, ink: o.ink ?? null, headline: o.headline ?? null, latin: o.latin ?? false });
  const logo = await logoOverlay({ width: W, height: H, zone: o.zones.logo, brand: o.brand });
  return sharp(base).composite([{ input: words }, ...(logo ? [{ input: logo }] : [])]).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
}

/* ---------- (A8 re-test 2) one-line headlines ---------- */

/** A one-line headline's side padding in its pill (em): tighter than the two-line one's, so ~22 letters fit at ~3 %. */
export const PAD_ONE = 0.3;

const capCache = new Map<string, number>();
/** The font's cap height as a share of its size (the ink of "H" drawn by Pango), measured once per font. */
export async function capRatio(font: string, style = "Heavy", fontfile?: string): Promise<number> {
  const key = `${font}|${style}`;
  const hit = capCache.get(key);
  if (hit) return hit;
  const size = 200;
  const { data, info } = await sharp({ text: { text: `<span foreground="#ffffff">H</span>`, font: `${font} ${style} ${size}`, dpi: 72, rgba: true, ...(fontfile ? { fontfile } : {}) } }).raw().toBuffer({ resolveWithObject: true });
  let top = -1, bottom = -1;
  for (let y = 0; y < info.height; y++) {
    let ink = false;
    for (let x = 0; x < info.width && !ink; x++) ink = data[(y * info.width + x) * info.channels + 3] > 128;
    if (ink) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  const r = top >= 0 ? (bottom - top + 1) / size : 0.714;
  capCache.set(key, r);
  return r;
}

/** How wide a line is at `size` px (Pango, never wrapped). */
async function lineWidth(t: string, font: string, size: number, style = "Heavy", tracking = 0, fontfile?: string): Promise<number> {
  const ls = tracking ? ` letter_spacing="${Math.round(tracking * size * 1024)}"` : "";
  const { info } = await sharp({ text: { text: `<span${ls}>${esc(t)}</span>`, font: `${font} ${style} ${Math.round(size)}`, dpi: 72, width: 100_000, rgba: true, ...(fontfile ? { fontfile } : {}) } }).png().toBuffer({ resolveWithObject: true });
  return info.width;
}

/** (A8 re-test 2) A product scene's headline on ONE line: the size (px) whose cap height is HEADLINE_CAP.max of the
 *  frame, shrinking down to HEADLINE_CAP.min while the words don't fit the headline zone (with the pill's padding and a
 *  number badge); a line that doesn't fit at the smallest size loses words from its end (a trailing little word too),
 *  and with fewer than two words left `fallback` (the product's name) is used, shortened the same way. Both renderers
 *  draw the returned words at the returned size. */
export async function fitHeadline(words: string, o: { width: number; height: number; zone: Frac; font: string; side?: boolean; badge?: boolean; fallback?: string; weak?: readonly string[]; style?: string; upper?: boolean; tracking?: number; fontfile?: string; pad?: number }): Promise<{ text: string; size: number; cap: number }> {
  const style = o.style ?? "Heavy";
  const cap = await capRatio(o.font, style, o.fontfile);
  const max = (HEADLINE_CAP.max * o.height) / cap, min = (HEADLINE_CAP.min * o.height) / cap;
  // one line, so a Lookbook side tag may use the row's width as a centred line does (it is left-aligned, not narrower)
  const avail = o.zone.w * o.width * 0.96;
  // (A8.5) a look's headline has no pill (only a soft scrim when needed): a smaller side padding
  const extra = 2 * (o.pad ?? PAD_ONE) + (o.badge ? 1.5 : 0);
  const sizeFor = async (t: string) => {
    const per = (await lineWidth(o.upper ? t.toUpperCase() : t, o.font, 100, style, o.tracking ?? 0, o.fontfile)) / 100;
    return avail / (per + extra);
  };
  // (A8 re-test 2) the whole line, else its leading clauses (cut only at punctuation, never inside a phrase), else the
  // product's name the same way; the first that fits at the smallest size wins, as large as it fits
  const attempt = async (t: string): Promise<{ text: string; size: number } | null> => {
    for (const line of headlineCuts(t, o.weak ?? [])) {
      const s = await sizeFor(line);
      if (s >= min) return { text: line, size: Math.min(max, s) };
    }
    return null;
  };
  const t = words.replace(/\s+/g, " ").trim();
  if (!t) return { text: "", size: max, cap };
  const got = (await attempt(t)) ?? (o.fallback?.trim() ? await attempt(o.fallback) : null);
  if (got) return { ...got, cap };
  // (A8.5 review) nothing fits at the smallest size: the product's name (else the line) WHOLE, never words dropped
  // ("Rose Eau de" is not a name), on one line at the size it fits; a look narrows its letter spacing before this
  // A name longer than the row even at NAME_FLOOR × the smallest size (a very long one) loses its last words, the
  // only cut left; never below that size.
  const whole = (o.fallback?.replace(/\s+/g, " ").trim() || t).replace(/[\s,;:·•\-–—&+/]+$/u, "");
  const floor = min * NAME_FLOOR;
  if ((await sizeFor(whole)) >= floor) return { text: whole, size: Math.min(max, await sizeFor(whole)), cap };
  const words2 = whole.split(" ");
  while (words2.length > 1 && (await sizeFor(words2.join(" "))) < floor) words2.pop();
  const last = words2.join(" ").replace(/[\s,;:·•\-–—&+/]+$/u, "");
  return { text: last, size: Math.max(8, Math.min(max, await sizeFor(last))), cap };
}

/** (A8.5 review) A product's name may go this far below the smallest headline size (cap height 3 % → 2.1 %) to stay
 *  whole on one line. */
export const NAME_FLOOR = 0.7;

/* ---------- (A8.5) the looks' type ---------- */

/** (A8.5 review) A look's rule under the headline: short and clearly apart from it (a wide one close under the
 *  words read as an underline of a few of them). Shares of the font size and of the frame width. */
export const RULE_GAP = 0.6, RULE_WIDTH = 0.07;

/** Light words (they get a soft shadow; dark words on a light set look muddy with one). */
const lightInk = (hex: string) => {
  const v = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return (0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255 > 0.55;
};

/** The pad a look's headline keeps on each side (em): no pill, only a soft scrim when the background needs one. */
export const LOOK_PAD = 0.12;

/** The faces a look's words use: the look's bundled fonts for Latin-script words, else the market pack's font. */
export function lookFaces(style: RenderLook, brand: RenderBrand, latin: boolean) {
  if (!latin) return { head: { font: brand.displayFont, style: "Heavy", file: undefined as string | undefined }, body: { font: brand.textFont, style: "Semi-Bold", file: undefined as string | undefined }, upper: false, tracking: 0 };
  const d = fontFace(style.type.display.font, style.type.display.weight), t = fontFace(style.type.text.font, style.type.text.weight);
  return { head: { font: d.family, style: d.style, file: d.path as string | undefined }, body: { font: t.family, style: t.style, file: t.path as string | undefined }, upper: style.type.upper, tracking: style.type.tracking };
}

/** The headline's measuring options for a look (fitHeadline): its font, capitals, letter spacing and padding. */
export async function lookHeadlineFont(style: RenderLook | null | undefined, brand: RenderBrand, latin: boolean): Promise<{ font: string; style?: string; upper?: boolean; tracking?: number; fontfile?: string; pad?: number }> {
  if (!style) return { font: brand.displayFont };
  const ok = latin && (await registerFonts());
  const f = lookFaces(style, brand, ok);
  return { font: f.head.font, style: f.head.style, upper: f.upper, tracking: f.tracking, ...(f.head.file ? { fontfile: f.head.file } : {}), pad: LOOK_PAD };
}

const svgRect = (w: number, h: number, fill: string, opacity: number, r: number, blur = 0) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><filter id="b" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="${blur}"/></filter></defs><rect x="${blur * 2}" y="${blur * 2}" width="${Math.max(1, w - blur * 4)}" height="${Math.max(1, h - blur * 4)}" rx="${r}" fill="${fill}" fill-opacity="${opacity}"${blur ? ` filter="url(#b)"` : ""}/></svg>`);

/** Words filled with the look's metal gradient (light → accent → light, top to bottom) through their own shape. */
async function metal(png: Buffer, w: number, h: number, light: string, accent: string): Promise<Buffer> {
  const grad = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="0.48" stop-color="${accent}"/><stop offset="0.62" stop-color="${accent}"/><stop offset="1" stop-color="${light}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`);
  return sharp(grad).composite([{ input: png, blend: "dest-in" }]).png().toBuffer();
}

/** (A8.5) One scene's words in its look: the headline in the look's type (capitals, letter spacing, a metal or solid
 *  fill, a thin rule), close above the product; the price as the look says (plain words between rules, a pill, a
 *  block) or the subtitle; each in the ink code measured on this scene's background (a soft scrim only where the
 *  background alone can't give MIN_CONTRAST). The same layout as the Remotion template. */
async function lookOverlay(o: { width: number; height: number; zones: Record<string, Frac>; text: string; sub: string; price: string | null; subtitles: boolean; brand: RenderBrand; layout?: "product" | "card"; words?: "centre" | "side"; look?: number; tip?: number; size?: number; style: RenderLook; ink: { head: Ink; row: Ink }; headline?: Frac | null; latin?: boolean }): Promise<Buffer> {
  const { width: W, height: H, brand, style, ink } = o;
  const layers: OverlayOptions[] = [];
  const ok = !!o.latin && (await registerFonts());
  const faces = lookFaces(style, brand, ok);
  const card = o.layout === "card";
  const side = o.words === "side" && !card;
  const raw = o.text.trim();
  const words = faces.upper ? raw.toUpperCase() : raw;
  if (words) {
    const pz = o.zones.product;
    const zone: Frac = card ? { x: pz.x + pz.w * 0.06, y: pz.y + pz.h * 0.2, w: pz.w * 0.88, h: pz.h * 0.6 } : o.headline ?? o.zones.headline;
    const b = px(zone, W, H);
    const one = !card && !!o.size;
    const fit = one ? { size: o.size!, lines: 1 } : fitText(words, { w: b.w * 0.9, h: b.h * 0.92 }, H, card ? CARD_HEADLINE_MAX : HEADLINE_MAX, card ? 4 : 2);
    const fill = style.type.fill === "metal" ? "#ffffff" : ink.head.colour;
    let t = await text(words, { w: Math.round(b.w * 0.94), h: Math.round(b.h * 0.92) }, faces.head.font, fill, brand.rtl, faces.head.style, fit.size, one, { tracking: faces.tracking, fontfile: faces.head.file });
    if (style.type.fill === "metal") t = { ...t, png: await metal(t.png, t.width, t.height, style.light, style.accent) };
    const badge = o.tip ?? o.look;
    const bs = badge ? Math.round(fit.size * 1.05) : 0;
    const gapB = bs ? Math.round(fit.size * 0.3) : 0;
    const ruleH = style.type.rule ? Math.max(2, Math.round(H * 0.0016)) : 0;
    const ruleGap = ruleH ? Math.round(fit.size * RULE_GAP) : 0;
    const groupW = t.width + bs + gapB, groupH = t.height + ruleGap + ruleH;
    const left = side ? (brand.rtl ? b.x + b.w - groupW : b.x) : b.x + Math.round((b.w - groupW) / 2);
    const top = b.y + Math.round((b.h - groupH) / 2);
    if (ink.head.scrim) {
      const pad = Math.round(fit.size * 0.5);
      layers.push({ input: svgRect(groupW + pad * 2, groupH + pad, ink.head.scrim.colour, ink.head.scrim.alpha, Math.round(fit.size * 0.4), Math.round(fit.size * 0.12)), left: left - pad, top: top - Math.round(pad / 2) });
    } else if (style.type.fill === "metal" || lightInk(ink.head.colour)) {
      // a whisper of shadow keeps light or metal words crisp on busy sets (never a box; dark words need none)
      const dark = await text(words, { w: Math.round(b.w * 0.94), h: Math.round(b.h * 0.92) }, faces.head.font, "#000000", brand.rtl, faces.head.style, fit.size, one, { tracking: faces.tracking, fontfile: faces.head.file });
      const sh = await sharp(dark.png).blur(Math.max(1, H * 0.003)).linear(0.35, 0).png().toBuffer();
      layers.push({ input: sh, left: left + bs + gapB, top: top + Math.max(1, Math.round(H * 0.0012)) });
    }
    let x = left;
    if (bs) {
      const n = await text(String(badge), { w: bs, h: Math.round(bs * 0.7) }, faces.head.font, inkOn(style.accent), false, faces.head.style, fit.size * 0.6, false, { fontfile: faces.head.file });
      layers.push({ input: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${bs}" height="${bs}"><circle cx="${bs / 2}" cy="${bs / 2}" r="${bs / 2}" fill="${style.accent}"/></svg>`)).composite([{ input: n.png, left: Math.max(0, Math.round((bs - n.width) / 2)), top: Math.max(0, Math.round((bs - n.height) / 2)) }]).png().toBuffer(), left: x, top: top + Math.round((t.height - bs) / 2) });
      x += bs + gapB;
    }
    layers.push({ input: t.png, left: x, top });
    if (ruleH) {
      const rw = Math.round(W * RULE_WIDTH);
      layers.push({ input: svgRect(rw, ruleH, style.type.fill === "metal" ? style.accent : ink.head.colour, 0.9, 0), left: side ? x : x + Math.round((t.width - rw) / 2), top: top + t.height + ruleGap });
    }
  }
  const row = px(o.zones.price, W, H);
  if (o.price?.trim()) {
    const size = Math.min(H * PRICE_SIZE, row.h * 0.72);
    const kind = style.type.price;
    const colour = kind === "plain" ? (style.type.fill === "metal" ? "#ffffff" : ink.row.colour) : style.priceInk;
    let t = await text(o.price.trim(), { w: Math.round(row.w * 0.7), h: Math.round(row.h * 0.8) }, faces.head.font, colour, brand.rtl, faces.head.style, size, false, { tracking: faces.tracking * 0.5, fontfile: faces.head.file });
    if (kind === "plain" && style.type.fill === "metal") t = { ...t, png: await metal(t.png, t.width, t.height, style.light, style.accent) };
    const padX = kind === "plain" ? Math.round(W * 0.03) : Math.round(W * 0.05);
    const pw = t.width + 2 * padX, ph = Math.min(row.h, t.height + Math.round(H * 0.012));
    const left = brand.rtl ? row.x + row.w - pw : row.x + Math.round((row.w - pw) / 2);
    const top = row.y + Math.round((row.h - ph) / 2);
    if (kind === "plain") {
      if (ink.row.scrim) layers.push({ input: svgRect(pw + 2 * padX, ph, ink.row.scrim.colour, ink.row.scrim.alpha, Math.round(ph / 2), Math.round(ph * 0.1)), left: left - padX, top });
      const rw = Math.round(W * 0.06), rh = Math.max(2, Math.round(H * 0.0014));
      const ruleCol = style.type.fill === "metal" ? style.accent : ink.row.colour;
      layers.push({ input: svgRect(rw, rh, ruleCol, 0.85, 0), left: Math.max(0, left - rw), top: top + Math.round(ph / 2) });
      layers.push({ input: svgRect(rw, rh, ruleCol, 0.85, 0), left: Math.min(W - rw, left + pw), top: top + Math.round(ph / 2) });
    } else layers.push({ input: svgRect(pw, ph, style.priceFill, 1, kind === "pill" ? Math.round(ph / 2) : Math.round(ph * 0.08)), left, top });
    layers.push({ input: t.png, left: left + Math.round((pw - t.width) / 2), top: top + Math.round((ph - t.height) / 2) });
  } else if (o.subtitles && o.sub.trim()) {
    const size = fitText(o.sub.trim(), { w: row.w * 0.92, h: row.h * 0.9 }, H, SUBTITLE_SIZE, 2, 1.22).size;
    const t = await text(o.sub.trim(), { w: Math.round(row.w * 0.92), h: Math.round(row.h * 0.9) }, faces.body.font, ink.row.colour, brand.rtl, faces.body.style, size, false, { fontfile: faces.body.file });
    const pw = t.width + Math.round(W * 0.04), ph = Math.min(row.h, t.height + Math.round(H * 0.008));
    const left = brand.rtl ? row.x + row.w - pw : row.x + Math.round((row.w - pw) / 2);
    const top = row.y + Math.round((row.h - ph) / 2);
    if (ink.row.scrim) layers.push({ input: svgRect(pw, ph, ink.row.scrim.colour, ink.row.scrim.alpha, Math.round(H * 0.01), Math.round(H * 0.002)), left, top });
    layers.push({ input: t.png, left: left + Math.round((pw - t.width) / 2), top: top + Math.round((ph - t.height) / 2) });
  }
  return sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toBuffer();
}
