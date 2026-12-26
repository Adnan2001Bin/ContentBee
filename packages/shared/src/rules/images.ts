/* The image engine's pure rules (A7, specs/ai/architecture.md §21). Shared by the API, the worker, the web app and the
   mock: which sizes a post's image is made in (from the platform registry, never a platform name), where the product,
   the logo, the headline and the price go on each size, which background scene fits (season from the market pack,
   the business category, the brand's colours), the background-only scene prompt, the honest label a person reads,
   and the pixel-check thresholds.

   The hard rule: the product's pixels are always the real photo (the cut-out). No model ever draws the product. */
import type { StillDesign, PhotoTipsResult } from "./still-design";
import { registry } from "../platforms/registry";
import type { Format, PlatformId } from "../platforms/types";
import { markets } from "../markets/registry";
import { seasonOn } from "./research";
import type { CapScope } from "./ai";
import type { Season } from "../markets/language-facts";
import { BRAND } from "../brand";

export type { Season };

/** What the image is: the product cut-out on a background scene, the original photo in a frame (no cut-out), or a
 *  template card with words only (no product photo, tips, quotes). */
export type ImageKind = "scene" | "framed" | "card";

/** Why a simpler image stands in (set by code, shown to the person):
 *  - `no_cutout`: no background-removal service is set up · `cutout_limit`: its monthly or daily limit is used up
 *  - `cutout_failed`: it failed this time · `cap`: the workspace's AI budget is used up
 *  - `scene_failed`: the AI scene service failed, a scene from our library stands in
 *  - `check_failed`: the product-pixel check failed, so the photo is shown framed instead
 *  - `no_photo`: the product has no photo yet (a template card)
 *  - `edge_cut`: the cut-out touches the photo's edge (part of the product, or something held or worn, is cut off), so
 *    the photo is shown framed (A7 browser test) · `owner_framed`: the owner chose "Show this photo framed" */
export type ImageFallback = "no_cutout" | "cutout_limit" | "cutout_failed" | "cap" | "scene_cap" | "scene_failed" | "check_failed" | "no_photo" | "edge_cut" | "owner_framed" | "mask_poor";

export type ImageRender = { ratio: string; mediaId: string; width: number; height: number; src?: string; thumb?: string };

/** The product-pixel check (code, after encoding): mean and 99th-percentile difference (0–255) of the product's
 *  opaque pixels against the photo, and the share of pixels compared. */
export type ImageCheck = {
  status: "pass" | "fail" | "skip"; mean: number; p99: number; pixels: number; note: string;
  /** (A7.5, owner decision 2026-12-19) The "recognisably the same product" measures (rules/still-design.ts SAME_PRODUCT). */
  same?: SameProductMeasures;
};
/** Silhouette overlap with the original mask (IoU), the box's aspect change, ΔE per dominant colour, edge-structure
 *  correlation inside the product (whole and the weakest detailed tile), and whether the frame shows the checked layer. */
/** deltaAB: per main colour, the colour shift without lightness (a, b only): hue and chroma, the colour itself. */
export type SameProductMeasures = { iou: number; aspect: number; deltaE: number[]; deltaAB?: number[]; halo?: number; labelHalo?: number; structure: number; tile: number; shown: boolean };

export type PostImage = {
  runId: string | null;
  at: string;
  kind: ImageKind;
  /** Where the background came from: our scene library (procedural or files), the AI scene service, or none (card). */
  scene: { provider: "library" | "openai" | "fake" | "none"; id: string; label: string };
  /** The cut-out: which service made it, whether it came from the cache (made once per product photo), and whether the
   *  service ran on its free test key (`sandbox`: its watermark can leave faint marks; never the key itself). */
  cutout: { provider: string; cached: boolean; sandbox?: boolean } | null;
  /** (A7 browser test) How much of each photo edge the cut-out touches (shares 0–1), when a cut-out was looked at. */
  edges?: EdgeContact | null;
  fallback: ImageFallback | null;
  capScope?: CapScope;
  /** The worst render's check. */
  check: ImageCheck;
  renders: ImageRender[];
  /** What it cost (micro-dollars): cut-out (first use of a photo) + AI scene. */
  costMicros: number;
  /** "Another image" counts up: the next scene in the library, a new AI scene. */
  attempt: number;
  /** (A7 browser test) The post's earlier scenes, newest first (at most RECENT_SCENES.product), so "Another image"
   *  doesn't come back to one of them. */
  history?: string[];
  /** (A7.5) The full creative config (rules/still-design.ts StillDesign): a re-render keeps it, "New image" picks
   *  another direction. Absent on cards and on images made before A7.5. */
  design?: StillDesign;
  /** (A7.5) The look shown, for the label and the rotation. */
  look?: { id: string; name: string; why: string[] };
  /** (A7.5) Friendly photo tips (never blocking) and the QA summary. */
  tips?: PhotoTipsResult | null;
  qa?: { ok: boolean; failed: string[]; tries: number } | null;
  /** (A7.5) The image this one replaced: kept (its renders stay) one level back, so the owner can go back to it. */
  previous?: { at: string; look: string | null; renders: ImageRender[] } | null;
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

/* ---------- the cut-out's edges and the owner's choice (A7 browser test) ---------- */

/** How much of each edge of the photo the cut-out touches: the share of that edge's pixels (0–1) that are solid. */
export type EdgeContact = { top: number; right: number; bottom: number; left: number };
export type Side = keyof EdgeContact;

/** A side counts as cut when more than 1% of it is solid product. Tuned on the 12 test photos: the seven with the whole
 *  product in frame touch no edge at all (0.0%); the pendant's chain leaves the frame on 1.6% of one side, the handbag's
 *  strap on 8.3%, the cake's fork and plate on 15%, the sneakers' legs on 76%, the T-shirts' rail on 100%. */
export const EDGE_LIMIT = 0.01;

/** The sides where the cut-out leaves the photo. */
export function edgeSides(e: EdgeContact | null | undefined): Side[] {
  if (!e) return [];
  return (["top", "right", "bottom", "left"] as const).filter((k) => e[k] > EDGE_LIMIT);
}

/** The owner's choice for a product photo: the cut-out on a new background, or the photo whole in a frame. null = follow
 *  the edge check. Saved per photo; every image path (the app, Autopilot, Telegram) respects it. */
export type CutoutChoice = "cutout" | "framed";

/** What a photo's image uses: the owner's choice first, else the edge check (a cut-out that leaves the photo is shown
 *  framed), else the cut-out. */
export function cutoutUse(choice: CutoutChoice | null | undefined, edges: EdgeContact | null | undefined): { use: CutoutChoice; why: "owner" | "edge" | "auto" } {
  if (choice) return { use: choice, why: "owner" };
  return edgeSides(edges).length ? { use: "framed", why: "edge" } : { use: "cutout", why: "auto" };
}

/** What the product sheet shows for a photo's cut-out. `src`: the cut-out file (null until one is made); `suggested`:
 *  the edge check's answer; `uses`: what images use now. `available`: a cut-out can be made (a service is set up). */
export type PhotoCutout = {
  mediaId: string;
  src: string | null;
  edges: EdgeContact | null;
  sides: Side[];
  suggested: CutoutChoice | null;
  choice: CutoutChoice | null;
  uses: CutoutChoice;
  available: boolean;
  /** Made with the service's free test key (its watermark can leave faint marks). */
  sandbox?: boolean;
  /** Why no cut-out could be made now (written by code). */
  note?: string;
};

/** What the product sheet shows for a photo (no service call): the kept cut-out (`src` from the caller), its edge check
 *  and the owner's choice, and what images use now. */
export function photoCutoutView(o: { mediaId: string; src: string | null; edges: EdgeContact | null; choice: CutoutChoice | null; available: boolean; sandbox?: boolean }): PhotoCutout {
  const sides = edgeSides(o.edges);
  return {
    mediaId: o.mediaId,
    src: o.src,
    edges: o.edges,
    sides,
    suggested: o.edges ? (sides.length ? "framed" : "cutout") : null,
    choice: o.choice,
    uses: cutoutUse(o.choice, o.edges).use,
    available: o.available,
    ...(o.sandbox ? { sandbox: true } : {}),
  };
}

/** The product sheet's sentence about a photo's cut-out. */
export function cutoutNote(c: Pick<PhotoCutout, "sides" | "choice" | "src">): string {
  if (c.choice === "framed") return "You chose to show this photo framed in images.";
  if (c.choice === "cutout") return c.sides.length ? "You chose the cut-out, even though part of it reaches the photo's edge." : "You chose the cut-out.";
  if (c.sides.length) return "Part of your product reaches the photo's edge, so images show it framed. Choose the cut-out if it looks right.";
  return c.src ? "Images use this cut-out on a new background." : "Images cut your product out of this photo and place it on a new background.";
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

/** (A8.5 review) The full-bleed placement of a product photo that is shown whole (its cut-out refused): the photo as
 *  large as fills the plate (cover), unless that would cut the product's box (px in the photo; null = the whole photo)
 *  or push it out of `zone` (px on the plate): then just large enough that the product's box fits the zone. Centred on
 *  the zone's middle, clamped so the photo covers the plate where it can. Returns the photo's box on the plate; where
 *  it doesn't cover the plate, the caller fills with the photo's own blurred extension. Pure. */
export function bleedPlace(photo: { width: number; height: number }, product: Box | null, plate: { width: number; height: number }, zone: Box): Box {
  const pb = product ?? { x: 0, y: 0, w: photo.width, h: photo.height };
  const cover = Math.max(plate.width / photo.width, plate.height / photo.height);
  const fit = Math.min(zone.w / pb.w, zone.h / pb.h);
  const s = Math.min(cover, fit);
  const w = Math.round(photo.width * s), h = Math.round(photo.height * s);
  // the product's centre on the zone's centre, then the photo pulled back over the plate's edges where it is larger
  let x = Math.round(zone.x + zone.w / 2 - (pb.x + pb.w / 2) * s);
  let y = Math.round(zone.y + zone.h / 2 - (pb.y + pb.h / 2) * s);
  const clampAxis = (v: number, size: number, frame: number, lo: number, hi: number) => (size >= frame ? Math.min(0, Math.max(frame - size, v)) : Math.max(lo, Math.min(hi, v)));
  // keep the product's box inside the zone while covering
  const pxLo = zone.x - pb.x * s, pxHi = zone.x + zone.w - (pb.x + pb.w) * s;
  const pyLo = zone.y - pb.y * s, pyHi = zone.y + zone.h - (pb.y + pb.h) * s;
  x = Math.round(clampAxis(x, w, plate.width, Math.min(pxLo, pxHi), Math.max(pxLo, pxHi)));
  y = Math.round(clampAxis(y, h, plate.height, Math.min(pyLo, pyHi), Math.max(pyLo, pyHi)));
  x = Math.round(Math.max(Math.min(pxLo, pxHi), Math.min(Math.max(pxLo, pxHi), x)));
  y = Math.round(Math.max(Math.min(pyLo, pyHi), Math.min(Math.max(pyLo, pyHi), y)));
  return { x, y, w, h };
}

/* ---------- scenes ---------- */

export type SceneMood = "calm" | "warm" | "fresh" | "bold";

/** What the scene should be. Built by code from the workspace and the post; no country, platform or language names. */
export type SceneBrief = {
  /** (A7.5) The look's environment for the production background (rules/still-design.ts stillScenePrompt). */
  style?: string;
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
  /** (A7 re-test) A cut-out will stand on this scene: surfaces seen from above (a flat lay) are picked less, because an
   *  upright product photographed from the side looks pasted onto them. Framed photos and cards don't mind. */
  standing?: boolean;
  /** (A8) A video: the product stands in every frame for seconds, so it needs a floor: a scene with a floor or a
   *  tabletop (a surface band that isn't a flat lay), or (A8 fix) a wall alone, which gets a floor made from its own
   *  texture (`needsFloor`). Flat lays only when nothing else fits. */
  floor?: boolean;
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

/** A scene the library can offer (procedural or a file dropped into the library folder). `photo`: a photographed scene
 *  (preferred over drawn ones when present); `surface`: the band of the photo's height (top, bottom shares) where a flat
 *  surface is visible, so the product can stand on it (null or missing: a backdrop with no surface line; [0, 1]: a
 *  surface seen from above); `light`: where the light comes from, when it is clear. */
export type SceneEntry = { id: string; label: string; seasons: Season[]; categories: string[]; moods: SceneMood[]; ratios?: string[]; photo?: boolean; surface?: [number, number] | null; light?: "left" | "right" | "top" };

/** "Another image" and new posts don't repeat a scene used for the same product among its last 6 images, nor one of
 *  the workspace's last 6 images (while other fitting scenes are left). */
export const RECENT_SCENES = { product: 6, workspace: 6 } as const;

/** Picks a library scene for a brief. A scene fits when its season is the post's (or it has none) and its category is
 *  the business's (or any). Photographed scenes are used when any fits, drawn ones otherwise. Among the fitting ones the
 *  season's own, the category's own and the mood's score higher, with a jitter from the post's seed and the attempt, so
 *  posts and "Another image" spread over the library; `exclude` (the product's and the workspace's recent scenes) is
 *  skipped while another fitting scene is left. */
/** A scene photo whose surface fills the frame from the top: seen from above (a flat lay), with no wall or horizon. */
export const isFlatLay = (e: Pick<SceneEntry, "surface">): boolean => !!e.surface && e.surface[0] <= 0.05;
/** How much a flat lay loses for a standing cut-out: a fitting backdrop or tabletop usually wins, a flat lay still comes
 *  up when the seed's jitter favours it or when the recent scenes leave nothing else. */
export const FLAT_LAY_PENALTY = 2;

/** (A8: A7 follow-up) A photographed backdrop with no surface (a wall only) looks floorless under a standing product: it
 *  loses a little (less than a flat lay), so wall + floor and tabletop scenes come first. */
export const WALL_ONLY_PENALTY = 0.75;
export const isWallOnly = (e: Pick<SceneEntry, "surface" | "photo">): boolean => !!e.photo && !e.surface;
/** (A8 fix) A video on this scene needs a floor made for it (a photographed wall with no surface). */
export const needsFloor = (e: Pick<SceneEntry, "surface" | "photo">): boolean => isWallOnly(e);

export function pickScene<T extends SceneEntry>(entries: readonly T[], brief: SceneBrief, exclude: readonly string[] = []): T {
  if (!entries.length) throw new Error("The scene library is empty.");
  const seasonOk = (e: T) => e.seasons.length === 0 || (!!brief.season && e.seasons.includes(brief.season));
  const categoryOk = (e: T) => e.categories.includes("*") || e.categories.includes(brief.category);
  const fitting = entries.filter((e) => seasonOk(e) && categoryOk(e));
  const photos = fitting.filter((e) => e.photo);
  const any = photos.length ? photos : fitting.length ? fitting : [...entries];
  // (A8 fix) a video takes floors and walls (a wall gets a made floor), so it rotates over many more scenes
  const floored = brief.floor ? any.filter((e) => (!!e.surface && !isFlatLay(e)) || isWallOnly(e)) : [];
  const base = floored.length ? floored : any;
  const fresh = base.filter((e) => !exclude.includes(e.id));
  // (A8: A7 follow-up) Every fitting scene was used lately: the ones used longest ago (the older half of the recent
  // list), not the best-scoring pair over and over, so a small library still rotates through all of its scenes.
  const age = (e: T) => exclude.indexOf(e.id);
  const oldest = [...base].filter((e) => e.id !== exclude[0]).sort((a, b) => age(b) - age(a)).slice(0, Math.max(1, Math.ceil(base.length / 2)));
  const pool = fresh.length ? fresh : oldest.length ? oldest : base;
  const score = (e: T) =>
    (brief.season && e.seasons.includes(brief.season) ? 2 : 0) +
    (e.categories.includes(brief.category) ? 1 : 0) +
    (e.moods.includes(brief.mood) ? 1 : 0) +
    (e.ratios?.length ? (e.ratios.includes(brief.ratio) ? 0.5 : -0.5) : 0) +
    (brief.standing && isFlatLay(e) ? -FLAT_LAY_PENALTY : 0) +
    (brief.standing && !brief.floor && isWallOnly(e) ? -WALL_ONLY_PENALTY : 0) +
    (brief.floor && !!e.surface && !isFlatLay(e) ? 0.4 : 0) +
    ((hashSeed(`${e.id}:${brief.seed}:${brief.attempt}`) % 1000) / 1000) * 2.5;
  return pool.reduce((best, e) => (score(e) > score(best) || (score(e) === score(best) && e.id < best.id) ? e : best), pool[0]);
}

/** Where a scene photo is cropped for one image (cover, never stretched): scaled to `width`×`height`, then the window at
 *  `left`,`top` of size `out`. With a surface band the product's floor line (`floorY`, px of the output) lands on the
 *  surface (zooming in a little when the band is too thin for this shape); the seed varies the zoom and the window's
 *  position, so the same scene looks different on two posts. */
export function sceneCrop(src: { width: number; height: number }, out: { width: number; height: number }, o: { surface?: [number, number] | null; floorY: number; seed: number }): { width: number; height: number; left: number; top: number; onSurface: boolean | null } {
  const s0 = Math.max(out.width / src.width, out.height / src.height);
  const zooms = [1, 1.08, 1.16];
  const fx = ((o.seed >>> 3) % 100) / 100;
  const fy = ((o.seed >>> 11) % 100) / 100;
  const at = (z: number) => {
    const width = Math.max(out.width, Math.round(src.width * s0 * z));
    const height = Math.max(out.height, Math.round(src.height * s0 * z));
    const left = Math.round((width - out.width) * (0.15 + 0.7 * fx));
    if (!o.surface) return { width, height, left, top: Math.round((height - out.height) * (0.2 + 0.6 * fy)), onSurface: null };
    const [a, b] = o.surface;
    // aim the floor line a little below the middle of the visible surface
    const want = (a + (b - a) * (0.45 + 0.2 * fy)) * height - o.floorY;
    const top = Math.round(Math.max(0, Math.min(height - out.height, want)));
    const y = (top + o.floorY) / height;
    return { width, height, left, top, onSurface: y >= a + (b - a) * 0.08 && y <= b - (b - a) * 0.04 };
  };
  const first = at(zooms[o.seed % zooms.length]);
  if (first.onSurface !== false) return first;
  for (let z = 1.1; z <= 2.2; z += 0.1) {
    const c = at(z);
    if (c.onSurface) return c;
  }
  return first;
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
  if (b.style) return [
    `An empty product photography background. ${b.style}`,
    "The stand or surface in the lower middle is completely empty: a product will be placed there later; leave it clear and in sharp focus.",
    colours.length ? `Use a colour palette that goes with ${colours.join(" and ")} without being loud.` : "Use a gentle, harmonious colour palette.",
    "Photorealistic, depth of field on the far background, no products, no people, no hands, no text, no letters, no logos, no watermarks.",
  ].join(" ");
  return [
    `An empty product photography background: ${surface}, ${MOOD_WORDS[b.mood]}, lit by ${light} from the upper left.`,
    "The lower middle of the frame is an empty, flat surface where an item will be placed later; leave it completely clear.",
    colours.length ? `Use a colour palette that goes with ${colours.join(" and ")} without being loud.` : "Use a neutral, gentle colour palette.",
    "Photorealistic, shallow depth of field on the background, no objects, no products, no props in the centre, no people, no hands, no text, no letters, no logos, no watermarks.",
  ].join(" ");
}

/* ---------- honest labels ---------- */

const FALLBACK_TEXT: Record<Exclude<ImageFallback, "cap" | "scene_cap">, string> = {
  no_cutout: "Background removal isn't set up, so your photo is shown in a frame.",
  cutout_limit: "The background-removal service's limit is reached, so your photo is shown in a frame.",
  cutout_failed: "Background removal didn't work this time, so your photo is shown in a frame.",
  scene_failed: "The AI scene service didn't answer, so the background is from our scene library.",
  check_failed: "The product check didn't pass on the new scene, so your photo is shown in a frame instead.",
  no_photo: "This product has no photo yet, so this is a template card. Add a photo for a product image.",
  edge_cut: "Part of your product reaches the photo's edge, so it's shown framed. If the cut-out looks right, choose it on the product's page.",
  owner_framed: "You chose to show this photo framed (on the product's page).",
  mask_poor: "The cut-out's outline wasn't clean enough, so your whole photo is shown on the set instead.",
};

/** Whose budget is used up, as the A2 cap messages say it: today's or this month's for the workspace, or ContentBee's
 *  shared one. Unknown scope: the workspace's. */
export function budgetWho(scope: CapScope | undefined): string {
  return scope === "day" ? "Today's AI budget for this workspace" : scope === "month" ? "This month's AI budget for this workspace" : scope === "global" ? `${BRAND.name}'s shared AI budget` : "This workspace's AI budget";
}

/** The sentence for one fallback (also the product sheet's note when no cut-out could be made). */
export function fallbackText(f: ImageFallback, scope: CapScope | undefined): string {
  if (f === "cap") return `${budgetWho(scope)} is used up, so your photo is shown in a frame (no AI).`;
  if (f === "scene_cap") return `${budgetWho(scope)} is used up, so the background is from our scene library (no AI).`;
  return FALLBACK_TEXT[f];
}

/** Said when the cut-out came from the background-removal service's free test key: its watermark can leave faint marks
 *  at the product's edge (a paid key has none). */
export const SANDBOX_NOTE = "Faint marks near the product's edge come from the free test key's watermark (background removal in test mode).";

/** (A7.5 browser test) What the image is, from its saved design: a cut-out relit on a set (studio, flat lay,
 *  lifestyle), a crop of the owner's photo (close-up), the whole photo with our words (full photo), or the A7 kinds
 *  (a cut-out on a background, a framed photo, a card) for images made before A7.5. The label, the gate's line and the
 *  badge are all written from this one value, so they always agree. */
export type ImageDesignKind = "studio" | "flat_lay" | "lifestyle" | "closeup" | "full_photo" | "cutout" | "framed" | "card";

type DesignLike = { presentation?: { type: string } | null; background?: { source: string; label: string } | null } | null;
type LabelInput = Pick<PostImage, "kind" | "fallback" | "scene"> & Partial<Pick<PostImage, "capScope" | "cutout">> & { design?: DesignLike };

export function imageDesignKind(img: Pick<PostImage, "kind"> & { design?: DesignLike }): ImageDesignKind {
  if (img.kind === "card") return "card";
  const p = img.design?.presentation?.type;
  if (p === "closeup" || p === "full_photo") return p;
  // a designed image shown whole (a poor cut-out, a failed check, no cut-out) is the full-photo design
  if (img.kind === "framed") return img.design ? "full_photo" : "framed";
  if (p === "flat_lay" || p === "lifestyle") return p;
  if (p) return "studio";
  return "cutout";
}

/** Why a designed image shows the whole photo instead of a cut-out (never "in a frame": the full-photo design has none). */
const WHOLE_PHOTO_TEXT: Partial<Record<ImageFallback, string>> = {
  no_cutout: "Background removal isn't set up, so your whole photo is used.",
  cutout_limit: "The background-removal service's limit is reached, so your whole photo is used.",
  cutout_failed: "Background removal didn't work this time, so your whole photo is used.",
  check_failed: "The cut-out didn't pass the same-product check on the set, so your whole photo is used instead.",
  edge_cut: "Part of your product reaches the photo's edge, so your whole photo is used. If the cut-out looks right, choose it on the product's page.",
  owner_framed: "You chose to show this photo whole (on the product's page).",
  mask_poor: "The cut-out wasn't clean enough to place on a set, so your whole photo is used instead.",
};
function wholePhotoText(f: ImageFallback, scope: CapScope | undefined): string {
  if (f === "cap") return `${budgetWho(scope)} is used up, so your whole photo is used (no AI).`;
  return WHOLE_PHOTO_TEXT[f] ?? fallbackText(f, scope);
}

/** Where a relit cut-out was placed, from the saved design's background (else the A7 scene). */
function placedOn(img: LabelInput): string {
  const src = img.design?.background?.source ?? (img.scene.provider === "openai" ? "openai" : "library");
  const where = src === "openai" ? "an AI-made background" : src === "library" ? "a photo scene from our library" : "a set we built";
  return img.scene.label ? `${where} (${img.scene.label})` : where;
}

const RELIT = "Only its light and shine were adjusted; its shape, colours and details stay as in your photo.";

/** The sentence under the image: what it is, and why a simpler version stands in. Written by code, never by a model. */
export function imageLabel(img: LabelInput): string {
  const k = imageDesignKind(img);
  const what =
    k === "studio" ? `Your product photo, cut out and placed on ${placedOn(img)}. ${RELIT}`
      : k === "flat_lay" ? `Your product photo, cut out and laid flat on ${placedOn(img)}. ${RELIT}`
        : k === "lifestyle" ? `Your product photo, cut out and placed in ${placedOn(img)}. ${RELIT}`
          : k === "closeup" ? "A close-up crop of your own product photo, with the name and price added."
            : k === "full_photo" ? "Your whole product photo, with the name and price added."
              : k === "cutout" ? `Your product photo, cut out and placed on ${img.scene.provider === "openai" ? "an AI-made background" : `a background from our library (${img.scene.label})`}.`
                : k === "framed" ? "Your product photo, whole, in a frame on a background."
                  : "A template card with your brand colours (no AI, no product photo).";
  const parts = [what];
  if (img.fallback) parts.push(k === "full_photo" ? wholePhotoText(img.fallback, img.capScope) : fallbackText(img.fallback, img.capScope));
  if ((k === "studio" || k === "flat_lay" || k === "lifestyle" || k === "cutout") && img.cutout?.sandbox) parts.push(SANDBOX_NOTE);
  return parts.join(" ");
}

/** The toast after "New image": says what was made (a whole photo is not "a new background"). */
export function imageHeadline(img: (Pick<PostImage, "kind"> & { design?: DesignLike }) | null | undefined): string {
  if (!img) return "New background made";
  const k = imageDesignKind(img);
  return k === "card" ? "New card made" : k === "framed" ? "New image made: your photo, framed" : k === "closeup" ? "New image made: a close-up of your photo"
    : k === "full_photo" ? "New image made: your whole photo" : "New background made";
}

/** A short badge for the image, matching its label: "Same product" (a relit cut-out that passed the same-product
 *  check), "Your photo" (a crop or the whole photo, checked), "Product untouched" (an A7 cut-out, exact pixels),
 *  "Template card", or "Product check failed". */
export function imageBadge(img: Pick<PostImage, "kind" | "check"> & { design?: DesignLike }): string | null {
  const k = imageDesignKind(img);
  if (k === "card") return "Template card";
  if (img.check.status === "fail") return "Product check failed";
  if (img.check.status !== "pass") return null;
  if (k === "closeup" || k === "full_photo" || k === "framed") return "Your photo";
  return img.check.same ? "Same product" : "Product untouched";
}

/** The image's one-line photo tip ("Tip for a better photo"), in the language registry's words: only when the photo
 *  had something to improve (a good photo needs no tip). Never blocking. */
export function imageTip(img: { tips?: PhotoTipsResult | null } | null | undefined): string | null {
  return img?.tips && img.tips.verdict === "usable" && img.tips.text ? img.tips.text : null;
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

/** The gate's line for the image (shared/rules/quality.ts uses it when the post has an image made by the engine), one
 *  per design kind, matching the label and the badge: a relit cut-out is the same product (checked against the photo
 *  for shape, colours and details), a crop or the whole photo is the owner's own photo (checked), an A7 cut-out kept
 *  its exact pixels, a card used no product photo. */
export function imageGateCheck(img: (Pick<PostImage, "kind" | "check" | "fallback"> & { design?: DesignLike }) | null | undefined): { label: string; status: "pass" | "fail" | "warn"; note?: string } | null {
  if (!img) return null;
  const k = imageDesignKind(img);
  const relit = k === "studio" || k === "flat_lay" || k === "lifestyle";
  if (k === "card") return { label: "No product photo used", status: "pass", note: "A template card with your brand colours" };
  if (img.check.status === "fail") return { label: relit ? "Same product as your photo" : "Product photo is unchanged", status: "fail", note: "The product area doesn't match your photo. Make a new image." };
  if (relit) return img.check.same
    ? { label: "Same product as your photo", status: "pass", note: "Cut out and relit; its shape, colours and details checked against your photo" }
    : { label: "Product photo is unchanged", status: "pass", note: "Only the background was changed (checked pixel by pixel)" };
  if (k === "closeup") return { label: "Your own photo", status: "pass", note: "A close-up crop of your photo; the product checked against it" };
  if (k === "full_photo") return { label: "Your own photo", status: "pass", note: "Your whole photo with the name and price; the product checked against it" };
  if (k === "framed") return { label: "Product photo is unchanged", status: "pass", note: "Your photo, whole and framed (not cut out)" };
  return { label: "Product photo is unchanged", status: "pass", note: "Only the background was changed (checked pixel by pixel)" };
}
