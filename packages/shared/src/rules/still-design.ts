/* Still images in the look system (A7.5, specs/ai/architecture.md §23). Images share ONE look system with video
   (rules/looks.ts LOOKS: luxury dark, soft studio, fresh daylight, colour pop, warm and cosy, clean minimal, street,
   festive, photo scene). For a still the look also decides a built, lit environment (a plinth, steps, blocks, a slab, a
   table or the floor; a plain wall, a diagonal split, an arch, window, leaf or blind shadows; a surface texture; a few
   simple props), the product's place and size per format, the type and the shadows. Every value is drawn inside the
   style's ranges (STILL_RULES), seeded per product + post + attempt, so each combination stays professional.

   Also here (pure, no I/O): the independent layouts per format class (tall 9:16, portrait 4:5, square 1:1, wide
   1.91:1) inside the registry's safe areas, the photo-scene fit score (a library photo is used only when it fits), the
   owner's photo tips, the mask verdict, the deterministic QA and the saved creative config. No country, currency,
   language or platform is named here. */
import { registry } from "../platforms/registry";
import type { Presentation } from "./presentation";
import type { PlatformId } from "../platforms/types";
import { languageFacts } from "../markets/language-facts";
import { STYLE_RULES, type PhotoQuality } from "./look-params";
import { contrastRatio, gainAllowed, hexToRgb, LOOKS, MIN_CONTRAST, rgbToHsl, type DrawnFamily, type Gain, type LookFamily, type LookType, type Palette, type PhotoView, type ProductLookFacts } from "./looks";
import type { Box, ImageCheck } from "./images";

export const STILL_DESIGN_VERSION = 1;

/* =====================================================================================
   Environments (data: add one = an entry here + its drawing in media/stills.ts)
   ===================================================================================== */

/** What the product stands on. */
export type Stand = "plinth" | "steps" | "blocks" | "slab" | "floor" | "table";
/** What the wall behind shows: plain (a lit gradient), a diagonal two-tone split, an arch niche, window-pane light
 *  (a gobo), leaf shadows, blind stripes, a seamless sweep, soft bokeh. */
export type WallKind = "plain" | "split" | "arch" | "window" | "leaves" | "blinds" | "sweep" | "bokeh";
/** The floor's (and the stand top's) finish. Glossy floors reflect the product; the others don't. */
export type Surface = "matte" | "glossy" | "linen" | "paper" | "wood" | "concrete" | "stone";
/** Simple props drawn in code, always beside or behind the product, never over it. */
export type Prop = "sphere" | "cylinder" | "sprig" | "stones" | "leaf" | "cube" | "sparkle" | "ribbon";

export type StillSet = {
  id: string;
  family: DrawnFamily;
  stand: Stand;
  wall: WallKind;
  surface: Surface;
  /** Hard light: crisp shadows and gobo edges (sun, a bare strobe); soft: a large source, blurred edges. */
  light: "hard" | "soft";
  props: readonly Prop[];
  /** A product photographed from straight above can only lie on a floor seen from above (no stand). */
  topView?: boolean;
};

const S = (id: string, family: DrawnFamily, stand: Stand, wall: WallKind, surface: Surface, light: "hard" | "soft", props: Prop[] = [], o: Partial<StillSet> = {}): StillSet => ({ id, family, stand, wall, surface, light, props, ...o });

export const STILL_SETS: Record<DrawnFamily, readonly StillSet[]> = {
  luxe_dark: [S("lx-plinth", "luxe_dark", "plinth", "plain", "glossy", "soft", ["sphere"]), S("lx-steps", "luxe_dark", "steps", "blinds", "stone", "hard"), S("lx-arch", "luxe_dark", "plinth", "arch", "glossy", "soft", ["sprig"])],
  soft_pastel: [S("sp-split", "soft_pastel", "plinth", "split", "matte", "soft", ["sphere"]), S("sp-arch", "soft_pastel", "plinth", "arch", "matte", "soft", ["sphere", "cylinder"]), S("sp-steps", "soft_pastel", "steps", "split", "matte", "hard")],
  fresh_daylight: [S("fd-window", "fresh_daylight", "slab", "window", "linen", "hard", ["sprig"]), S("fd-leaves", "fresh_daylight", "floor", "leaves", "linen", "hard", ["stones"]), S("fd-plinth", "fresh_daylight", "plinth", "window", "stone", "soft", ["leaf"])],
  bold_pop: [S("bp-blocks", "bold_pop", "blocks", "plain", "matte", "hard", ["cube"]), S("bp-split", "bold_pop", "plinth", "split", "matte", "hard", ["sphere"]), S("bp-steps", "bold_pop", "steps", "plain", "matte", "hard")],
  warm_cosy: [S("wc-table", "warm_cosy", "table", "bokeh", "wood", "soft", ["sprig"]), S("wc-linen", "warm_cosy", "floor", "window", "linen", "soft", ["stones"])],
  clean_minimal: [S("cm-steps", "clean_minimal", "steps", "plain", "matte", "hard"), S("cm-plinth", "clean_minimal", "plinth", "sweep", "glossy", "soft"), S("cm-blinds", "clean_minimal", "slab", "blinds", "stone", "hard")],
  street_urban: [S("su-blocks", "street_urban", "blocks", "plain", "concrete", "hard"), S("su-plinth", "street_urban", "plinth", "blinds", "concrete", "hard")],
  festive: [S("fe-plinth", "festive", "plinth", "bokeh", "glossy", "soft", ["sparkle", "ribbon"]), S("fe-steps", "festive", "steps", "bokeh", "glossy", "soft", ["sparkle"])],
};

/** Every set (for tests and the samples). */
export const ALL_STILL_SETS: StillSet[] = (Object.values(STILL_SETS) as (readonly StillSet[])[]).flatMap((x) => [...x]);
/** (A7.5) The flat-lay surface per family: seen from straight above, the surface fills the frame (no wall, no
 *  horizon); the product lies on it with a soft drop shadow; props lie around it. */
const FLAT_SURFACE: Record<DrawnFamily, Surface> = { luxe_dark: "stone", soft_pastel: "linen", fresh_daylight: "linen", bold_pop: "matte", warm_cosy: "wood", clean_minimal: "matte", street_urban: "concrete", festive: "glossy" };
// (no cube from above: seen flat it reads as a stray sticker, not a prop)
const FLAT_PROPS: Record<DrawnFamily, Prop[]> = { luxe_dark: ["sphere"], soft_pastel: ["sphere", "cylinder"], fresh_daylight: ["leaf", "sprig"], bold_pop: [], warm_cosy: ["sprig", "stones"], clean_minimal: [], street_urban: [], festive: ["sparkle", "ribbon"] };
export const FLAT_SETS: Record<DrawnFamily, StillSet> = Object.fromEntries((Object.keys(FLAT_SURFACE) as DrawnFamily[]).map((f) => [f, S(`${f.split("_").map((x) => x[0]).join("")}-flat`, f, "floor", "plain", FLAT_SURFACE[f], "soft", FLAT_PROPS[f], { topView: true })])) as Record<DrawnFamily, StillSet>;
export const stillSet = (id: string | null | undefined): StillSet | null => ALL_STILL_SETS.find((s) => s.id === id) ?? Object.values(FLAT_SETS).find((s) => s.id === id) ?? null;

/** The sets of a family that suit the photo's angle: from straight above → a floor set (no stand); from a little above
 *  → no glossy floor (its reflection would show the wrong side). Never empty. */
export function setsFor(family: DrawnFamily, view: PhotoView | null | undefined): StillSet[] {
  const all = [...STILL_SETS[family]];
  if (view === "top") {
    const flat = all.filter((s) => s.stand === "floor" || s.stand === "table");
    return flat.length ? flat : all;
  }
  if (view === "high") {
    const ok = all.filter((s) => s.surface !== "glossy");
    return ok.length ? ok : all;
  }
  return all;
}

/* =====================================================================================
   Each style's still ranges (layer 2 for stills)
   ===================================================================================== */

export type Range = readonly [number, number];
export type Align = "left" | "centre" | "right";
export type TextPlace = "top" | "bottom";

export type StillRules = {
  /** The key light: intensity and where it comes from (share of the width; < 0.5 = from the left). */
  light: Range;
  lightX: Range;
  /** The product's height as a share of its format's product zone (the zone is already sized per format). */
  scale: Range;
  /** Where the product sits across the frame (beside the words, or centred under them). */
  align: readonly Align[];
  /** Where the words go. */
  text: readonly TextPlace[];
  /** Headline cap height as a share of the image's short side (luxury and minimal small and spaced; pop large). */
  headline: Range;
  /** Contact shadow opacity and the cast shadow's length (× the product's footprint width) and opacity. */
  contact: Range;
  cast: Range;
  castOpacity: Range;
  /** Reflection strength on a glossy surface (0 = none). */
  reflection: Range;
};

export const STILL_RULES: Record<DrawnFamily | "photo_scene", StillRules> = {
  luxe_dark: { light: [0.9, 1.15], lightX: [0.25, 0.4], scale: [0.92, 1], align: ["centre", "right"], text: ["top"], headline: [0.04, 0.048], contact: [0.7, 0.85], cast: [0.9, 1.4], castOpacity: [0.3, 0.45], reflection: [0.18, 0.3] },
  soft_pastel: { light: [0.9, 1.1], lightX: [0.3, 0.42], scale: [0.9, 1], align: ["centre", "right", "left"], text: ["top"], headline: [0.04, 0.048], contact: [0.45, 0.6], cast: [0.8, 1.3], castOpacity: [0.14, 0.24], reflection: [0.08, 0.14] },
  fresh_daylight: { light: [0.95, 1.2], lightX: [0.15, 0.3], scale: [0.9, 1], align: ["right", "left", "centre"], text: ["top"], headline: [0.04, 0.05], contact: [0.5, 0.65], cast: [1.4, 2.2], castOpacity: [0.2, 0.32], reflection: [0, 0.06] },
  bold_pop: { light: [0.95, 1.2], lightX: [0.25, 0.4], scale: [0.92, 1], align: ["centre", "left", "right"], text: ["top"], headline: [0.045, 0.06], contact: [0.55, 0.7], cast: [1.2, 1.8], castOpacity: [0.25, 0.38], reflection: [0, 0.06] },
  warm_cosy: { light: [0.85, 1.1], lightX: [0.2, 0.35], scale: [0.9, 1], align: ["right", "centre"], text: ["top"], headline: [0.04, 0.05], contact: [0.6, 0.75], cast: [1, 1.6], castOpacity: [0.25, 0.4], reflection: [0, 0.05] },
  clean_minimal: { light: [0.9, 1.1], lightX: [0.2, 0.35], scale: [0.92, 1], align: ["centre", "right"], text: ["top"], headline: [0.04, 0.046], contact: [0.5, 0.65], cast: [1.4, 2.2], castOpacity: [0.18, 0.3], reflection: [0.1, 0.2] },
  street_urban: { light: [0.95, 1.2], lightX: [0.6, 0.8], scale: [0.92, 1], align: ["left", "centre"], text: ["top"], headline: [0.045, 0.058], contact: [0.65, 0.8], cast: [1.2, 1.8], castOpacity: [0.3, 0.45], reflection: [0, 0.08] },
  festive: { light: [0.95, 1.2], lightX: [0.3, 0.45], scale: [0.9, 1], align: ["centre"], text: ["top"], headline: [0.04, 0.05], contact: [0.65, 0.8], cast: [0.9, 1.3], castOpacity: [0.3, 0.42], reflection: [0.15, 0.26] },
  photo_scene: { light: [1, 1], lightX: [0.3, 0.7], scale: [0.9, 1], align: ["centre", "right"], text: ["top"], headline: [0.04, 0.048], contact: [0.55, 0.7], cast: [0.8, 1.2], castOpacity: [0.15, 0.25], reflection: [0, 0] },
};

/** The values drawn for one image (inside its style's ranges), shared by every format of it. */
export type StillParams = { light: number; lightX: number; scale: number; align: Align; text: TextPlace; headline: number; contact: number; cast: number; castOpacity: number; reflection: number; type: number };

function stream(seed: number) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** A seeded draw inside each range. A small or soft photo gets the lower half of the scale range; a wide product is
 *  centred (it needs the width); a bright product gets the lower half of the light range. */
export function stillParams(family: LookFamily, seed: number, p: { facts?: ProductLookFacts | null; quality?: PhotoQuality | null; surface?: Surface | null } = {}): StillParams {
  const r = STILL_RULES[family === "photo_scene" ? "photo_scene" : family];
  const next = stream(seed);
  const inR = (x: Range, q = next()) => r3(x[0] + (x[1] - x[0]) * q);
  const lightQ = p.facts && p.facts.lightness > 0.7 ? next() * 0.5 : next();
  const small = p.quality && (p.quality.issues.includes("small") || p.quality.issues.includes("blurry"));
  const scaleQ = small ? next() * 0.4 : 0.4 + next() * 0.6;
  const wide = (p.facts?.aspect ?? 1) < 0.75;
  const align = wide && r.align.includes("centre") ? "centre" : r.align[Math.floor(next() * r.align.length)];
  const text = r.text[Math.floor(next() * r.text.length)];
  const types = STYLE_RULES[family].types.length;
  const out: StillParams = {
    light: inR(r.light, lightQ),
    lightX: inR(r.lightX),
    scale: inR(r.scale, scaleQ),
    align,
    text,
    headline: inR(r.headline),
    contact: inR(r.contact),
    cast: inR(r.cast),
    castOpacity: inR(r.castOpacity),
    reflection: p.surface === "glossy" ? inR(r.reflection) : 0,
    type: Math.floor(next() * types),
  };
  // light from the side the product is NOT on: the shadow falls into the free space, toward the words
  if (align === "right" && out.lightX > 0.5) out.lightX = r3(1 - out.lightX);
  if (align === "left" && out.lightX < 0.5 && family !== "street_urban") out.lightX = r3(Math.min(r.lightX[1] < 0.5 ? 1 - r.lightX[0] : r.lightX[1], 1 - out.lightX));
  return out;
}

/** What breaks a style's still constraints (empty: fine). The tests run every generated combination through it. */
export function stillViolations(family: LookFamily, p: StillParams): string[] {
  const r = STILL_RULES[family === "photo_scene" ? "photo_scene" : family];
  const out: string[] = [];
  const within = (name: string, v: number, x: Range) => { if (v < x[0] - 1e-9 || v > x[1] + 1e-9) out.push(`${name} ${v} outside ${x[0]}–${x[1]}`); };
  within("light", p.light, r.light);
  // the light may be mirrored to the product's free side
  if (!(p.lightX >= r.lightX[0] - 1e-9 && p.lightX <= r.lightX[1] + 1e-9) && !(1 - p.lightX >= r.lightX[0] - 1e-9 && 1 - p.lightX <= r.lightX[1] + 1e-9)) out.push(`lightX ${p.lightX} outside ${r.lightX.join("–")} (or its mirror)`);
  within("scale", p.scale, r.scale);
  within("headline", p.headline, r.headline);
  within("contact", p.contact, r.contact);
  within("cast", p.cast, r.cast);
  within("castOpacity", p.castOpacity, r.castOpacity);
  if (p.reflection > 0) within("reflection", p.reflection, r.reflection);
  if (!r.align.includes(p.align)) out.push(`align ${p.align} not allowed`);
  if (!r.text.includes(p.text)) out.push(`text ${p.text} not allowed`);
  if (p.type < 0 || p.type >= STYLE_RULES[family].types.length) out.push(`type ${p.type} not allowed`);
  return out;
}

/** A set for the look: by seed among the sets that suit the photo's angle, avoiding the recent set ids while another
 *  fits. Deterministic. */
export function pickSet(family: DrawnFamily, seed: number, view: PhotoView | null | undefined, recent: readonly (string | null | undefined)[] = []): StillSet {
  const options = setsFor(family, view);
  const fresh = options.filter((s) => !recent.includes(s.id));
  const list = fresh.length ? fresh : options;
  return list[Math.floor((seed >>> 0) / 7919) % list.length];
}

/* =====================================================================================
   Layouts per format class (independent, not crops of one design)
   ===================================================================================== */

export type FormatClass = "tall" | "portrait" | "square" | "wide";
export function formatClass(width: number, height: number): FormatClass {
  const r = height / width;
  if (r >= 1.6) return "tall";
  if (r >= 1.12) return "portrait";
  if (r >= 0.85) return "square";
  return "wide";
}

/** The margins (shares of the frame) nothing of ours crosses: the registry's `media.image.safe` for tall images (the
 *  largest of the post's platforms), else a design margin. */
export type Safe = { top: number; bottom: number; side: number };
export const DESIGN_MARGIN = 0.06;
export function imageSafe(platforms: readonly PlatformId[], width: number, height: number): Safe {
  const base: Safe = { top: DESIGN_MARGIN, bottom: DESIGN_MARGIN, side: DESIGN_MARGIN };
  if (formatClass(width, height) !== "tall") return base;
  let out = base;
  for (const p of platforms) {
    let s: Safe | undefined;
    try {
      s = registry.manifest(p).media.image?.safe;
    } catch {
      s = undefined;
    }
    if (s) out = { top: Math.max(out.top, s.top), bottom: Math.max(out.bottom, s.bottom), side: Math.max(out.side, s.side) };
  }
  return out;
}

export type StillLayout = {
  format: FormatClass;
  /** The product's zone: it is fitted inside (keeping its proportions) and stands on the zone's bottom edge. */
  product: Box;
  /** Where the stand's top is (the product's ground line) and its centre across the frame. */
  groundY: number;
  standCx: number;
  /** Where the floor meets the wall. */
  horizon: number;
  /** The words' block (headline + price under it) and their alignment; the logo's box. */
  text: Box | null;
  textAlign: Align;
  logo: Box | null;
  safe: Safe;
};

/** Each format's own composition (product zone size and place, the words' block): shares of the frame. */
const FORMAT_PLAN: Record<FormatClass, { productH: number; productW: number; ground: number; textH: number; textW: number }> = {
  // a story-like frame: product low-centre and large, words high, lots of air above them is the platform's bar
  tall: { productH: 0.6, productW: 0.88, ground: 0.86, textH: 0.13, textW: 0.7 },
  // 4:5: the product big, the words in one corner block
  portrait: { productH: 0.62, productW: 0.62, ground: 0.87, textH: 0.17, textW: 0.56 },
  square: { productH: 0.6, productW: 0.56, ground: 0.88, textH: 0.18, textW: 0.46 },
  // wide: words in the left column, the product on the right
  wide: { productH: 0.74, productW: 0.44, ground: 0.9, textH: 0.6, textW: 0.36 },
};

/** The layout for one format. The product never shares space with the words or the logo (the composer checks it on the
 *  result too). `productAspect` = height/width of the product; `text`: whether there are words at all. */
export function stillLayout(width: number, height: number, p: Pick<StillParams, "align" | "text" | "scale">, o: { safe: Safe; productAspect: number; words: boolean; logo: boolean }): StillLayout {
  const W = width, H = height;
  const format = formatClass(W, H);
  const plan = FORMAT_PLAN[format];
  const s = o.safe;
  const top = Math.round(H * s.top), bottom = Math.round(H * (1 - s.bottom)), left = Math.round(W * s.side), right = Math.round(W * (1 - s.side));
  const iw = right - left, ih = bottom - top;
  const logoSize = Math.round(Math.min(W, H) * 0.065);
  // where the words go: a story's words under its top bar, centred; a square's/portrait's in the corner opposite the
  // product; a wide frame's in the left column
  let align: Align = p.align;
  if (format === "wide") align = "right";
  // (A7.5 fix 1) a story-like frame is narrow: the product stands centred under the centred words, using the full width
  if (format === "tall") align = "centre";
  let textPlace: TextPlace = p.text;
  if (format === "tall") textPlace = "top";
  const textAlign: Align = format === "tall" || (align === "centre" && format !== "wide") ? "centre" : align === "right" || format === "wide" ? "left" : "right";
  let text: Box | null = null;
  const tw = Math.round(iw * (format === "wide" ? plan.textW / (1 - 2 * s.side) : plan.textW));
  const th = Math.round(H * plan.textH);
  if (o.words) {
    const tx = textAlign === "centre" ? Math.round((W - tw) / 2) : textAlign === "left" ? left : right - tw;
    const ty = format === "wide" ? Math.round(top + (ih - th) / 2) : textPlace === "top" ? top : bottom - th;
    text = { x: tx, y: ty, w: tw, h: th };
  }
  // the logo: a small mark in the top row, never on the set (beside the words; above them when they are centred)
  let logo: Box | null = null;
  if (o.logo) {
    if (text && textAlign === "centre" && text.x < left + logoSize + Math.round(W * 0.02)) {
      // words as wide as the frame: the logo above them
      logo = { x: Math.round((W - logoSize) / 2), y: top, w: logoSize, h: logoSize };
      text = { ...text, y: text.y + logoSize + Math.round(H * 0.018) };
    } else if (text && textAlign === "centre") logo = { x: left, y: top, w: logoSize, h: logoSize };
    else if (text && textAlign === "left") logo = { x: right - logoSize, y: top, w: logoSize, h: logoSize };
    else logo = { x: left, y: top, w: logoSize, h: logoSize };
  }
  // the product zone
  let zoneH = Math.round(H * plan.productH * p.scale);
  let zoneW = Math.round(W * plan.productW);
  // a wide product (a shoe, a watch on its side, a framed landscape photo) gets a wider zone, so it reads as large as
  // an upright one (its area, not its height, is what the eye weighs)
  if (o.productAspect < 0.85 && format !== "wide") zoneW = Math.round(Math.min(iw * 0.9, W * plan.productW * Math.min(1.7, 0.85 / Math.max(0.3, o.productAspect))));
  // an upright product uses the height; a wide one the width (never wider than the plan allows)
  if (o.productAspect < 1) zoneH = Math.min(zoneH, Math.round(zoneW * Math.max(0.35, o.productAspect) * 1.05));
  let groundY = Math.round(H * plan.ground);
  // (A7.5 fix 1) a tall frame's product may stand in the bottom bar's area: only words must keep out of it
  // words at the bottom: the product moves up above them, a gap of 3 %
  if (text && textPlace === "bottom" && format !== "wide" && align === "centre") groundY = Math.min(groundY, text.y - Math.round(H * 0.06));
  if (text && textPlace === "top" && format !== "wide" && align === "centre") zoneH = Math.min(zoneH, groundY - (text.y + text.h) - Math.round(H * 0.035));
  let cx: number;
  if (format === "wide") cx = Math.round(W * 0.68);
  else if (align === "centre") cx = Math.round(W / 2);
  else cx = Math.round(align === "right" ? W * 0.6 : W * 0.4);
  zoneW = Math.min(zoneW, 2 * Math.min(cx - left, right - cx));
  // never under the words' block: when beside it, the zone keeps clear of it
  if (text && align !== "centre" && format !== "wide") {
    const clearTop = textPlace === "top" ? text.y + text.h + Math.round(H * 0.025) : top;
    const sideClear = align === "right" ? text.x + text.w : text.x;
    // the zone may rise next to the words only where it doesn't meet them across
    const overlapX = align === "right" ? cx - zoneW / 2 < sideClear : cx + zoneW / 2 > sideClear;
    if (overlapX && textPlace === "top") zoneH = Math.min(zoneH, groundY - clearTop);
    if (textPlace === "bottom") groundY = Math.min(groundY, overlapX ? text.y - Math.round(H * 0.03) : groundY);
  }
  zoneH = Math.max(Math.round(H * 0.2), zoneH);
  const product: Box = { x: Math.round(cx - zoneW / 2), y: groundY - zoneH, w: zoneW, h: zoneH };
  if (logo && overlapsBox(logo, product)) logo = null;
  const horizon = Math.round(groundY - H * (format === "wide" ? 0.12 : 0.1));
  return { format, product, groundY, standCx: cx, horizon, text, textAlign, logo, safe: s };
}

export const overlapsBox = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/* =====================================================================================
   Photo scenes: used only when one fits (never just because it exists)
   ===================================================================================== */

/** What code measured on a library photo scene where the product would stand (media/stills.ts sceneStats). */
export type SceneStats = {
  /** The whole scene: mean lightness (0–1), saturation, hue (degrees), warmth (−1 cool … +1 warm). */
  lightness: number;
  saturation: number;
  hue: number;
  warmth: number;
  /** The spot where the product goes: how busy (edge density 0–1) and how light it is. */
  spotBusy: number;
  spotLightness: number;
};

export type SceneFitInput = {
  /** The scene's own tags (scenes.json): where a surface is, where the light comes from. */
  entry: { id: string; surface?: [number, number] | null; light?: "left" | "right" | "top" | null; seasons?: readonly string[]; categories?: readonly string[] };
  stats: SceneStats;
  product: Pick<ProductLookFacts, "lightness" | "saturation" | "colours" | "view"> | null;
  category: string | null;
  season: string | null;
};

/** A scene below this never carries a product (a drawn environment does instead). */
export const SCENE_FIT_MIN = 0.62;

/** How well a library photo scene fits a product (0–1) and why. Needs a surface for an upright product (a flat lay
 *  only for a product photographed from above), a calm free spot where it stands, the product standing out from that
 *  spot, colours in harmony (analogous or complementary, not a clash of two loud hues), a known light direction. */
export function sceneFit(i: SceneFitInput): { score: number; why: string[] } {
  const why: string[] = [];
  let s = 0.5;
  const add = (d: number, r: string) => { s += d; why.push(`${r} ${d >= 0 ? "+" : ""}${d.toFixed(2)}`); };
  const e = i.entry;
  const flatLay = !!e.surface && e.surface[0] <= 0.05;
  const view = i.product?.view ?? "eye";
  if (!e.surface) add(-0.45, "no surface to stand on");
  else if (flatLay && view !== "top") add(-0.45, "a flat lay under an upright product");
  else if (!flatLay && view === "top") add(-0.35, "a photo from above on a standing surface");
  else add(0.12, "a surface the product can stand on");
  if (i.stats.spotBusy > 0.22) add(-0.4, "the spot where the product stands is busy");
  else if (i.stats.spotBusy > 0.12) add(-0.12, "a little busy where the product stands");
  else add(0.1, "a calm free spot");
  if (i.product) {
    const dl = Math.abs(i.product.lightness - i.stats.spotLightness);
    if (dl < 0.1) add(-0.25, "the product would blend into the spot");
    else if (dl > 0.25) add(0.08, "the product stands out from the spot");
    const main = (i.product.colours ?? []).map((c) => ({ ...c, hsl: rgbToHsl(hexToRgb(c.hex)) })).filter((c) => c.share >= 0.1 && c.hsl[1] > 0.25).sort((a, b) => b.share - a.share)[0];
    if (main && i.stats.saturation > 0.25) {
      const d = hueDistance(main.hsl[0], i.stats.hue);
      if (d <= 40) add(0.08, "analogous colours");
      else if (d >= 150) add(0.06, "complementary colours");
      else if (main.hsl[1] > 0.4 && i.stats.saturation > 0.35) add(-0.25, "two loud colours clash");
    }
    if (i.product.saturation > 0.45 && i.stats.saturation > 0.45) add(-0.1, "a vivid product on a vivid scene");
  }
  if (e.light) add(0.05, `light from the ${e.light}`);
  if (i.category && e.categories?.length && !e.categories.includes("*") && !e.categories.includes(i.category)) add(-0.2, "made for another kind of business");
  if (i.season && e.seasons?.length && !e.seasons.includes(i.season)) add(-0.3, "another season");
  return { score: r3(Math.max(0, Math.min(1, s))), why };
}
export const hueDistance = (a: number, b: number) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; };

/* =====================================================================================
   The owner's photo tips (never a block)
   ===================================================================================== */

export type PhotoMeasures = {
  /** The photo's size in pixels and the product's (short side of its box). */
  width: number;
  height: number;
  productPx: number;
  /** Share of the photo the product covers. */
  coverage: number;
  sharpness: number;
  exposure: "dark" | "ok" | "bright";
  /** Light from one side much stronger than the other across the product (0–1). */
  unevenness: number;
  clutter: number;
  /** Share of each photo edge the product touches (cropped). */
  cropped: boolean;
  /** The cut-out's mask verdict (null: no cut-out). */
  mask: "good" | "poor" | null;
  /** (A7.5 fix 1) The cut-out holds more than the named product (a stand, a sculpture, a stool). */
  extra?: boolean;
};
export type TipKey = "small" | "low_res" | "blurry" | "dark" | "bright" | "uneven" | "cluttered" | "cropped" | "mask" | "extra";
export const TIP_KEYS: readonly TipKey[] = ["cropped", "extra", "small", "low_res", "blurry", "dark", "bright", "uneven", "cluttered", "mask"];

/** The thresholds (measured numbers; the spec explains them). */
export const TIP_LIMITS = { productPx: 500, shortSide: 800, coverage: 0.06, sharpness: 0.18, unevenness: 0.28, clutter: 0.22 } as const;

export function photoProblems(m: PhotoMeasures): TipKey[] {
  const out: TipKey[] = [];
  if (m.cropped) out.push("cropped");
  if (m.extra) out.push("extra");
  if (m.productPx < TIP_LIMITS.productPx || m.coverage < TIP_LIMITS.coverage) out.push("small");
  if (Math.min(m.width, m.height) < TIP_LIMITS.shortSide) out.push("low_res");
  if (m.sharpness < TIP_LIMITS.sharpness) out.push("blurry");
  if (m.exposure === "dark") out.push("dark");
  if (m.exposure === "bright") out.push("bright");
  if (m.unevenness > TIP_LIMITS.unevenness) out.push("uneven");
  if (m.clutter > TIP_LIMITS.clutter) out.push("cluttered");
  if (m.mask === "poor" && !m.extra) out.push("mask");
  return out;
}

export type PhotoTipsResult = { verdict: "good" | "usable"; problems: TipKey[]; text: string };

/** The friendly tip for the owner, in the language registry's words (`imageTips`; a missing language reads its base
 *  language, then English). Never blocks: a photo with problems is still used. */
export function imageTipsFor(m: PhotoMeasures, lang: string | null | undefined): PhotoTipsResult {
  const problems = photoProblems(m);
  const code = (lang ?? "").toLowerCase();
  const t = languageFacts(code)?.imageTips ?? languageFacts(code.split("-")[0])?.imageTips ?? languageFacts("en")!.imageTips!;
  if (!problems.length) return { verdict: "good", problems, text: t.good };
  const visible = !problems.includes("small") && !problems.includes("cropped") && !problems.includes("extra");
  const first = problems.slice(0, 2);
  const issues = first.map((k) => t.issues[k]).join(t.and);
  const advice = first.map((k) => t.advice[k]).join(" ");
  const text = visible ? `${t.visibleBut.replace("{issues}", issues)} ${advice}` : `${t.lead.replace("{issues}", capital(issues))} ${advice}`;
  return { verdict: "usable", problems, text: text.replace(/\s+/g, " ").trim() };
}
const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/* =====================================================================================
   Mask quality (before composing)
   ===================================================================================== */

export type MaskQuality = {
  /** Share of the photo the product covers. */
  coverage: number;
  /** Outline roughness: the outline's length against a smooth outline of the same area (1 = smooth; ragged > 1.8). */
  roughness: number;
  /** Separate solid parts the size of ≥ 0.5 % of the main one (a stray island, a watermark letter). */
  islands: number;
  /** Share of the product's area left half-transparent in a regular pattern a watermark leaves (0–1). */
  watermark: number;
  /** The edge contact (any side above the edge limit: cut off). */
  edgeHit: boolean;
  /** (A7.5 browser test) See-through gaps enclosed by the outline, each ≥ 0.3 % of the product's area (a mug's handle
   *  is one). Several mean the cut-out holds more than the product: a stool's legs and rungs, a chair, a stand. */
  holes?: number;
  /** The product's area against its box (0–1). */
  fill?: number;
};
export const MASK_LIMITS = { coverageMin: 0.015, coverageMax: 0.9, roughness: 1.8, islands: 3, watermark: 0.04, holes: 2, holesLoose: 1, looseFill: 0.5, spurs: 0.002 } as const;

export function maskVerdict(q: MaskQuality): { verdict: "good" | "poor"; why: string[]; extra: boolean } {
  const why: string[] = [];
  if (q.coverage < MASK_LIMITS.coverageMin) why.push(`tiny product (${(q.coverage * 100).toFixed(1)} % of the photo)`);
  if (q.coverage > MASK_LIMITS.coverageMax) why.push("the mask covers almost the whole photo");
  if (q.roughness > MASK_LIMITS.roughness) why.push(`ragged outline (${q.roughness.toFixed(2)})`);
  if (q.islands > MASK_LIMITS.islands) why.push(`${q.islands} stray parts`);
  if (q.watermark > MASK_LIMITS.watermark) why.push(`watermark marks (${(q.watermark * 100).toFixed(1)} %)`);
  if (q.edgeHit) why.push("the product touches the photo's edge");
  // (A7.5 browser test: a scarf cut out with the bust and the stool it hung on) several enclosed gaps, or two in a sparse
  // shape, read as furniture or a stand kept with the product: no cut-out design without vision confirming it
  const holes = q.holes ?? 0;
  const extra = holes > MASK_LIMITS.holes || (holes > MASK_LIMITS.holesLoose && (q.fill ?? 1) < MASK_LIMITS.looseFill);
  if (extra) why.push(`${holes} see-through gaps inside the outline (the cut-out may include a stand or furniture)`);
  return { verdict: why.length ? "poor" : "good", why, extra };
}

/* =====================================================================================
   Type
   ===================================================================================== */

/** The smallest readable sizes on a phone (cap height as a share of the image's short side): a 1080 px image shows at
 *  ~390 pt wide, so 2.6 % ≈ 10 pt caps. */
export const MIN_TYPE = { headline: 0.026, secondary: 0.017 } as const;
/** (A7.5 fix 1) The product name's cap height never goes below this share of the frame's short side (thin serif and
 *  light sans names read at phone size); a long name wraps to more lines instead. */
export const MIN_HEADLINE = 0.04;
/** The words never cover more than this share of the frame (platforms advise little text on images). */
export const MAX_TEXT_SHARE = 0.12;

export const lookType = (family: LookFamily, index: number): LookType => STYLE_RULES[family].types[index] ?? LOOKS[family].type;

/* =====================================================================================
   QA (deterministic first; an AI opinion may only add a note)
   ===================================================================================== */

/** What the composer measured on one finished render. */
export type RenderReport = {
  ratio: string;
  width: number;
  height: number;
  expected: { width: number; height: number };
  product: Box | null;
  /** The product check against the owner's photo (with the allowed uniform gain). */
  check: ImageCheck;
  gain: Gain | null;
  /** Each word block: its role, the text drawn, its box, the cap height (px) and the contrast measured on the frame. */
  words: { role: "headline" | "price" | "logo"; text: string; box: Box; cap: number; contrast: number }[];
  /** The key light's side (share of the width) and the cast shadow's offset from the product's foot (px; + = right). */
  lightX: number | null;
  castDx: number | null;
  reflection: number;
  surface: Surface | null;
  /** (A7.5 fix 1) Luminance difference across the product's silhouette edge (just inside vs just outside), 0–1. */
  edgeSeparation?: number | null;
  /** A glow just outside the outline (media outlineGlow): a halo above OUTLINE_GLOW_MAX fails. */
  outlineGlow?: number | null;
  /** (A7.5 browser test) Leftover pieces of the cut-out apart from the product (a splash, a sliver): QA wants none. */
  fragments?: number | null;
  /** (A7.5 re-test) Share of the cut-out that is thin spurs joined to its base (a splash fin). */
  spurs?: number | null;
  /** (A7.5 fix 1) The full-photo design (the owner's whole photo, no cut-out): `product` is the photo's box. */
  fullBleed?: boolean;
  /** (A7.5 fix 1) A see-through product (clear glass): its outline is drawn by thin dark lines, not by a tone step. */
  clear?: boolean;
  /** The product's and the stage's lightness, the stage's hue/saturation (colour harmony). */
  productLightness: number | null;
  stageLightness: number | null;
  safe: Safe;
};

export type QaCheck = { id: string; ok: boolean; hard: boolean; note: string };
export type QaResult = { ok: boolean; checks: QaCheck[] };

/* =====================================================================================
   "Recognisably the same product" (owner decision 2026-12-19; replaces "the product's pixels are the photo's")
   MAY change: lighting, shading, highlights, reflections, the see-through area of glass or clear parts, shadows,
   colour and exposure harmonised with the scene, small clean-up, the background.
   MUST stay: product type, shape and proportions (silhouette), main colours (a small shift, still the same colour
   name), pattern and material, logo, label and printed text, number of items, key parts (cap, strap, buttons, handle).
   ===================================================================================== */

export const SAME_PRODUCT = {
  /** The rendered silhouette against the original mask at the same scale (intersection over union). */
  iouMin: 0.95,
  /** The product's box aspect (h/w) may change by at most this share (no stretching). */
  aspectMax: 0.02,
  /** Each dominant colour (≥ 10 % of the opaque product) may move at most this ΔE (CIE76 with the lightness difference
   *  at half weight: relighting moves lightness on purpose; hue and chroma carry the colour's name). */
  deltaEMax: 9,
  /** (owner, 2026-12-19: "maintain the colour") Each main colour's hue and chroma: ΔE on a and b only. Lightness may
   *  move (within deltaEMax); the colour itself barely. */
  deltaABMax: 4,
  /** The outline band may not get brighter against the band just inside it than in the owner's photo by more than
   *  this (luminance 0–1): a glow there reads as a cut-out edge (a halo). */
  haloMax: 0.04,
  /** Clear glass: the band where the see-through area meets what stays (a label, a cap) may not be lighter than both
   *  the glass beside it and the part further in by more than this (beyond the photo's own). */
  labelHaloMax: 0.06,
  dominantShare: 0.1,
  /** Edge structure inside the opaque product (Sobel magnitude, normalised correlation; scale-free, so relighting
   *  keeps it): the whole product, and the weakest of the detailed tiles (a changed logo or text drops its tile). */
  structureMin: 0.7,
  tileMin: 0.45,
  /** The bounded relight the composer may apply: exposure range, white balance toward the key light (per channel),
   *  the side-to-side key light across the product (lightness only), the gentle light wrap from the scene at the outline
   *  (none on a colourless product), the specular lift and sheen on a glossy product (lightness only, on the key side). */
  relight: { exposure: [0.86, 1.25] as const, wb: 0.01, directional: 0.3, wrap: 0.12, specular: 0.22, sheen: 0.09 },
} as const;

/** The verdict on the measures: every failure named. */
export function sameProductVerdict(m: { iou: number; aspect: number; deltaE: number[]; deltaAB?: number[]; halo?: number; labelHalo?: number; structure: number; tile: number; shown: boolean }): { ok: boolean; failed: string[] } {
  const failed: string[] = [];
  if (!m.shown) failed.push("something is drawn over the product");
  if (m.iou < SAME_PRODUCT.iouMin) failed.push(`silhouette changed (IoU ${m.iou.toFixed(3)} < ${SAME_PRODUCT.iouMin})`);
  if (m.aspect > SAME_PRODUCT.aspectMax) failed.push(`proportions changed (${(m.aspect * 100).toFixed(1)} %)`);
  const worst = Math.max(0, ...m.deltaE);
  if (worst > SAME_PRODUCT.deltaEMax) failed.push(`a main colour changed (ΔE ${worst.toFixed(1)} > ${SAME_PRODUCT.deltaEMax})`);
  const ab = Math.max(0, ...(m.deltaAB ?? []));
  if (ab > SAME_PRODUCT.deltaABMax) failed.push(`a main colour's hue or saturation changed (ΔE a,b ${ab.toFixed(1)} > ${SAME_PRODUCT.deltaABMax})`);
  if ((m.halo ?? 0) > SAME_PRODUCT.haloMax) failed.push(`a glowing halo along the outline (${(m.halo ?? 0).toFixed(3)} > ${SAME_PRODUCT.haloMax})`);
  if ((m.labelHalo ?? 0) > SAME_PRODUCT.labelHaloMax) failed.push(`a bright line around the label in the glass (${(m.labelHalo ?? 0).toFixed(3)} > ${SAME_PRODUCT.labelHaloMax})`);
  if (m.structure < SAME_PRODUCT.structureMin) failed.push(`surface detail changed (${m.structure.toFixed(2)} < ${SAME_PRODUCT.structureMin})`);
  if (m.tile < SAME_PRODUCT.tileMin) failed.push(`part of the product changed (tile ${m.tile.toFixed(2)} < ${SAME_PRODUCT.tileMin})`);
  return { ok: !failed.length, failed };
}

/** (A7.5 fix 1) The least luminance step across the product's outline: below it the product melts into the set. */
export const EDGE_SEPARATION_MIN = 0.07;
/** Clear glass (on the light looks it is limited to) reads by its thin outline lines: a lower step suffices. */
export const EDGE_SEPARATION_MIN_CLEAR = 0.045;
/** A ring just outside the outline brighter than the set a little further out by more than this reads as a glowing
 *  halo (a cut-out edge): hard QA failure. */
export const OUTLINE_GLOW_MAX = 0.02;

/** The deterministic QA of one render: integrity, visibility, position, scale, light, shadows, type size and contrast,
 *  spacing, honest words, size. `allowed`: the only words that may appear (the product's name, its price as code wrote
 *  it, the business's initials). Hard failures → the image is made again or falls back. */
export function stillQa(r: RenderReport, allowed: { name: string | null; price: string | null; initials: string | null; logo: boolean }): QaResult {
  const c: QaCheck[] = [];
  const add = (id: string, ok: boolean, hard: boolean, note: string) => c.push({ id, ok, hard, note });
  add("size", r.width === r.expected.width && r.height === r.expected.height, true, `${r.width}×${r.height} (want ${r.expected.width}×${r.expected.height})`);
  // the same product (owner decision 2026-12-19): the check's own measures decide; a card's exact check keeps the gain cap
  const sameNote = r.check.same ? `IoU ${r.check.same.iou}, ΔE ${r.check.same.deltaE.join("/")}, structure ${r.check.same.structure}/${r.check.same.tile}` : `mean ${r.check.mean}, p99 ${r.check.p99}`;
  add("product_integrity", r.check.status !== "fail" && (!!r.check.same || gainAllowed(r.gain ?? null)), true, `${sameNote}${r.check.note ? ` · ${r.check.note}` : ""}${r.gain ? `, gain ${r.gain.join("/")}` : ""}`);
  const W = r.width, H = r.height;
  if (r.product) {
    const p = r.product;
    const share = (p.w * p.h) / (W * H);
    const hShare = p.h / H, wShare = p.w / W;
    add("product_visible", share >= 0.05 && (hShare >= 0.25 || wShare >= 0.35), true, `area ${(share * 100).toFixed(1)} %, height ${(hShare * 100).toFixed(0)} %, width ${(wShare * 100).toFixed(0)} %`);
    // the full-photo design and a close-up fill the frame with the owner's photo by design: scale and position are the
    // crop's (its band keeps the words clear)
    if (!r.fullBleed) add("product_scale", hShare <= 0.82 && wShare <= 0.8, false, "not overpowering the frame");
    const inside = p.x >= -1 && p.y >= -1 && p.x + p.w <= W + 1 && p.y + p.h <= H + 1;
    add("product_whole", inside, true, inside ? "whole product in frame" : "product cut by the frame");
    const sx = Math.round(W * r.safe.side), st = Math.round(H * r.safe.top), sb = Math.round(H * (1 - r.safe.bottom));
    if (!r.fullBleed) add("product_position", p.x >= sx * 0.5 && p.x + p.w <= W - sx * 0.5 && p.y >= st * 0.5 && p.y + p.h <= sb + (H - sb) * 0.5, false, "inside the safe area");
    for (const w of r.words) if (overlapsBox(w.box, p)) add("words_clear", false, true, `${w.role} over the product`);
  }
  for (const w of r.words) {
    if (w.role === "logo") continue;
    const min = (w.role === "headline" ? MIN_HEADLINE : MIN_TYPE.secondary) * Math.min(W, H);
    add(`${w.role}_size`, w.cap >= min - 0.5, true, `cap ${w.cap.toFixed(1)} px (min ${min.toFixed(1)})`);
    add(`${w.role}_contrast`, w.contrast >= MIN_CONTRAST - 0.01, true, `${w.contrast.toFixed(2)}:1`);
    const b = w.box;
    const margin = Math.min(b.x, b.y, W - b.x - b.w, H - b.y - b.h);
    add(`${w.role}_margin`, margin >= Math.min(W, H) * 0.025, false, `${margin}px from the edge`);
  }
  const textArea = r.words.reduce((t, w) => t + w.box.w * w.box.h, 0) / (W * H);
  add("text_share", textArea <= MAX_TEXT_SHARE, false, `${(textArea * 100).toFixed(1)} % of the frame`);
  // honest words: only the name, the price and the initials; nothing invented
  for (const w of r.words) {
    const okText = w.role === "headline" ? !!allowed.name && sameWords(w.text, allowed.name) : w.role === "price" ? !!allowed.price && w.text === allowed.price : w.role === "logo" ? allowed.logo : false;
    add(`${w.role}_honest`, okText, true, `"${w.text}"`);
  }
  add("brand_logo", allowed.logo === r.words.some((w) => w.role === "logo"), false, allowed.logo ? "logo shown as set" : "no logo, as set");
  if (r.lightX != null && r.castDx != null && Math.abs(r.lightX - 0.5) > 0.08) {
    const away = r.lightX < 0.5 ? r.castDx > 0 : r.castDx < 0;
    add("shadow_direction", away, true, `light from ${r.lightX < 0.5 ? "left" : "right"}, shadow ${r.castDx > 0 ? "right" : "left"}`);
  }
  add("reflection", r.surface === "glossy" || r.reflection === 0, true, r.reflection ? `reflection ${r.reflection} on ${r.surface}` : "no reflection");
  if (r.edgeSeparation != null) {
    const min = r.clear ? EDGE_SEPARATION_MIN_CLEAR : EDGE_SEPARATION_MIN;
    add("edge_separation", r.edgeSeparation >= min, true, `${r.edgeSeparation.toFixed(3)} across the outline (min ${min})`);
  }
  if (r.outlineGlow != null) add("no_halo", r.outlineGlow <= OUTLINE_GLOW_MAX, true, `glow ${r.outlineGlow.toFixed(3)} outside the outline (max ${OUTLINE_GLOW_MAX})`);
  // (A7.5 re-test) thin spurs joined to the base (a water-splash fin, a line of the surface): none left
  if (r.spurs != null) add("no_base_spurs", r.spurs <= MASK_LIMITS.spurs, true, r.spurs > MASK_LIMITS.spurs ? `thin spurs at the product's base (${(r.spurs * 100).toFixed(2)} % of the cut-out): the splash or surface beside it was cut out with it` : "no spurs at the base");
  if (r.fragments != null) add("no_fragments", r.fragments === 0, true, r.fragments ? `${r.fragments} stray piece${r.fragments > 1 ? "s" : ""} of the cut-out beside the product` : "the cut-out is one clean piece");
  if (r.productLightness != null && r.stageLightness != null) {
    const d = Math.abs(r.productLightness - r.stageLightness);
    add("product_separation", d >= 0.06, false, `product ${r.productLightness.toFixed(2)} vs stage ${r.stageLightness.toFixed(2)}`);
  }
  return { ok: c.every((x) => x.ok || !x.hard), checks: c };
}
/** The same words, ignoring case and spacing (the look may set the name in capitals: the font's capitals, not new words). */
export const sameWords = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLocaleLowerCase() === b.replace(/\s+/g, " ").trim().toLocaleLowerCase();

/** The readable ink check used by tests and QA: contrast of an ink on a measured colour. */
export const inkContrast = (ink: string, back: [number, number, number]) => contrastRatio(hexToRgb(ink), back);

/* =====================================================================================
   The saved creative config (reproducibility)
   ===================================================================================== */

export type StillBackground = { source: "drawn" | "library" | "openai" | "fake"; ref: string; label: string; score?: number };
export type StillDesign = {
  v: number;
  look: { id: string; family: LookFamily; variant: number; name: string; why: string[] };
  set: string | null;
  params: StillParams;
  background: StillBackground;
  palette: Palette | null;
  type: { display: string; text: string; upper: boolean; tracking: number };
  seed: number;
  /** Per format: the layout code chose (product zone, ground line, words' block and alignment). */
  formats: { ratio: string; format: FormatClass; product: Box; groundY: number; text: Box | null; textAlign: Align; logo: Box | null }[];
  /** The owner's photo and its kept mask (media ids), the analysis's source. */
  photoId: string | null;
  maskId: string | null;
  analysis: { by: "code" | "code+vision"; profile: Record<string, unknown> } | null;
  business: Record<string, unknown> | null;
  tips: PhotoTipsResult | null;
  qa: { ok: boolean; failed: string[]; tries: number } | null;
  /** (A7.5) How the product is shown (rules/presentation.ts): kept on a re-render, may change on a new image. */
  presentation?: { type: Presentation; source: "vision" | "rules" | "kept" | "chosen"; why: string[] } | null;
};

/** A design's look id for the rotation (shared with videos: "family:variant"). */
export const designLook = (d: Pick<StillDesign, "look"> | null | undefined) => d?.look.id ?? null;

/* =====================================================================================
   The production background prompt (BackgroundProvider "openai"): per look and set, an empty spot for the product.
   The model only ever makes the empty environment; the owner's product photo is placed on it by our code.
   ===================================================================================== */

const FAMILY_SCENE: Record<LookFamily, string> = {
  luxe_dark: "a dark, rich studio with deep charcoal and warm gold tones, low-key light, a single soft spotlight",
  soft_pastel: "a soft pastel studio with gentle powder tones and diffused light",
  fresh_daylight: "a bright, airy room in natural daylight, clean whites and soft neutrals",
  bold_pop: "a bold, saturated colour studio with clean graphic shapes and crisp light",
  warm_cosy: "a warm, cosy interior with honey and wood tones, late-afternoon light",
  clean_minimal: "a minimal white-and-grey studio with clean lines and soft even light",
  street_urban: "an urban setting with concrete textures and directional hard light",
  festive: "a festive setting with warm sparkle and soft bokeh lights in the far background",
  photo_scene: "a natural, real-looking setting that suits the product",
};
const STAND_WORDS: Record<Stand, string> = {
  plinth: "an empty round plinth (cylinder pedestal) in the lower middle",
  steps: "empty geometric steps in the lower middle",
  blocks: "a few empty geometric blocks of different heights, the middle one free",
  slab: "a low empty slab on the floor in the lower middle",
  floor: "an empty floor area in the lower middle",
  table: "an empty wooden table top in the lower middle",
};
const WALL_WORDS: Record<WallKind, string> = {
  plain: "a plain wall behind",
  split: "a wall split diagonally into two harmonious tones",
  arch: "an arched niche in the wall behind",
  window: "window-pane light shadows (gobo) falling across the wall and floor",
  leaves: "soft leaf shadows on the wall",
  blinds: "light through blinds making soft stripes",
  sweep: "a seamless sweep backdrop",
  bokeh: "softly blurred lights far behind",
};

/** The style line of the production background prompt: the look's environment, its stand and wall, the light's side,
 *  and the product's category so the setting suits it. Never names a product or a brand. */
export function stillScenePrompt(family: LookFamily, set: StillSet | null, o: { lightX: number; category: string | null }): string {
  const side = o.lightX < 0.45 ? "left" : o.lightX > 0.55 ? "right" : "top";
  const parts = [`Style: ${FAMILY_SCENE[family]}`];
  if (set) parts.push(`${STAND_WORDS[set.stand]}, ${WALL_WORDS[set.wall]}, ${set.light === "hard" ? "crisp hard light" : "soft diffused light"} from the ${side}`);
  else parts.push(`light from the ${side}`);
  if (o.category) parts.push(`suits a ${o.category.replace(/[^\p{L}\p{N} -]/gu, "").slice(0, 40)} business`);
  return `${parts.join("; ")}.`;
}

/* =====================================================================================
   (A7.5 fix 1) Looks a photo can't carry
   ===================================================================================== */

export const LIGHT_SET_FAMILIES: readonly LookFamily[] = ["soft_pastel", "fresh_daylight", "clean_minimal"];
export const DARK_SET_FAMILIES: readonly LookFamily[] = ["luxe_dark", "warm_cosy", "street_urban", "festive"];

/** Families to avoid for this product photo: a light, colourless, solid product melts into a light set. (Clear glass
 *  shot on a light backdrop no longer avoids dark sets: under the same-product rule its see-through area shows the
 *  scene behind it, tinted, so it sits on any look.) */
export function avoidFamilies(f: Pick<ProductLookFacts, "lightness" | "saturation"> | null, o: { clear: boolean; backdrop: number | null }): { avoid: LookFamily[]; why: string[] } {
  const avoid: LookFamily[] = [];
  const why: string[] = [];
  if (!f) return { avoid, why };
  if (!o.clear && f.lightness >= 0.7 && f.saturation < 0.3) { avoid.push(...LIGHT_SET_FAMILIES); why.push(`a light product (${f.lightness.toFixed(2)}) avoids light sets`); }
  return { avoid, why };
}

/** A contrasting family for a retry when the product melted into the set. */
export function contrastFamily(f: Pick<ProductLookFacts, "lightness">, current: LookFamily, clear: boolean): LookFamily {
  if (clear) return current === "bold_pop" ? "fresh_daylight" : "bold_pop";
  return f.lightness >= 0.5 ? (current === "luxe_dark" ? "bold_pop" : "luxe_dark") : current === "clean_minimal" ? "fresh_daylight" : "clean_minimal";
}
