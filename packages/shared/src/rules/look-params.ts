/* The video looks' three layers (A8.5, owner 2026-12-18; specs/ai/architecture.md §22.4 and "Video craft"):

     Layer 1, the creative style: a look family (rules/looks.ts LOOKS, extensible).
     Layer 2, the dynamic parameters per product: light intensity and direction, product scale, camera strength, type
              pairing, transition and its timing, ambient motion. Each style allows only COMPATIBLE RANGES (STYLE_RULES):
              code draws a value inside them, seeded per product + post, so every combination stays professional.
     Layer 3, the scene blocks: hero, reveal, detail, ambient, cta. Templates are block sequences (Showcase, Lookbook);
              each block has its own camera emphasis.

   The look is chosen from two SEPARATE records: the visual product profile (measured on the product's pixels and mask;
   words only where the pixels can't tell; every field may be "unknown", with its source and confidence) and the
   business info (price position, brand tone, audience, category). Pure code, no I/O. */
import { GLOSSY_SHINE, isMatte, LOOKS, priceTier, type PriceTier, materialsOf, shapeOf, type LookFamily, type LookType, type Material, type PhotoView, type ProductLookFacts, type Shape } from "./looks";
import type { VideoMotion, VideoTransition } from "./video";

/* =====================================================================================
   The two records
   ===================================================================================== */

/** Where a value came from: measured on the pixels or the mask (preferred), read from the product's words, or unknown. */
/** (A7.5) "vision": the configured AI read it from the photo (material, finish only; with its evidence). */
export type FieldSource = "pixels" | "mask" | "words" | "vision" | "unknown";
export type Field<T> = { value: T | "unknown"; source: FieldSource; confidence: number };
const known = <T>(value: T, source: FieldSource, confidence: number): Field<T> => ({ value, source, confidence: Math.round(confidence * 100) / 100 });
const unknown = <T>(): Field<T> => ({ value: "unknown", source: "unknown", confidence: 0 });

/** The photo's fitness for a cinematic composition, measured on the photo and its mask. */
export type PhotoQuality = {
  /** The product's own size in pixels (the short side of its box): a small one is enlarged and gets soft. */
  productPx: number;
  /** Sharpness of the product's pixels (mean gradient energy, 0–1 scaled). */
  sharpness: number;
  /** The product's exposure: too dark, fine, or blown out (share of clipped pixels). */
  exposure: "dark" | "ok" | "bright";
  /** How busy the photo's background is (edge density outside the product, 0–1): other objects, clutter. */
  clutter: number;
  /** 0–1 overall, and the plain problems (for the owner's photo tip). */
  score: number;
  issues: PhotoIssue[];
};
export type PhotoIssue = "small" | "blurry" | "dark" | "bright" | "cluttered" | "from_above";

export type VisualProfile = {
  colours: Field<{ hex: string; share: number }[]>;
  lightness: Field<number>;
  saturation: Field<number>;
  shape: Field<Shape>;
  aspect: Field<number>;
  /** Materials: measured cues (pixels) and the product's words; never assumed. */
  materials: Field<Material[]>;
  finish: Field<"glossy" | "matte" | "mixed">;
  complexity: Field<"simple" | "detailed">;
  transparency: Field<"clear" | "solid">;
  reflectivity: Field<"high" | "low">;
  angle: Field<PhotoView>;
  quality: Field<PhotoQuality>;
  /** (A7.5, images) More measured fields: the luminance contrast on the product (RMS, 0–1), its colour temperature
   *  (warm / neutral / cool from its red-blue balance), the photo's resolution, the product's box in the photo (shares)
   *  and its orientation. Optional: the video's records from A8.5 don't carry them. */
  contrast?: Field<number>;
  temperature?: Field<"warm" | "neutral" | "cool">;
  resolution?: Field<{ width: number; height: number }>;
  box?: Field<{ x: number; y: number; w: number; h: number }>;
  orientation?: Field<"upright" | "wide" | "square">;
};

export type BusinessInfo = {
  priceTier: PriceTier;
  tone: string | null;
  audience: string | null;
  category: string | null;
};

/** (A8.5 fix 1) The business record with "unknown" (null) where the shop didn't say: no price tier from too few
 *  prices, no category from the onboarding's "other", no tone from an empty field, no audience (not stored yet). One
 *  function for images and videos, so both read the business the same way. */
export function businessInfo(o: { price: number | null | undefined; shopPrices: readonly (number | null | undefined)[]; tone: string | null | undefined; category: string | null | undefined }): BusinessInfo {
  const category = o.category?.trim() || null;
  return { priceTier: priceTier(o.price, o.shopPrices), tone: o.tone?.trim() || null, audience: null, category: category && category !== "other" ? category : null };
}

/** The visual profile from what code measured (null: no cut-out) and the product's own words (only for what pixels
 *  can't tell: transparency, materials). Measured values win; a word cue is lower confidence; nothing is guessed. */
export function visualProfile(f: ProductLookFacts | null, o: { quality?: PhotoQuality | null; words?: string; materialWords?: Partial<Record<Material, readonly string[]>> } = {}): VisualProfile {
  const fromWords = materialsOf(null, o.words ?? "", o.materialWords ?? {});
  if (!f) {
    return {
      colours: unknown(), lightness: unknown(), saturation: unknown(), shape: unknown(), aspect: unknown(),
      materials: fromWords.length ? known(fromWords, "words", 0.5) : unknown(),
      finish: unknown(), complexity: unknown(),
      transparency: fromWords.includes("transparent") ? known("clear", "words", 0.5) : unknown(),
      reflectivity: unknown(), angle: unknown(), quality: o.quality ? known(o.quality, "pixels", 0.8) : unknown(),
    };
  }
  const pix = materialsOf(f);
  const mats = [...new Set([...pix, ...fromWords])];
  const seeThrough = f.seeThrough ?? null;
  // (A8.5 review) prefer "unknown" over a wrong value: a finish only with clear evidence (strong highlights, or an opaque
  // smooth surface with none); the angle only when the base's bow can't come from the product's own round shape
  const finish: Field<"glossy" | "matte" | "mixed"> = f.shine > GLOSSY_SHINE ? known("glossy", "pixels", 0.6) : isMatte(f) ? known("matte", "pixels", 0.55) : unknown();
  const angle: Field<PhotoView> = f.viewSure === false ? unknown() : known(f.view, "mask", f.view === "eye" ? 0.6 : 0.5);
  const transparency: Field<"clear" | "solid"> =
    seeThrough != null && seeThrough > 0.08 ? known("clear", "mask", 0.75)
      : fromWords.includes("transparent") ? known("clear", "words", 0.5)
        : seeThrough != null ? known("solid", "mask", 0.6) : unknown();
  return {
    colours: known(f.colours, "pixels", 0.9),
    lightness: known(f.lightness, "pixels", 0.95),
    saturation: known(f.saturation, "pixels", 0.95),
    shape: f.fill != null ? known(shapeOf(f), "mask", 0.85) : unknown(),
    aspect: known(f.aspect, "mask", 0.95),
    materials: mats.length ? known(mats, fromWords.length && !pix.length ? "words" : "pixels", fromWords.length && pix.length ? 0.7 : 0.55) : unknown(),
    finish,
    complexity: f.detail != null ? known(f.detail > 0.45 ? "detailed" : "simple", "pixels", 0.7) : unknown(),
    transparency,
    reflectivity: f.shine > GLOSSY_SHINE ? known("high", "pixels", 0.6) : f.shine < 0.01 && (seeThrough ?? 0) < 0.05 ? known("low", "pixels", 0.5) : unknown(),
    angle,
    quality: o.quality ? known(o.quality, "pixels", 0.8) : unknown(),
  };
}

/** The problems a photo has for a video, from measured numbers (thresholds in the spec). */
export function photoIssues(q: Omit<PhotoQuality, "issues" | "score">, view: PhotoView | null): { score: number; issues: PhotoIssue[] } {
  const issues: PhotoIssue[] = [];
  if (q.productPx < 500) issues.push("small");
  if (q.sharpness < 0.18) issues.push("blurry");
  if (q.exposure === "dark") issues.push("dark");
  if (q.exposure === "bright") issues.push("bright");
  if (q.clutter > 0.22) issues.push("cluttered");
  if (view === "top") issues.push("from_above");
  const score = Math.max(0, 1 - 0.22 * issues.filter((x) => x !== "from_above").length - (view === "top" ? 0.1 : 0));
  return { score: Math.round(score * 100) / 100, issues };
}

/** The owner's photo tip for a video's label (English, as every label; plain): only when something is off. */
export function photoAdvice(q: PhotoQuality | null | undefined): string | null {
  if (!q || !q.issues.length) return null;
  const say: Record<PhotoIssue, string> = {
    small: "a larger photo of the product",
    blurry: "a sharper photo",
    dark: "more light on the product",
    bright: "softer light (parts of the product are washed out)",
    cluttered: "a plain background with nothing else in it",
    from_above: "the product photographed at eye level",
  };
  return `Tip for a better video: ${q.issues.map((i) => say[i]).join(", ")}.`;
}

/** The look's input from the two records (+ seed and recent looks): the business info and the measured profile. */
export function profileFacts(p: VisualProfile): ProductLookFacts | null {
  if (p.lightness.value === "unknown" || p.saturation.value === "unknown" || p.colours.value === "unknown") return null;
  return {
    colours: p.colours.value,
    lightness: p.lightness.value,
    saturation: p.saturation.value,
    shine: p.reflectivity.value === "high" ? 0.08 : 0.02,
    aspect: p.aspect.value === "unknown" ? 1 : p.aspect.value,
    view: p.angle.value === "unknown" ? "eye" : p.angle.value,
  };
}

/* =====================================================================================
   Layer 2: each style's compatible parameter ranges
   ===================================================================================== */

export type Range = readonly [number, number];
export type StyleRules = {
  /** The light rig: intensity (× the variant's spot and rim) and where the key light comes from (share of width). */
  light: Range;
  lightX: Range;
  /** The product's size (× its resting box; capped so the camera's closest frame keeps it in its zone). */
  scale: Range;
  /** The camera's strength (× the template's move): calm styles move less. */
  camera: Range;
  /** Allowed transitions and their length (seconds). No fast whips in calm styles. */
  transitions: readonly VideoTransition[];
  transitionSec: Range;
  /** Allowed type pairings (the first is the style's own). */
  types: readonly LookType[];
  /** The wall's lightness (HSL L, 0–1): a dark style keeps a dark stage, a light one a light stage. */
  wall: Range;
  /** Motions the style accepts; another one becomes the nearest allowed. */
  motions: readonly VideoMotion[];
};

const T = (display: LookType["display"], text: LookType["text"], o: Partial<LookType> = {}): LookType => ({ display, text, upper: false, tracking: 0, fill: "solid", rule: false, price: "pill", ...o });
const ALL: VideoMotion[] = ["push_in", "zoom_in", "zoom_out", "pan_left", "pan_right", "still"];

export const STYLE_RULES: Record<LookFamily, StyleRules> = {
  luxe_dark: { light: [0.85, 1.15], lightX: [0.25, 0.75], scale: [1, 1.06], camera: [0.5, 0.65], transitions: ["fade"], transitionSec: [0.45, 0.6], types: [LOOKS.luxe_dark.type, T({ font: "playfair", weight: 600 }, { font: "montserrat", weight: 500 }, { upper: true, tracking: 0.06, fill: "metal", rule: true, price: "plain" })], wall: [0, 0.3], motions: ["push_in", "zoom_in", "zoom_out", "pan_left", "pan_right"] },
  soft_pastel: { light: [0.85, 1.1], lightX: [0.3, 0.7], scale: [1, 1.05], camera: [0.6, 0.75], transitions: ["fade"], transitionSec: [0.35, 0.5], types: [LOOKS.soft_pastel.type, T({ font: "montserrat", weight: 600 }, { font: "montserrat", weight: 500 }, { upper: true, tracking: 0.06, rule: true, price: "plain" })], wall: [0.62, 1], motions: ["push_in", "zoom_in", "zoom_out", "pan_left", "pan_right"] },
  fresh_daylight: { light: [0.9, 1.2], lightX: [0.15, 0.85], scale: [1, 1.04], camera: [0.7, 0.85], transitions: ["fade", "zoom"], transitionSec: [0.3, 0.45], types: [LOOKS.fresh_daylight.type, T({ font: "playfair", weight: 800 }, { font: "montserrat", weight: 500 }, { price: "pill" })], wall: [0.62, 1], motions: ALL.filter((m) => m !== "still") },
  bold_pop: { light: [0.9, 1.2], lightX: [0.3, 0.7], scale: [1, 1.02], camera: [0.9, 1], transitions: ["zoom", "cut"], transitionSec: [0.18, 0.3], types: [LOOKS.bold_pop.type, T({ font: "montserrat", weight: 800 }, { font: "montserrat", weight: 500 }, { upper: true, tracking: 0.02, price: "block" })], wall: [0.3, 0.8], motions: ALL.filter((m) => m !== "still") },
  warm_cosy: { light: [0.8, 1.1], lightX: [0.2, 0.8], scale: [1, 1.05], camera: [0.6, 0.8], transitions: ["fade"], transitionSec: [0.4, 0.55], types: [LOOKS.warm_cosy.type, T({ font: "playfair", weight: 600 }, { font: "montserrat", weight: 500 }, { price: "plain", rule: true })], wall: [0, 0.35], motions: ["push_in", "zoom_in", "zoom_out", "pan_left", "pan_right"] },
  clean_minimal: { light: [0.8, 1.05], lightX: [0.35, 0.65], scale: [1, 1.05], camera: [0.55, 0.7], transitions: ["fade"], transitionSec: [0.35, 0.5], types: [LOOKS.clean_minimal.type, T({ font: "montserrat", weight: 800 }, { font: "montserrat", weight: 500 }, { upper: false, tracking: 0, price: "plain", rule: true })], wall: [0.12, 1], motions: ["push_in", "zoom_in", "zoom_out", "pan_left", "pan_right"] },
  street_urban: { light: [0.9, 1.2], lightX: [0.2, 0.8], scale: [1, 1.02], camera: [0.85, 1], transitions: ["cut", "zoom"], transitionSec: [0.2, 0.35], types: [LOOKS.street_urban.type, T({ font: "montserrat", weight: 800 }, { font: "montserrat", weight: 500 }, { upper: true, tracking: 0.04, price: "block" })], wall: [0, 0.4], motions: ALL.filter((m) => m !== "still") },
  festive: { light: [0.9, 1.2], lightX: [0.3, 0.7], scale: [1, 1.04], camera: [0.7, 0.85], transitions: ["fade", "zoom"], transitionSec: [0.3, 0.45], types: [LOOKS.festive.type, T({ font: "cinzel", weight: 700 }, { font: "montserrat", weight: 500 }, { upper: true, tracking: 0.06, fill: "metal", rule: true, price: "pill" })], wall: [0, 0.4], motions: ALL.filter((m) => m !== "still") },
  photo_scene: { light: [1, 1], lightX: [0.2, 0.8], scale: [1, 1], camera: [0.8, 0.9], transitions: ["fade"], transitionSec: [0.3, 0.4], types: [LOOKS.photo_scene.type], wall: [0, 1], motions: ALL },
};

/** The parameters drawn for one video (inside its style's ranges). */
export type LookParams = { light: number; lightX: number; scale: number; camera: number; transition: VideoTransition; transitionSec: number; type: number };

/** A seeded draw inside each range (one stream of numbers per seed). The photo's quality narrows the product's scale: a
 *  small or soft photo isn't blown up as far. Bright, glassy products get the lower half of the light range. */
export function lookParams(family: LookFamily, seed: number, p?: { quality?: PhotoQuality | null; facts?: ProductLookFacts | null }): LookParams {
  const r = STYLE_RULES[family];
  let a = (seed >>> 0) || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const inR = (x: Range, q = next()) => Math.round((x[0] + (x[1] - x[0]) * q) * 1000) / 1000;
  const lightQ = p?.facts && p.facts.lightness > 0.7 ? next() * 0.5 : next();
  const scaleQ = p?.quality && (p.quality.issues.includes("small") || p.quality.issues.includes("blurry")) ? next() * 0.3 : next();
  return {
    light: inR(r.light, lightQ),
    lightX: inR(r.lightX),
    scale: inR(r.scale, scaleQ),
    camera: inR(r.camera),
    transition: r.transitions[Math.floor(next() * r.transitions.length)],
    transitionSec: inR(r.transitionSec),
    type: Math.floor(next() * r.types.length),
  };
}

/** What breaks a style's constraints (empty: fine). Tests run every generated combination through this. */
export function paramViolations(family: LookFamily, p: LookParams, extra: { wallLightness?: number } = {}): string[] {
  const r = STYLE_RULES[family];
  const out: string[] = [];
  const within = (name: string, v: number, x: Range) => { if (v < x[0] - 1e-9 || v > x[1] + 1e-9) out.push(`${name} ${v} outside ${x[0]}–${x[1]}`); };
  within("light", p.light, r.light);
  within("lightX", p.lightX, r.lightX);
  within("scale", p.scale, r.scale);
  within("camera", p.camera, r.camera);
  within("transitionSec", p.transitionSec, r.transitionSec);
  if (!r.transitions.includes(p.transition)) out.push(`transition ${p.transition} not allowed`);
  if (p.type < 0 || p.type >= r.types.length) out.push(`type ${p.type} not allowed`);
  if (extra.wallLightness != null) within("wall", extra.wallLightness, r.wall);
  return out;
}

/** A motion the style allows: another one becomes the nearest allowed (a still → a slow zoom). */
export function styleMotion(family: LookFamily, m: VideoMotion): VideoMotion {
  const ok = STYLE_RULES[family].motions;
  if (ok.includes(m)) return m;
  return ok.includes("zoom_in") ? "zoom_in" : ok[0];
}

/* =====================================================================================
   Layer 3: scene blocks
   ===================================================================================== */

/** The building blocks a video is assembled from. hero: the product's first, strongest frame (a push-in, words from
 *  the first frame); reveal: the product with a selling line; detail: a closer, slower look; ambient: the look's set
 *  with words only (no product photo); cta: the close, the price, a settling camera. */
export const SCENE_BLOCKS = ["hero", "reveal", "detail", "ambient", "cta"] as const;
export type SceneBlock = (typeof SCENE_BLOCKS)[number];

/** Each block's camera emphasis (× the style's camera strength, capped at 1) and preferred moves. */
export const BLOCK_RULES: Record<SceneBlock, { camera: number; motions: readonly VideoMotion[] }> = {
  hero: { camera: 1, motions: ["push_in"] },
  reveal: { camera: 1, motions: ["pan_left", "pan_right", "zoom_in"] },
  detail: { camera: 1.3, motions: ["zoom_in", "push_in"] },
  ambient: { camera: 0.6, motions: ["zoom_in", "zoom_out", "still"] },
  cta: { camera: 0.7, motions: ["zoom_out", "zoom_in"] },
};

/** Templates as compositions of blocks (n scenes): Showcase = hero, reveal/detail in turn, cta; Lookbook = hero, a
 *  reveal per look, cta. A scene with no product photo is an ambient block. */
export const TEMPLATE_BLOCKS: Record<string, (n: number) => SceneBlock[]> = {
  Showcase: (n) => ["hero", ...Array.from({ length: Math.max(0, n - 2) }, (_, i): SceneBlock => (i % 2 ? "detail" : "reveal")), ...(n > 1 ? (["cta"] as SceneBlock[]) : [])],
  Lookbook: (n) => ["hero", ...Array.from({ length: Math.max(0, n - 2) }, (): SceneBlock => "reveal"), ...(n > 1 ? (["cta"] as SceneBlock[]) : [])],
};

export function blocksFor(template: string, n: number, hasProduct: readonly boolean[] = []): SceneBlock[] {
  const make = TEMPLATE_BLOCKS[template] ?? TEMPLATE_BLOCKS.Showcase;
  return make(n).map((b, i) => (hasProduct[i] === false && b !== "cta" && b !== "hero" ? "ambient" : b));
}

/** A block's motion: the storyboard's when the block and the style allow it, else the block's first allowed one. */
export function blockMotion(block: SceneBlock, family: LookFamily, requested: VideoMotion): VideoMotion {
  const b = BLOCK_RULES[block].motions;
  const m = b.includes(requested) ? requested : b[0];
  return styleMotion(family, m);
}

export const blockCamera = (block: SceneBlock, styleCamera: number) => Math.min(1, styleCamera * BLOCK_RULES[block].camera);
