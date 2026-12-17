/* The image engine's pure rules (A7, specs/ai/architecture.md §21). Shared by the API, the worker, the web app and the
   mock: which sizes a post's image is made in (from the platform registry, never a platform name), where the product,
   the logo, the headline and the price go on each size, which background scene fits (season from the market pack,
   the business category, the brand's colours), the background-only scene prompt, the honest label a person reads,
   and the pixel-check thresholds.

   The hard rule: the product's pixels are always the real photo (the cut-out). No model ever draws the product. */
import { registry } from "../platforms/registry";
import type { Format, PlatformId } from "../platforms/types";
import { markets } from "../markets/registry";
import { seasonOn } from "./research";
import type { CapScope } from "./ai";
import type { Season } from "../markets/language-facts";

export type { Season };

/** What the image is: the product cut-out on a background scene, the original photo in a frame (no cut-out), or a
 *  template card with words only (no product photo, tips, quotes). */
export type ImageKind = "scene" | "framed" | "card";

/** Why a simpler image stands in (set by code, shown to the person):
 *  - `no_cutout`: no background-removal service is set up · `cutout_limit`: its monthly or daily limit is used up
 *  - `cutout_failed`: it failed this time · `cap`: the workspace's AI budget is used up
 *  - `scene_failed`: the AI scene service failed, a scene from our library stands in
 *  - `check_failed`: the product-pixel check failed, so the photo is shown framed instead
 *  - `no_photo`: the product has no photo yet (a template card) */
export type ImageFallback = "no_cutout" | "cutout_limit" | "cutout_failed" | "cap" | "scene_cap" | "scene_failed" | "check_failed" | "no_photo";

export type ImageRender = { ratio: string; mediaId: string; width: number; height: number; src?: string; thumb?: string };

/** The product-pixel check (code, after encoding): mean and 99th-percentile difference (0–255) of the product's
 *  opaque pixels against the photo, and the share of pixels compared. */
export type ImageCheck = { status: "pass" | "fail" | "skip"; mean: number; p99: number; pixels: number; note: string };

export type PostImage = {
  runId: string | null;
  at: string;
  kind: ImageKind;
  /** Where the background came from: our scene library (procedural or files), the AI scene service, or none (card). */
  scene: { provider: "library" | "openai" | "fake" | "none"; id: string; label: string };
  /** The cut-out: which service made it and whether it came from the cache (made once per product photo). */
  cutout: { provider: string; cached: boolean } | null;
  fallback: ImageFallback | null;
  capScope?: CapScope;
  /** The worst render's check. */
  check: ImageCheck;
  renders: ImageRender[];
  /** What it cost (micro-dollars): cut-out (first use of a photo) + AI scene. */
  costMicros: number;
  /** "Another image" counts up: the next scene in the library, a new AI scene. */
  attempt: number;
};

/* ---------- sizes from the registry ---------- */

/** Formats that carry an image the engine makes (text posts have none; reels and videos are A8's). */
export const IMAGE_FORMATS: readonly Format[] = ["image", "carousel", "story"];
export const imageFormat = (f: Format) => IMAGE_FORMATS.includes(f);

/** Every image ratio the post's platforms take (from their manifests), most common first, no repeats. A story is
 *  only its tallest ratio. */
export function imageRatios(platforms: readonly PlatformId[], format: Format): string[] {
  const counts = new Map<string, number>();
  for (const id of platforms) {
    const m = registry.manifest(id);
    for (const r of m.media.image?.ratios ?? []) counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  const all = [...counts.entries()].sort((a, b) => b[1] - a[1] || ratioValue(a[0]) - ratioValue(b[0])).map(([r]) => r);
  if (format === "story") {
    const tall = [...all].sort((a, b) => ratioValue(a) - ratioValue(b))[0];
    return tall ? [tall] : ["9:16"];
  }
  return all.length ? all : ["1:1"];
}

export function ratioValue(r: string): number {
  const [w, h] = r.split(":").map(Number);
  return w > 0 && h > 0 ? w / h : 1;
}

/** Pixel size for a ratio: the long edge `long` (1440 by default; platforms take up to their own limits and the
 *  publish step makes their copy), both sides even. */
export function renderSize(ratio: string, long = 1440): { width: number; height: number } {
  const v = ratioValue(ratio);
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return v >= 1 ? { width: even(long), height: even(long / v) } : { width: even(long * v), height: even(long) };
}

/** The render closest to a ratio (a post version's own ratio), or null. */
export function renderFor(image: Pick<PostImage, "renders"> | null | undefined, ratio: string): ImageRender | null {
  if (!image?.renders.length) return null;
  const want = Math.log(ratioValue(ratio));
  return [...image.renders].sort((a, b) => Math.abs(Math.log(ratioValue(a.ratio)) - want) - Math.abs(Math.log(ratioValue(b.ratio)) - want))[0];
}

/* ---------- layout ---------- */

export type Box = { x: number; y: number; w: number; h: number };
export type LogoPlace = "never" | "corner" | "big";
export type Layout = {
  /** Where the product (or the framed photo) may go: it is fitted inside and stands on the box's bottom edge. */
  product: Box;
  headline: Box | null;
  price: Box | null;
  logo: Box | null;
  /** Where the "floor" of the scene meets the wall (a share of the height). */
  horizon: number;
};

/** Safe margins: a story's top and bottom carry the platform's own buttons, so nothing of ours goes there. */
function safe(width: number, height: number) {
  const tall = height / width > 1.6;
  return { top: Math.round(height * (tall ? 0.14 : 0.06)), bottom: Math.round(height * (tall ? 0.2 : 0.06)), side: Math.round(width * 0.06) };
}

/** Where everything goes on one size. The product box never overlaps the logo, headline or price (code checks this
 *  again on the result). */
export function layoutFor(width: number, height: number, o: { headline: boolean; price: boolean; logo: LogoPlace }): Layout {
  const m = safe(width, height);
  const wide = width / height > 1.3;
  const inner: Box = { x: m.side, y: m.top, w: width - 2 * m.side, h: height - m.top - m.bottom };
  const logoSize = Math.round(Math.min(width, height) * (o.logo === "big" ? 0.16 : 0.1));
  if (wide) {
    // Text on the left third, the product on the right two thirds.
    const textW = Math.round(inner.w * 0.38);
    const product: Box = { x: inner.x + textW + Math.round(inner.w * 0.04), y: inner.y + Math.round(inner.h * 0.04), w: inner.w - textW - Math.round(inner.w * 0.04), h: Math.round(inner.h * 0.92) };
    const logo = o.logo === "never" ? null : { x: inner.x, y: inner.y, w: logoSize, h: logoSize };
    const top = logo ? logo.y + logo.h + Math.round(inner.h * 0.05) : inner.y;
    const headline = o.headline ? { x: inner.x, y: top, w: textW, h: Math.round(inner.h * 0.42) } : null;
    const price = o.price ? { x: inner.x, y: inner.y + inner.h - Math.round(inner.h * 0.2), w: textW, h: Math.round(inner.h * 0.2) } : null;
    return { product, headline, price, logo, horizon: 0.7 };
  }
  const logo = o.logo === "never" ? null : { x: inner.x, y: inner.y, w: logoSize, h: logoSize };
  const headH = o.headline ? Math.round(inner.h * 0.16) : 0;
  const headline = o.headline ? { x: inner.x + (logo ? logoSize + Math.round(inner.w * 0.04) : 0), y: inner.y, w: inner.w - (logo ? logoSize + Math.round(inner.w * 0.04) : 0), h: headH } : null;
  const topUsed = Math.max(logo ? logo.h : 0, headH);
  const priceH = o.price ? Math.round(inner.h * 0.1) : 0;
  const gap = Math.round(inner.h * 0.03);
  const productTop = inner.y + topUsed + (topUsed ? gap : 0);
  const productBottom = inner.y + inner.h - (priceH ? priceH + gap : 0);
  const product: Box = { x: inner.x + Math.round(inner.w * 0.08), y: productTop, w: Math.round(inner.w * 0.84), h: productBottom - productTop };
  const price = o.price ? { x: inner.x, y: inner.y + inner.h - priceH, w: inner.w, h: priceH } : null;
  return { product, headline, price, logo, horizon: 0.66 };
}

export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Fits a w×h item inside a box (never enlarged more than `maxScale`), centred, standing on the box's bottom. */
export function fitInBox(w: number, h: number, box: Box, maxScale = 3): Box {
  const s = Math.min(box.w / w, box.h / h, maxScale);
  const fw = Math.max(1, Math.round(w * s));
  const fh = Math.max(1, Math.round(h * s));
  return { x: box.x + Math.round((box.w - fw) / 2), y: box.y + box.h - fh, w: fw, h: fh };
}

/* ---------- scenes ---------- */

export type SceneMood = "calm" | "warm" | "fresh" | "bold";

/** What the scene should be. Built by code from the workspace and the post; no country, platform or language names. */
export type SceneBrief = {
  /** The business category (an onboarding starter id: "fashion", "food", …). */
  category: string;
  season: Season | null;
  mood: SceneMood;
  /** The brand's colours (hex), first = main. */
  colors: string[];
  /** The ratio the scene is made for. */
  ratio: string;
  /** "Another image" counts up, so the next pick is a different scene. */
  attempt: number;
  /** A stable number per post, so two posts don't all get the first scene. */
  seed: number;
};

/** The season where the business sells, on the post's day (market pack: north, south or none). */
export function seasonFor(date: string, country: string): Season | null {
  return seasonOn(date, markets.seasonsFor(country));
}

const hex = (c: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};

/** Warm or cool from the brand's main colour; "bold" for very saturated brands; "calm" without a colour. */
export function moodFor(colors: readonly string[]): SceneMood {
  const c = colors.map(hex).find(Boolean);
  if (!c) return "calm";
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  const sat = max ? (max - min) / max : 0;
  if (sat > 0.75 && max > 150) return "bold";
  if (sat < 0.15) return "calm";
  return c.r >= c.b ? "warm" : "fresh";
}

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A scene the library can offer (procedural or a file dropped into the library folder). */
export type SceneEntry = { id: string; label: string; seasons: Season[]; categories: string[]; moods: SceneMood[]; ratios?: string[] };

/** Ranks library scenes for a brief: season fit, category fit, mood fit, then (for files) shape fit; ties broken by
 *  the post's seed, and "Another image" walks down the list. */
export function pickScene<T extends SceneEntry>(entries: readonly T[], brief: SceneBrief, exclude: readonly string[] = []): T {
  if (!entries.length) throw new Error("The scene library is empty.");
  const score = (e: T) =>
    (e.seasons.length === 0 ? 1 : brief.season && e.seasons.includes(brief.season) ? 3 : -4) +
    (e.categories.includes(brief.category) ? 2 : e.categories.includes("*") ? 1 : -2) +
    (e.moods.includes(brief.mood) ? 1 : 0) +
    (e.ratios?.length ? (e.ratios.includes(brief.ratio) ? 1 : -1) : 0);
  const ranked = [...entries].sort((a, b) => score(b) - score(a) || ((hashSeed(a.id) ^ brief.seed) >>> 0) - ((hashSeed(b.id) ^ brief.seed) >>> 0) || a.id.localeCompare(b.id));
  const best = score(ranked[0]);
  // the top band (scores within 2 of the best) is where "Another image" walks; outside it a scene doesn't fit
  const band = ranked.filter((e) => score(e) >= best - 2);
  const fresh = band.filter((e) => !exclude.includes(e.id));
  const pool = fresh.length ? fresh : band;
  return pool[brief.attempt % pool.length];
}

/** Category words for the background-only prompt (no products, no people, no text). Unknown categories get the
 *  neutral studio. Words describe surfaces and light only. */
const CATEGORY_SURFACES: Record<string, string> = {
  fashion: "a soft fabric-draped plinth and a plain wall",
  food: "a clean kitchen table top with a linen cloth",
  beauty: "a smooth stone slab and a soft pastel wall",
  fitness: "a matte rubber floor and a bright clean wall",
  electronics: "a sleek matte desk surface and a soft gradient wall",
  other: "a simple wooden table top and a plain wall",
};
const SEASON_LIGHT: Record<Season, string> = {
  winter: "cool, soft winter daylight",
  spring: "fresh, soft spring morning light",
  summer: "warm, bright summer light",
  autumn: "warm, low autumn light",
};
const MOOD_WORDS: Record<SceneMood, string> = { calm: "calm and minimal", warm: "warm and inviting", fresh: "fresh and airy", bold: "bold and confident" };

/** The background-only prompt for an AI scene service. It asks for an empty scene: the real product photo is placed on
 *  it by our code afterwards, so the prompt never describes the product and forbids objects, people and text. */
export function scenePrompt(b: SceneBrief): string {
  const surface = CATEGORY_SURFACES[b.category] ?? "a simple studio table top and a seamless backdrop";
  const light = b.season ? SEASON_LIGHT[b.season] : "soft, even studio light";
  const colours = b.colors.filter((c) => hex(c)).slice(0, 2);
  return [
    `An empty product photography background: ${surface}, ${MOOD_WORDS[b.mood]}, lit by ${light} from the upper left.`,
    "The lower middle of the frame is an empty, flat surface where an item will be placed later; leave it completely clear.",
    colours.length ? `Use a colour palette that goes with ${colours.join(" and ")} without being loud.` : "Use a neutral, gentle colour palette.",
    "Photorealistic, shallow depth of field on the background, no objects, no products, no props in the centre, no people, no hands, no text, no letters, no logos, no watermarks.",
  ].join(" ");
}

/* ---------- honest labels ---------- */

const FALLBACK_TEXT: Record<ImageFallback, string> = {
  no_cutout: "Background removal isn't set up, so your photo is shown in a frame.",
  cutout_limit: "The background-removal limit is reached, so your photo is shown in a frame.",
  cutout_failed: "Background removal didn't work this time, so your photo is shown in a frame.",
  cap: "This workspace's AI budget is used up, so your photo is shown in a frame (no AI).",
  scene_cap: "This workspace's AI budget is used up, so the background is from our scene library (no AI).",
  scene_failed: "The AI scene service didn't answer, so the background is from our scene library.",
  check_failed: "The product check didn't pass on the new scene, so your photo is shown in a frame instead.",
  no_photo: "This product has no photo yet, so this is a template card. Add a photo for a product image.",
};

/** The sentence under the image: what it is, and why a simpler version stands in. Written by code, never by a model. */
export function imageLabel(img: Pick<PostImage, "kind" | "fallback" | "scene">): string {
  const what =
    img.kind === "scene" ? `Your product photo, cut out and placed on ${img.scene.provider === "openai" ? "an AI-made background" : `a background from our library (${img.scene.label})`}.`
      : img.kind === "framed" ? "Your product photo in a frame on a plain background."
        : "A template card with your brand colours (no AI).";
  return img.fallback ? `${what} ${FALLBACK_TEXT[img.fallback]}` : what;
}

/** A short badge for the image: "Product untouched" when the check passed. */
export function imageBadge(img: Pick<PostImage, "kind" | "check">): string | null {
  if (img.kind === "card") return "Template card";
  return img.check.status === "pass" ? "Product untouched" : img.check.status === "fail" ? "Product check failed" : null;
}

/* ---------- the pixel check ---------- */

/** After JPEG encoding the product's pixels may differ by a little (compression), never by more: the mean difference
 *  must stay under 3 (of 255) and the 99th percentile under 32, or under what JPEG alone does to this product with a
 *  margin (`jpegLimits`, for fine textures). A changed or covered product goes far above both. */
export const PIXEL_LIMITS = { mean: 3, p99: 32 } as const;

/** The limits for one product: what JPEG alone does to this cut-out (encoded by itself the same way) with a margin,
 *  never below PIXEL_LIMITS. A drawn-over or recoloured product goes far above these too. */
export function jpegLimits(alone: { mean: number; p99: number }): { mean: number; p99: number } {
  return { mean: Math.max(PIXEL_LIMITS.mean, alone.mean * 1.5 + 1), p99: Math.max(PIXEL_LIMITS.p99, alone.p99 + 16) };
}

export function pixelVerdict(r: { mean: number; p99: number; pixels: number }, limits: { mean: number; p99: number } = PIXEL_LIMITS): ImageCheck {
  if (r.pixels <= 0) return { status: "skip", mean: 0, p99: 0, pixels: 0, note: "No product area to check." };
  const ok = r.mean <= limits.mean && r.p99 <= limits.p99;
  return {
    status: ok ? "pass" : "fail",
    mean: Math.round(r.mean * 100) / 100,
    p99: Math.round(r.p99),
    pixels: r.pixels,
    note: ok ? "The product's pixels match your photo." : "The product area doesn't match your photo.",
  };
}

/** The gate's line for the image (shared/rules/quality.ts uses it when the post has an image made by the engine). */
export function imageGateCheck(img: Pick<PostImage, "kind" | "check" | "fallback"> | null | undefined): { label: string; status: "pass" | "fail" | "warn"; note?: string } | null {
  if (!img || img.kind === "card") return null;
  if (img.check.status === "fail") return { label: "Product photo is unchanged", status: "fail", note: "The product area doesn't match your photo. Make a new image." };
  return { label: "Product photo is unchanged", status: "pass", note: img.kind === "framed" ? "Your photo, framed" : "Only the background was changed (checked pixel by pixel)" };
}
