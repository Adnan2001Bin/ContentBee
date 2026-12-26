/* Video looks (A8.5, specs/ai/architecture.md §22.4). A look is everything around the product in a video: the background
   family and its variant (drawn by code, no image service), the palette (made from the product's OWN colours, so a red
   mug and a blue scarf never get the same video), the light rig (spot, rim, reflection), the floor, the camera's
   strength, the transition, the type pairing and the music moods.

   Code picks the look from facts: the product's pixels (its colours, brightness, shine, the angle the photo was taken
   from), its price against the shop's range, the business category and the brand's tone. The AI's storyboard may
   suggest a style from the allowed list ("AI suggests, code decides"). The pick is seeded by product + post + attempt:
   a re-render keeps the look, "New video" rotates to another, and a workspace never gets the same look twice in a row.

   Pure: no I/O. The media package draws the looks, the video package renders their motion and type. No country,
   language, currency or platform is named here. */
import type { MusicMood, VideoTransition } from "./video";
import { BRAND } from "../brand";

export const LOOK_FAMILIES = ["luxe_dark", "soft_pastel", "fresh_daylight", "bold_pop", "warm_cosy", "clean_minimal", "street_urban", "festive", "photo_scene"] as const;
export type LookFamily = (typeof LOOK_FAMILIES)[number];
/** The families drawn entirely by code (every family but the photographed/AI scenes). */
export type DrawnFamily = Exclude<LookFamily, "photo_scene">;
export const isLookFamily = (x: unknown): x is LookFamily => typeof x === "string" && (LOOK_FAMILIES as readonly string[]).includes(x);

/** What stands behind the product (the media package draws each one). */
export type Backdrop =
  | "stage" | "chains" | "smoke" // luxe
  | "sweep" | "arches" | "blobs" // pastel
  | "window" | "leaves" | "plinth" // daylight
  | "blocks" | "stripes" | "dots" // pop
  | "bokeh" | "fireside" // cosy
  | "grid" | "cube" | "graphite" // minimal
  | "concrete" | "neon" // urban
  | "confetti" | "sparkle" | "ribbon" // festive
  | "photo"; // a library / AI scene
/** What the product stands on: a glossy floor (a clear reflection of the product), a matte one (a faint one), a
 *  pedestal, or nothing (a floorless backdrop: soft shadow only; also the choice for photos taken from above). */
export type FloorKind = "glossy" | "matte" | "pedestal" | "none";
/** Ambient motion that never stops (drawn by the Remotion template behind the product; the FFmpeg fallback has none). */
export type AmbientKind = "dust" | "bokeh" | "embers" | "confetti" | "sparkle" | "none";

/** A font pairing (the video package maps the keys to bundled free-licence font files). */
export type FontKey = "cinzel" | "playfair" | "montserrat" | "bebas";
export type FontWeight = 300 | 400 | 500 | 600 | 700 | 800;
export type LookType = {
  display: { font: FontKey; weight: FontWeight };
  text: { font: FontKey; weight: FontWeight };
  /** Headline in capitals (the font's own capitals: the words are not changed, only shown in capitals). */
  upper: boolean;
  /** Letter spacing of the headline (em). */
  tracking: number;
  /** "metal": a light → accent gradient fill (luxe, festive); "solid": one ink colour. */
  fill: "metal" | "solid";
  /** A thin rule under the headline. */
  rule: boolean;
  /** How the price shows: "plain" (words in the ink, a rule), "pill" (a filled pill), "block" (a square block). */
  price: "plain" | "pill" | "block";
};

export type LookVariant = {
  backdrop: Backdrop;
  floor: FloorKind;
  ambient: AmbientKind;
  /** The light: where the key light comes from (share of the width), the spot behind the product, the rim glow around
   *  it, a light band that sweeps once behind it, and a drifting haze layer. 0–1. */
  light: { x: number; spot: number; rim: number; sweep: boolean; haze: number };
};

export type LookSpec = {
  family: DrawnFamily | "photo_scene";
  /** The look's name in the label and samples. */
  name: string;
  /** The one word the storyboard's AI may suggest for it. */
  style: string;
  tone: "dark" | "light";
  transition: VideoTransition;
  /** How strongly the camera moves (1 = the template's own; elegant looks move less). */
  camera: number;
  moods: readonly MusicMood[];
  type: LookType;
  variants: readonly LookVariant[];
  /** The key light's colour bias (white balance of the stage): warm, neutral or cool. */
  key: "warm" | "neutral" | "cool";
};

const V = (backdrop: Backdrop, floor: FloorKind, ambient: AmbientKind, light: Partial<LookVariant["light"]> = {}): LookVariant => ({ backdrop, floor, ambient, light: { x: 0.5, spot: 0.6, rim: 0.4, sweep: false, haze: 0, ...light } });

/** The looks. Each family has variants that differ in backdrop, floor and light (more variety inside one family). */
export const LOOKS: Record<LookFamily, LookSpec> = {
  luxe_dark: {
    family: "luxe_dark", name: "Luxury dark", style: "luxurious", tone: "dark", transition: "fade", camera: 0.6, moods: ["elegant", "calm"], key: "warm",
    type: { display: { font: "cinzel", weight: 700 }, text: { font: "montserrat", weight: 500 }, upper: true, tracking: 0.08, fill: "metal", rule: true, price: "plain" },
    variants: [V("stage", "pedestal", "dust", { x: 0.7, spot: 0.9, rim: 0.85, sweep: true }), V("chains", "glossy", "sparkle", { spot: 0.75, rim: 0.8 }), V("smoke", "glossy", "embers", { spot: 0.7, rim: 0.9, haze: 0.9, sweep: true })],
  },
  soft_pastel: {
    family: "soft_pastel", name: "Soft studio", style: "soft", tone: "light", transition: "fade", camera: 0.7, moods: ["calm", "elegant", "playful"], key: "neutral",
    type: { display: { font: "playfair", weight: 600 }, text: { font: "montserrat", weight: 500 }, upper: false, tracking: 0, fill: "solid", rule: false, price: "pill" },
    variants: [V("sweep", "matte", "bokeh", { spot: 0.5, rim: 0.25 }), V("arches", "pedestal", "bokeh", { x: 0.35, spot: 0.45, rim: 0.2 }), V("blobs", "none", "bokeh", { spot: 0.4, rim: 0.25 })],
  },
  fresh_daylight: {
    family: "fresh_daylight", name: "Fresh daylight", style: "fresh", tone: "light", transition: "fade", camera: 0.8, moods: ["upbeat", "calm"], key: "neutral",
    type: { display: { font: "montserrat", weight: 800 }, text: { font: "montserrat", weight: 500 }, upper: false, tracking: -0.01, fill: "solid", rule: false, price: "pill" },
    variants: [V("window", "matte", "dust", { x: 0.25, spot: 0.4, rim: 0.15, sweep: true }), V("leaves", "matte", "dust", { x: 0.75, spot: 0.35, rim: 0.15 }), V("plinth", "pedestal", "none", { x: 0.3, spot: 0.45, rim: 0.2 })],
  },
  bold_pop: {
    family: "bold_pop", name: "Colour pop", style: "bold", tone: "light", transition: "zoom", camera: 1, moods: ["upbeat", "playful"], key: "neutral",
    type: { display: { font: "bebas", weight: 400 }, text: { font: "montserrat", weight: 800 }, upper: true, tracking: 0.03, fill: "solid", rule: false, price: "block" },
    variants: [V("blocks", "none", "confetti", { spot: 0.3, rim: 0.2 }), V("stripes", "matte", "none", { spot: 0.3, rim: 0.25 }), V("dots", "none", "confetti", { spot: 0.35, rim: 0.2 })],
  },
  warm_cosy: {
    family: "warm_cosy", name: "Warm and cosy", style: "cosy", tone: "dark", transition: "fade", camera: 0.7, moods: ["calm", "elegant"], key: "warm",
    type: { display: { font: "playfair", weight: 800 }, text: { font: "montserrat", weight: 500 }, upper: false, tracking: 0, fill: "solid", rule: true, price: "pill" },
    variants: [V("bokeh", "matte", "bokeh", { x: 0.35, spot: 0.7, rim: 0.55 }), V("fireside", "glossy", "embers", { x: 0.3, spot: 0.8, rim: 0.6, haze: 0.4 })],
  },
  clean_minimal: {
    family: "clean_minimal", name: "Clean minimal", style: "minimal", tone: "light", transition: "fade", camera: 0.65, moods: ["calm", "upbeat"], key: "cool",
    type: { display: { font: "montserrat", weight: 600 }, text: { font: "montserrat", weight: 500 }, upper: true, tracking: 0.08, fill: "solid", rule: true, price: "plain" },
    variants: [V("grid", "glossy", "none", { spot: 0.4, rim: 0.2, sweep: true }), V("cube", "pedestal", "dust", { x: 0.3, spot: 0.45, rim: 0.25 }), V("graphite", "glossy", "dust", { spot: 0.6, rim: 0.55, sweep: true })],
  },
  street_urban: {
    family: "street_urban", name: "Street", style: "urban", tone: "dark", transition: "slide", camera: 0.95, moods: ["upbeat", "playful"], key: "cool",
    type: { display: { font: "bebas", weight: 400 }, text: { font: "montserrat", weight: 800 }, upper: true, tracking: 0.05, fill: "solid", rule: false, price: "block" },
    variants: [V("concrete", "matte", "dust", { x: 0.65, spot: 0.6, rim: 0.5, haze: 0.35 }), V("neon", "glossy", "none", { spot: 0.5, rim: 0.8 })],
  },
  festive: {
    family: "festive", name: "Festive", style: "festive", tone: "dark", transition: "fade", camera: 0.8, moods: ["playful", "upbeat", "elegant"], key: "warm",
    type: { display: { font: "playfair", weight: 800 }, text: { font: "montserrat", weight: 500 }, upper: false, tracking: 0.01, fill: "metal", rule: true, price: "pill" },
    variants: [V("confetti", "glossy", "confetti", { spot: 0.7, rim: 0.6 }), V("sparkle", "pedestal", "sparkle", { spot: 0.8, rim: 0.7, sweep: true }), V("ribbon", "matte", "sparkle", { spot: 0.6, rim: 0.5 })],
  },
  photo_scene: {
    family: "photo_scene", name: "Photo scene", style: "natural", tone: "light", transition: "fade", camera: 0.85, moods: ["calm", "upbeat", "elegant", "playful"], key: "neutral",
    type: { display: { font: "montserrat", weight: 800 }, text: { font: "montserrat", weight: 500 }, upper: false, tracking: -0.01, fill: "solid", rule: false, price: "pill" },
    variants: [V("photo", "matte", "dust", { spot: 0, rim: 0.3 })],
  },
};

/* ---------- (A8.5 review) type rules: readable headlines on a phone ---------- */

/** What kind of face a font key is (the minimum headline weight depends on it). */
export const FONT_CLASS: Record<FontKey, "serif" | "sans" | "display"> = { cinzel: "serif", playfair: "serif", montserrat: "sans", bebas: "display" };
/** The thinnest weight a headline may use per face kind (thin and hairline weights are unreadable at 3 % cap height on a
 *  phone): sans ≥ 500, serif display ≥ 600; a condensed display face (one heavy weight) its own 400. Body text ≥ 500. */
export const HEADLINE_MIN_WEIGHT = { serif: 600, sans: 500, display: 400 } as const;
export const TEXT_MIN_WEIGHT = 500;
/** A headline's letter spacing at most (em): wide spacing makes a line too long to reach the cap height. */
export const HEADLINE_MAX_TRACKING = 0.08;
/** What breaks the type rules for a type pairing (empty: fine). Tests run every style's pairings through this. */
export function typeViolations(t: LookType): string[] {
  const out: string[] = [];
  const min = HEADLINE_MIN_WEIGHT[FONT_CLASS[t.display.font]];
  if (t.display.weight < min) out.push(`headline ${t.display.font} ${t.display.weight} < ${min}`);
  if (t.text.weight < TEXT_MIN_WEIGHT) out.push(`text ${t.text.font} ${t.text.weight} < ${TEXT_MIN_WEIGHT}`);
  if (t.tracking > HEADLINE_MAX_TRACKING + 1e-9) out.push(`tracking ${t.tracking} > ${HEADLINE_MAX_TRACKING}`);
  return out;
}

/* ---------- (A8.5 review) brand cards and no-product videos: a designed layout per style ---------- */

/** How a look lays out a card (no product photo): the words' alignment, a shape behind them in the brand's colour, the
 *  brand's name as a small line under the headline. Honest: shapes and type only, never an invented product. */
export type CardDesign = { align: "centre" | "left"; shape: "frame" | "arch" | "band" | "block" | "disc" | "lines" | "tape" | "ring" | "none"; brandLine: boolean };
export const CARD_DESIGN: Record<LookFamily, CardDesign> = {
  luxe_dark: { align: "centre", shape: "frame", brandLine: true },
  soft_pastel: { align: "centre", shape: "arch", brandLine: true },
  fresh_daylight: { align: "left", shape: "band", brandLine: true },
  bold_pop: { align: "left", shape: "block", brandLine: true },
  warm_cosy: { align: "centre", shape: "disc", brandLine: true },
  clean_minimal: { align: "left", shape: "lines", brandLine: true },
  street_urban: { align: "left", shape: "tape", brandLine: true },
  festive: { align: "centre", shape: "ring", brandLine: true },
  photo_scene: { align: "centre", shape: "none", brandLine: true },
};

/* ---------- product facts (from the product's own pixels) ---------- */

/** How the product photo was taken: at eye level, from a little above (the base shows as an ellipse) or from straight
 *  above (a flat lay). Read from the cut-out's shape by the media package (`productFacts`). */
export type PhotoView = "eye" | "high" | "top";

export type ProductLookFacts = {
  /** Its main colours (hex, most first) with their shares of the product's solid pixels. */
  colours: { hex: string; share: number }[];
  /** Mean lightness (0–1) and saturation (0–1) of its solid pixels. */
  lightness: number;
  saturation: number;
  /** Share of near-white, colourless highlight pixels (glass, metal, gloss): 0–1. */
  shine: number;
  /** Height / width of the product's own shape. */
  aspect: number;
  view: PhotoView;
  /** (A8.5, any product) How busy its surface is (mean local contrast of its solid pixels, 0–1: smooth glass and
   *  plastic low, fabric, wood, food and plants high); how much of its box its shape fills (a round or square thing
   *  ~0.75–1, a bicycle part or a plant less); how much of the photo it fills (a small cut-out has few pixels). */
  texture?: number;
  fill?: number;
  size?: number;
  /** (A8.5) Share of the product's area the cut-out service left partly see-through (glass, clear packaging), measured
   *  on the mask BEFORE cleaning; and how detailed it is (0–1: surface texture and the number of distinct colours). */
  seeThrough?: number;
  detail?: number;
  /** (A8.5 review) How far the base bows (per its width; `baseDepth`), and whether the angle read from it is sure (a
   *  round or bulging product bows at eye level too: then the angle is "unknown" in the profile). */
  depth?: number;
  viewSure?: boolean;
  /** (A8.5 review) How ragged the cleaned outline is (its perimeter against a smoothed one's, minus 1): a see-through
   *  product with a ragged edge is shown whole (full-bleed) instead of cut out. */
  roughness?: number;
};

/** (A8.5) Materials and finishes a look can flatter: read from the product's pixels and from its description's words
 *  (the language registry's `materialWords`). */
export const MATERIALS = ["glossy", "matte", "transparent", "metal", "fabric", "wood", "organic", "food", "paper", "plastic", "ceramic"] as const;
export type Material = (typeof MATERIALS)[number];
/** (A8.5) A product's shape class, from its own outline. */
export type Shape = "tall" | "wide" | "round" | "irregular" | "compact";

export function shapeOf(p: Pick<ProductLookFacts, "aspect" | "fill">): Shape {
  const fill = p.fill ?? 0.7;
  if (fill < 0.45) return "irregular";
  if (p.aspect >= 1.5) return "tall";
  if (p.aspect <= 0.67) return "wide";
  if (fill >= 0.68 && fill <= 0.86 && p.aspect > 0.8 && p.aspect < 1.25) return "round";
  return "compact";
}

/** (A8.5 review) Thresholds for what the pixels may claim (prefer "unknown" over a wrong value). */
export const GLOSSY_SHINE = 0.08;
export const isMatte = (p: Pick<ProductLookFacts, "shine" | "texture" | "seeThrough">) => p.shine < 0.004 && p.texture != null && p.texture < 0.04 && (p.seeThrough ?? 0) < 0.05;

/** (A8.5) The product's materials: from its pixels (shine → glossy, a smooth surface → matte, a busy one → fabric or
 *  organic) and from whole words of its description in the registry's `materialWords` of its language. */
export function materialsOf(p: ProductLookFacts | null, text = "", words: Partial<Record<Material, readonly string[]>> = {}): Material[] {
  const out = new Set<Material>();
  // (A8.5 review) the pixels only say what they can show: strong highlights (glossy) and, on an opaque product, a
  // smooth surface with no highlight at all (matte). A busy surface is NOT fabric or organic (a watch dial is busy):
  // those come from the product's words only. No evidence: nothing (the profile says "unknown").
  if (p) {
    if (p.shine > GLOSSY_SHINE) out.add("glossy");
    if (isMatte(p)) out.add("matte");
  }
  const t = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, " ")} `;
  for (const m of MATERIALS) if ((words[m] ?? []).some((w) => t.includes(` ${w.toLowerCase()} `))) out.add(m);
  return [...out];
}

/** Where the product's price sits in the shop's range: "high" in the top third, "low" in the bottom third, "mid"
 *  between. (A8.5 fix 1: prefer "unknown" over a guess) no price, or fewer than 3 priced products in the shop:
 *  "unknown" (it moves no look). */
export type PriceTier = "low" | "mid" | "high" | "unknown";
export function priceTier(price: number | null | undefined, shop: readonly (number | null | undefined)[]): PriceTier {
  const list = shop.filter((p): p is number => typeof p === "number" && p > 0).sort((a, b) => a - b);
  if (price == null || !(price > 0) || list.length < 3) return "unknown";
  const below = list.filter((p) => p < price).length;
  const share = below / Math.max(1, list.length - 1);
  return share >= 0.67 ? "high" : share <= 0.33 ? "low" : "mid";
}

/* ---------- fit: which looks suit a product and a business ---------- */

/** How well each drawn family suits a business category (an onboarding starter id). Unknown: "other". */
export const LOOK_FIT: { categories: Record<string, Partial<Record<LookFamily, number>>>; tones: Record<string, Partial<Record<LookFamily, number>>> } = {
  categories: {
    fashion: { soft_pastel: 0.8, bold_pop: 0.8, street_urban: 0.8, clean_minimal: 0.7, fresh_daylight: 0.65, luxe_dark: 0.6, festive: 0.4, warm_cosy: 0.4, photo_scene: 0.45 },
    food: { warm_cosy: 0.9, fresh_daylight: 0.9, bold_pop: 0.7, festive: 0.6, soft_pastel: 0.55, photo_scene: 0.55, street_urban: 0.4, clean_minimal: 0.3, luxe_dark: 0.3 },
    beauty: { luxe_dark: 0.9, soft_pastel: 0.9, fresh_daylight: 0.65, clean_minimal: 0.6, bold_pop: 0.5, festive: 0.45, warm_cosy: 0.45, photo_scene: 0.45, street_urban: 0.2 },
    fitness: { bold_pop: 0.9, street_urban: 0.9, fresh_daylight: 0.7, clean_minimal: 0.6, photo_scene: 0.45, soft_pastel: 0.3, luxe_dark: 0.25, warm_cosy: 0.2, festive: 0.3 },
    electronics: { clean_minimal: 0.95, street_urban: 0.65, bold_pop: 0.6, luxe_dark: 0.55, fresh_daylight: 0.45, photo_scene: 0.45, soft_pastel: 0.35, festive: 0.3, warm_cosy: 0.25 },
    other: { warm_cosy: 0.7, fresh_daylight: 0.7, soft_pastel: 0.65, clean_minimal: 0.65, luxe_dark: 0.6, bold_pop: 0.6, festive: 0.5, street_urban: 0.45, photo_scene: 0.5 },
  },
  tones: {
    elegant: { luxe_dark: 0.3, soft_pastel: 0.2, clean_minimal: 0.15, warm_cosy: 0.1, bold_pop: -0.3, street_urban: -0.3 },
    playful: { bold_pop: 0.3, festive: 0.2, soft_pastel: 0.1, luxe_dark: -0.2, clean_minimal: -0.1 },
    friendly: { fresh_daylight: 0.2, warm_cosy: 0.2, soft_pastel: 0.1, luxe_dark: -0.1 },
    professional: { clean_minimal: 0.3, luxe_dark: 0.1, fresh_daylight: 0.05, festive: -0.2, bold_pop: -0.1 },
  },
};

/** (A8.5) What each look flatters, as data (add a look = a LOOKS entry, its traits and its backdrop drawing). Scores
 *  start at `base`; the product's own properties move them; the business category only nudges (CATEGORY_NUDGE). */
export type LookTraits = {
  base: number;
  /** The product lightness range the stage flatters (a bright product on a dark stage looks pasted in). */
  light: [number, number];
  vivid: number;
  muted: number;
  shine: number;
  texture: number;
  warm: number;
  cool: number;
  materials: Partial<Record<Material, number>>;
  shapes: Partial<Record<Shape, number>>;
  tiers: { high: number; low: number };
};
export const LOOK_TRAITS: Record<LookFamily, LookTraits> = {
  luxe_dark: { base: 0.6, light: [0.15, 0.62], vivid: -0.05, muted: 0.05, shine: 0.14, texture: -0.05, warm: 0.08, cool: 0, materials: { glossy: 0.12, transparent: 0.14, metal: 0.14, ceramic: 0.05, food: -0.1, paper: -0.05, plastic: -0.1 }, shapes: { tall: 0.06, round: 0.04 }, tiers: { high: 0.25, low: -0.25 } },
  soft_pastel: { base: 0.6, light: [0.35, 0.95], vivid: -0.05, muted: 0.1, shine: 0.03, texture: 0, warm: 0.03, cool: 0.03, materials: { ceramic: 0.1, fabric: 0.06, paper: 0.06, plastic: 0.04, glossy: 0.03 }, shapes: { round: 0.05, compact: 0.03 }, tiers: { high: 0.03, low: 0 } },
  fresh_daylight: { base: 0.6, light: [0.25, 0.9], vivid: 0.04, muted: 0, shine: 0, texture: 0.06, warm: 0.02, cool: 0.04, materials: { organic: 0.14, food: 0.1, wood: 0.08, ceramic: 0.06, fabric: 0.05, paper: 0.05 }, shapes: { irregular: 0.06, tall: 0.03 }, tiers: { high: 0, low: 0.1 } },
  bold_pop: { base: 0.58, light: [0.2, 0.85], vivid: 0.16, muted: -0.08, shine: 0, texture: 0, warm: 0.03, cool: 0.03, materials: { plastic: 0.12, fabric: 0.05, paper: 0.05, transparent: -0.08 }, shapes: { compact: 0.04, wide: 0.03 }, tiers: { high: -0.1, low: 0.15 } },
  warm_cosy: { base: 0.6, light: [0.2, 0.7], vivid: 0, muted: 0.03, shine: 0.02, texture: 0.08, warm: 0.14, cool: -0.1, materials: { wood: 0.14, food: 0.14, fabric: 0.1, ceramic: 0.08, organic: 0.06, paper: 0.06, plastic: -0.1 }, shapes: { round: 0.03 }, tiers: { high: 0, low: 0.03 } },
  clean_minimal: { base: 0.6, light: [0.1, 0.9], vivid: -0.04, muted: 0.1, shine: 0.12, texture: -0.06, warm: -0.02, cool: 0.1, materials: { metal: 0.12, plastic: 0.1, glossy: 0.08, ceramic: 0.05, transparent: 0.05, food: -0.12, organic: -0.05 }, shapes: { compact: 0.04, wide: 0.04 }, tiers: { high: 0.1, low: 0 } },
  street_urban: { base: 0.55, light: [0.1, 0.7], vivid: 0.08, muted: 0, shine: 0.03, texture: 0.03, warm: 0, cool: 0.06, materials: { fabric: 0.1, metal: 0.06, plastic: 0.05, food: -0.12, ceramic: -0.05 }, shapes: { wide: 0.03, irregular: 0.03 }, tiers: { high: -0.05, low: 0.05 } },
  festive: { base: 0.5, light: [0.15, 0.7], vivid: 0.04, muted: 0, shine: 0.06, texture: 0, warm: 0.08, cool: 0, materials: { glossy: 0.05, food: 0.06, paper: 0.04, metal: 0.04 }, shapes: { compact: 0.02 }, tiers: { high: 0.03, low: 0 } },
  photo_scene: { base: 0.52, light: [0.2, 0.85], vivid: 0, muted: 0, shine: 0, texture: 0.04, warm: 0, cool: 0, materials: { food: 0.05, organic: 0.05, wood: 0.04 }, shapes: { irregular: 0.04 }, tiers: { high: 0, low: 0 } },
};
/** How much the business category moves a score (its table's value minus the middle, times this): a nudge only. */
export const CATEGORY_NUDGE = 0.4;

export type LookInput = {
  /** (A8.5) The product's materials (materialsOf). Missing: from its pixels alone. */
  materials?: readonly Material[];
  product: ProductLookFacts | null;
  category: string | null | undefined;
  tone: string | null | undefined;
  tier: PriceTier;
  /** A style the storyboard's AI suggested (a family's `style` word or its id); only one of `allowed` counts. */
  suggested?: string | null;
  /** Photographed / AI scenes are on offer (a scene library or service is set up). */
  photoScenes: boolean;
  /** The seed: product + post + attempt (a re-render keeps the attempt; "New video" counts it up). */
  seed: number;
  /** Looks to avoid: the workspace's recent videos' look ids ("family:variant"), most recent first, and this post's
   *  current video's (so "New video" rotates). */
  recent: readonly (string | null | undefined)[];
  /** (A7.5 fix 1) Families that can't work for this photo (a light product on a light set; clear glass shot on a light
   *  backdrop on a dark set): never picked while another family is in the running. */
  avoid?: readonly LookFamily[];
};

export type LookPick = {
  id: string;
  family: LookFamily;
  variant: number;
  /** Why (code's reasons, for the samples and the label's details). */
  why: string[];
  /** The families that were in the running, best first (for tests and the samples). */
  ranked: { family: LookFamily; score: number }[];
};

export const lookId = (family: LookFamily, variant: number) => `${family}:${variant}`;
export function parseLookId(id: string | null | undefined): { family: LookFamily; variant: number } | null {
  const [f, v] = String(id ?? "").split(":");
  if (!isLookFamily(f)) return null;
  const n = Number(v);
  return { family: f, variant: Number.isInteger(n) && n >= 0 && n < LOOKS[f].variants.length ? n : 0 };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The family a style word (the AI's suggestion) names, or null. */
export function familyOfStyle(word: string | null | undefined): LookFamily | null {
  const w = String(word ?? "").trim().toLowerCase();
  if (!w) return null;
  if (isLookFamily(w)) return w;
  return (Object.values(LOOKS).find((l) => l.style === w)?.family as LookFamily | undefined) ?? null;
}

/** Each family's score for a product and a business (~0–1.5), with the reasons. Any product: the product's own
 *  properties (lightness, colourfulness, shine, surface, warmth of its colour, shape, materials) and its price tier
 *  decide; the brand tone moves it; the category only nudges; the AI's style suggestion adds a little. With nothing
 *  known every look starts at its base, so an unknown product still gets a sensible, varied pick. */
export function scoreLooks(i: Omit<LookInput, "seed" | "recent">): { family: LookFamily; score: number; why: string[] }[] {
  const cat = LOOK_FIT.categories[(i.category ?? "").trim().toLowerCase()] ?? null;
  const tone = LOOK_FIT.tones[(i.tone ?? "").trim().toLowerCase()] ?? {};
  const p = i.product;
  const mats = i.materials ?? materialsOf(p);
  const shape = p ? shapeOf(p) : null;
  const hue = p ? productHue(p, "#808080") : null;
  const warmHue = hue && !hue.grey ? (hue.h < 70 || hue.h >= 330) : false;
  const coolHue = hue && !hue.grey ? hue.h >= 160 && hue.h < 290 : false;
  const out: { family: LookFamily; score: number; why: string[] }[] = [];
  for (const family of LOOK_FAMILIES) {
    if (family === "photo_scene" && !i.photoScenes) continue;
    const spec = LOOKS[family];
    const tr = LOOK_TRAITS[family];
    const why: string[] = [];
    let s = tr.base;
    const add = (d: number, reason: string) => {
      if (!d) return;
      s += d;
      why.push(`${reason} ${d > 0 ? "+" : ""}${(Math.round(d * 100) / 100).toFixed(2)}`);
    };
    if (cat) add(CATEGORY_NUDGE * ((cat[family] ?? 0.5) - 0.6), "category");
    add(tone[family] ?? 0, "tone");
    if (i.tier === "high") add(tr.tiers.high, "high price");
    if (i.tier === "low") add(tr.tiers.low, "low price");
    if (p) {
      const [lo, hi] = tr.light;
      if (p.lightness > hi) add(-Math.min(0.3, (p.lightness - hi) * 1.2), spec.tone === "dark" ? "bright product on a dark stage" : "product lighter than the stage flatters");
      else if (p.lightness < lo) add(-Math.min(0.25, (lo - p.lightness) * 1.2), "product darker than the stage flatters");
      if (p.saturation > 0.45) add(tr.vivid, "vivid product");
      if (p.saturation < 0.18) add(tr.muted, "muted product");
      if (p.shine > 0.06) add(tr.shine, "shiny product");
      if ((p.texture ?? 0) > 0.14) add(tr.texture, "textured surface");
      if (warmHue) add(tr.warm, "warm colours");
      if (coolHue) add(tr.cool, "cool colours");
      if (shape) add(tr.shapes[shape] ?? 0, `${shape} shape`);
      // a small cut-out (few pixels) reads best on a simple stage
      if ((p.size ?? 1) < 0.08) add(family === "clean_minimal" || family === "soft_pastel" ? 0.05 : 0, "small photo");
      // a photo from straight above needs a floorless look (a floor seen at eye level would contradict it)
      if (p.view === "top" && !spec.variants.some((v) => v.floor === "none")) add(-0.3, "photo from above, no floorless variant");
      if (p.view === "top" && family === "photo_scene") add(-0.2, "photo from above on a photo scene");
    }
    const m = mats.reduce((t, x) => t + (tr.materials[x] ?? 0), 0);
    add(Math.max(-0.2, Math.min(0.25, m)), `materials (${mats.join(", ") || "none"})`);
    if (familyOfStyle(i.suggested) === family) add(0.2, "the storyboard suggested it");
    out.push({ family, score: Math.round(s * 1000) / 1000, why });
  }
  return out.sort((a, b) => b.score - a.score || a.family.localeCompare(b.family));
}

/** The variants of a family that suit the photo's angle: a photo from straight above only on a floorless variant (when
 *  the family has one); from a little above, not on a glossy floor (its reflection would show the wrong side). */
export function variantsFor(family: LookFamily, view: PhotoView | null | undefined): number[] {
  const vs = LOOKS[family].variants.map((v, i) => ({ v, i }));
  if (view === "top") {
    const none = vs.filter((x) => x.v.floor === "none").map((x) => x.i);
    if (none.length) return none;
  }
  if (view === "high") {
    const ok = vs.filter((x) => x.v.floor !== "glossy").map((x) => x.i);
    if (ok.length) return ok;
  }
  return vs.map((x) => x.i);
}

/** How many of the best families stay in the running (the pick varies among them). */
export const LOOK_POOL = 4;
/** A family in the running scores at least this close to the best. */
export const LOOK_SPREAD = 0.3;

/** Picks the look: the best-fitting families (at most LOOK_POOL, within LOOK_SPREAD of the best), minus the family of
 *  the workspace's last video and any look used in its last few videos (while another fits), then one by the seed
 *  (better fits more often), and a variant by the seed among those that suit the photo's angle. Deterministic. */
export function pickLook(i: LookInput): LookPick {
  const all = scoreLooks(i);
  const allowed = all.filter((r) => !i.avoid?.includes(r.family));
  const ranked = allowed.length ? allowed : all;
  const best = ranked[0]?.score ?? 0;
  let pool = ranked.filter((r) => r.score >= best - LOOK_SPREAD).slice(0, LOOK_POOL);
  if (pool.length < 2) pool = ranked.slice(0, 2);
  const recent = i.recent.filter((x): x is string => !!x);
  const lastFamily = parseLookId(recent[0])?.family ?? null;
  const usedIds = new Set(recent.slice(0, 4));
  const usedFamilies = new Set(recent.slice(0, 2).map((x) => parseLookId(x)?.family).filter(Boolean));
  // never the last video's family; and rather not either of the last two videos' families, while another fits
  let fresh = pool.filter((r) => r.family !== lastFamily && !usedFamilies.has(r.family));
  if (!fresh.length) fresh = pool.filter((r) => r.family !== lastFamily);
  if (!fresh.length) fresh = ranked.filter((r) => r.family !== lastFamily).slice(0, 2);
  if (!fresh.length) fresh = pool;
  const weights = fresh.map((r) => Math.max(0.05, r.score) ** 2);
  const total = weights.reduce((a, b) => a + b, 0);
  let x = ((i.seed % 10007) / 10007) * total;
  let k = 0;
  while (k < fresh.length - 1 && x >= weights[k]) { x -= weights[k]; k++; }
  const chosen = fresh[k];
  const options = variantsFor(chosen.family, i.product?.view);
  const unused = options.filter((v) => !usedIds.has(lookId(chosen.family, v)));
  const vlist = unused.length ? unused : options;
  const variant = vlist[Math.floor(i.seed / 10007) % vlist.length];
  const why = [...chosen.why, `picked from ${fresh.map((r) => r.family).join(", ")}${lastFamily ? ` (not ${lastFamily}: the last video's)` : ""}`];
  return { id: lookId(chosen.family, variant), family: chosen.family, variant, why, ranked: ranked.map((r) => ({ family: r.family, score: r.score })) };
}

/** Every style word (the storyboard's schema lists them; the input line says which fit the business). */
export const LOOK_STYLES = ["luxurious", "soft", "fresh", "bold", "cosy", "minimal", "urban", "festive", "natural"] as const;

/** The styles the storyboard's AI may suggest for a business (the families that fit it best), best first. */
export function stylesFor(category: string | null | undefined, tone: string | null | undefined): string[] {
  return scoreLooks({ product: null, category, tone, tier: "unknown", photoScenes: false }).slice(0, 5).map((r) => LOOKS[r.family].style);
}

/* ---------- palette: from the product's own colours ---------- */

export type Rgb = [number, number, number];
export type Palette = {
  /** The wall: its top and its bottom colour. */
  wall: [string, string];
  /** The floor: near and far. */
  floor: [string, string];
  /** The accent (light, rims, rules, the price), a second accent, and the brightest highlight. */
  accent: string;
  accent2: string;
  light: string;
  /** The headline ink and the secondary text ink the look prefers (code still checks the contrast on the frame). */
  ink: string;
  inkSoft: string;
  /** The key light's colour (the stage's white balance). */
  key: string;
};

export function hexToRgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  const n = m ? parseInt(m[1], 16) : 0x777777;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (c: readonly number[]) => `#${c.slice(0, 3).map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("")}`;

export function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, s, l];
}
export function hsl(h: number, s: number, l: number): string {
  const hh = ((h % 360) + 360) % 360 / 360, S = clamp(s, 0, 1), L = clamp(l, 0, 1);
  if (S === 0) return rgbToHex([L * 255, L * 255, L * 255]);
  const q = L < 0.5 ? L * (1 + S) : L + S - L * S, p = 2 * L - q;
  const f = (t: number) => { let x = t; if (x < 0) x += 1; if (x > 1) x -= 1; return x < 1 / 6 ? p + (q - p) * 6 * x : x < 1 / 2 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p; };
  return rgbToHex([f(hh + 1 / 3) * 255, f(hh) * 255, f(hh - 1 / 3) * 255]);
}

/** The product's hue and how colourful it is (its most colourful main colour; a near-grey product has no hue). */
export function productHue(p: ProductLookFacts | null, brand: string): { h: number; s: number; grey: boolean } {
  const cands = (p?.colours ?? []).map((c) => ({ ...c, hsl: rgbToHsl(hexToRgb(c.hex)) })).filter((c) => c.share >= 0.08);
  const colourful = cands.filter((c) => c.hsl[1] > 0.18 && c.hsl[2] > 0.08 && c.hsl[2] < 0.92).sort((a, b) => b.hsl[1] * b.share - a.hsl[1] * a.share);
  if (colourful.length) return { h: colourful[0].hsl[0], s: colourful[0].hsl[1], grey: false };
  // a grey, black, white or clear product: the brand's colour gives the hue, quietly
  const b = rgbToHsl(hexToRgb(brand));
  return { h: b[0], s: Math.min(0.35, b[1]), grey: true };
}

/** The look's palette, made from the product's own main colour (its hue and colourfulness), so two products of the same
 *  shop get different colours; the brand's colour only steps in for a colourless product. */
export function lookPalette(family: LookFamily, variant: number, product: ProductLookFacts | null, brand: string): Palette {
  const { h, s, grey } = productHue(product, brand);
  const warmHue = h < 70 || h > 300;
  const gold = warmHue || grey ? "#d4b06a" : "#c8ccd6"; // warm products get gold, cool ones platinum
  const goldLight = warmHue || grey ? "#f3e3b8" : "#eef1f6";
  const comp = (h + 180) % 360;
  switch (family) {
    case "luxe_dark":
      return { wall: [hsl(h, 0.18, 0.09), hsl(h, 0.12, 0.03)], floor: [hsl(h, 0.1, 0.06), hsl(h, 0.08, 0.02)], accent: gold, accent2: hsl(h, 0.35, 0.35), light: goldLight, ink: goldLight, inkSoft: "#efe7d6", key: warmHue || grey ? "#ffe2b0" : "#e8eeff" };
    case "soft_pastel": {
      const a = grey ? 0.25 : Math.max(0.3, Math.min(0.5, s));
      return { wall: [hsl(h, a, 0.93), hsl(h, a, 0.86)], floor: [hsl(h, a * 0.9, 0.84), hsl(h, a * 0.8, 0.9)], accent: hsl(h, a + 0.15, 0.6), accent2: hsl((h + 40) % 360, a, 0.82), light: "#ffffff", ink: hsl(h, 0.35, 0.18), inkSoft: hsl(h, 0.25, 0.28), key: "#fff8f0" };
    }
    case "fresh_daylight":
      return { wall: [hsl(h, grey ? 0.06 : 0.14, 0.86), hsl(h, grey ? 0.06 : 0.12, 0.78)], floor: [hsl(h, 0.1, 0.78), hsl(h, 0.08, 0.86)], accent: hsl(comp, 0.45, 0.4), accent2: hsl(110, 0.3, 0.45), light: "#ffffff", ink: hsl(comp, 0.4, 0.16), inkSoft: hsl(comp, 0.25, 0.26), key: "#fffdf8" };
    case "bold_pop":
      return popPalette(product, brand, variant);
    case "warm_cosy":
      return { wall: [hsl(28, 0.4, 0.16), hsl(22, 0.35, 0.07)], floor: [hsl(26, 0.35, 0.2), hsl(24, 0.3, 0.1)], accent: hsl(warmHue ? h : 34, 0.75, 0.6), accent2: hsl(18, 0.7, 0.45), light: "#ffd9a0", ink: "#fff3e2", inkSoft: "#f2e2cc", key: "#ffd8a8" };
    case "clean_minimal": {
      const dark = LOOKS.clean_minimal.variants[variant]?.backdrop === "graphite";
      return dark
        ? { wall: [hsl(h, 0.06, 0.2), hsl(h, 0.05, 0.1)], floor: [hsl(h, 0.05, 0.14), hsl(h, 0.04, 0.07)], accent: hsl(h, grey ? 0.1 : 0.45, 0.62), accent2: "#9aa3ad", light: "#ffffff", ink: "#f4f6f8", inkSoft: "#d9dde2", key: "#eef3ff" }
        : { wall: [hsl(h, 0.05, 0.96), hsl(h, 0.06, 0.86)], floor: [hsl(h, 0.05, 0.9), hsl(h, 0.04, 0.95)], accent: hsl(h, grey ? 0.1 : 0.45, 0.42), accent2: "#8d96a0", light: "#ffffff", ink: hsl(h, 0.12, 0.12), inkSoft: hsl(h, 0.08, 0.25), key: "#f2f6ff" };
    }
    case "street_urban": {
      const neon = hsl(grey ? 190 : h, 0.95, 0.58);
      return { wall: [hsl(h, 0.05, 0.22), hsl(h, 0.05, 0.1)], floor: [hsl(h, 0.04, 0.16), hsl(h, 0.03, 0.08)], accent: neon, accent2: hsl(grey ? 320 : comp, 0.9, 0.58), light: "#ffffff", ink: "#ffffff", inkSoft: "#e8e8e8", key: "#e6efff" };
    }
    case "festive": {
      // a deep jewel tone of the product's hue (a grey product: deep red-wine), gold accents
      const jh = grey ? 345 : h;
      return { wall: [hsl(jh, 0.55, 0.2), hsl(jh, 0.6, 0.07)], floor: [hsl(jh, 0.45, 0.14), hsl(jh, 0.5, 0.05)], accent: "#e2bf6a", accent2: hsl((jh + 30) % 360, 0.7, 0.55), light: "#fff1c4", ink: "#fff1c4", inkSoft: "#f6ead0", key: "#ffe6bf" };
    }
    default:
      return { wall: ["#e9e6e1", "#cfc9c0"], floor: ["#bdb5aa", "#d8d2c8"], accent: hsl(h, Math.max(0.3, s), 0.45), accent2: hsl(comp, 0.4, 0.5), light: "#ffffff", ink: "#ffffff", inkSoft: "#ffffff", key: "#ffffff" };
  }
}

/* ---------- (A8.5 review) Colour pop: a background that harmonises with the product ---------- */

/** Colour pop's limits: the wall's saturation and lightness, the green band where a saturated wall reads as neon (and
 *  cheap), how far it must stand apart from the product (WCAG contrast of the product's mean colour and the wall), and a
 *  dark product's lighter, softer wall. */
export const POP = { maxSat: 0.6, light: [0.34, 0.84] as const, green: [70, 170] as const, greenSat: 0.32, separation: 2.4, darkProduct: 0.3, darkWallL: 0.7 } as const;
/** Hues a colourless product's pop wall may take (coral, apricot, sky, lilac, rose): harmonious with greys and blacks. */
const NEUTRAL_POP_HUES = [12, 32, 205, 262, 338];
const inGreen = (h: number) => { const x = ((h % 360) + 360) % 360; return x >= POP.green[0] && x <= POP.green[1]; };

/** The product's mean colour (its main colours weighted by share), or a grey of its lightness. */
export function productMean(p: ProductLookFacts | null): Rgb {
  const cs = p?.colours ?? [];
  const tot = cs.reduce((t, c) => t + c.share, 0);
  if (!tot) { const l = (p?.lightness ?? 0.5) * 255; return [l, l, l]; }
  const m = [0, 0, 0];
  for (const c of cs) { const rgb = hexToRgb(c.hex); for (let k = 0; k < 3; k++) m[k] += (rgb[k] * c.share) / tot; }
  return m as Rgb;
}

/** Colour pop's palette: the wall's hue is the product's complement (a split complement when that lands in the green
 *  band), a colourless product's from a harmonious set near the brand's hue; saturation capped; a dark product gets a
 *  lighter, softer wall; the wall's lightness moves until it stands apart from the product (POP.separation). */
export function popPalette(product: ProductLookFacts | null, brand: string, variant: number): Palette {
  const { h, s, grey } = productHue(product, brand);
  const mean = productMean(product);
  const dark = (product?.lightness ?? 0.5) < POP.darkProduct;
  let bgH: number;
  if (grey) {
    const bh = rgbToHsl(hexToRgb(brand))[0];
    bgH = NEUTRAL_POP_HUES.reduce((best, x) => (hueDist(x, bh + 25) < hueDist(best, bh + 25) ? x : best), NEUTRAL_POP_HUES[0]);
  } else {
    const comp = (h + 180) % 360;
    bgH = !inGreen(comp) ? comp : [comp - 35, comp + 35].map((x) => (x + 360) % 360).sort((a, b) => Number(inGreen(a)) - Number(inGreen(b)) || hueDist(a, comp) - hueDist(b, comp))[0];
  }
  let bgS = Math.min(POP.maxSat, dark || grey ? 0.42 : Math.max(0.45, s * 0.8));
  if (inGreen(bgH)) bgS = Math.min(bgS, POP.greenSat);
  let bgL = dark ? POP.darkWallL + (variant === 1 ? 0.04 : 0) : variant === 1 ? 0.62 : 0.58;
  // stand apart from the product: lighter (or, for a very light product, darker) until the separation holds
  const sep = (l: number) => contrastRatio(mean, hexToRgb(hsl(bgH, bgS, l)));
  const lighter = luminance(mean) < 0.3;
  for (let k = 0; k < 30 && sep(bgL) < POP.separation; k++) bgL = clamp(bgL + (lighter ? 0.02 : -0.02), POP.light[0], POP.light[1]);
  const acc = grey ? (bgH + 180) % 360 : h;
  const accS = inGreen(acc) ? 0.45 : 0.68;
  const a2 = inGreen((bgH + 40) % 360) ? (bgH + 320) % 360 : (bgH + 40) % 360;
  return {
    wall: [hsl(bgH, bgS, Math.min(POP.light[1], bgL + 0.04)), hsl(bgH, bgS * 0.95, Math.max(POP.light[0], bgL - 0.05))],
    floor: [hsl(bgH, bgS * 0.9, Math.max(POP.light[0], bgL - 0.09)), hsl(bgH, bgS * 0.85, Math.max(POP.light[0], bgL - 0.03))],
    accent: hsl(acc, accS, 0.5),
    accent2: hsl(a2, Math.min(0.55, bgS + 0.1), Math.min(0.8, bgL + 0.12)),
    light: "#ffffff", ink: bgL > 0.6 ? hsl(bgH, 0.35, 0.14) : "#ffffff", inkSoft: bgL > 0.6 ? hsl(bgH, 0.25, 0.22) : "#ffffff", key: "#ffffff",
  };
}
const hueDist = (a: number, b: number) => { const d = Math.abs((((a - b) % 360) + 360) % 360); return Math.min(d, 360 - d); };

/** What breaks Colour pop's harmony for a product (empty: fine). Tests run many products through this. */
export function popHarmony(p: Palette, product: ProductLookFacts | null): string[] {
  const out: string[] = [];
  const [h, s, l] = rgbToHsl(hexToRgb(p.wall[0]));
  const [, , l2] = rgbToHsl(hexToRgb(p.wall[1]));
  if (s > POP.maxSat + 0.02) out.push(`wall saturation ${s.toFixed(2)} > ${POP.maxSat}`);
  if (inGreen(h) && s > POP.greenSat + 0.02) out.push(`neon green wall (hue ${Math.round(h)}, saturation ${s.toFixed(2)})`);
  if (l < POP.light[0] - 0.02 || l > POP.light[1] + 0.02) out.push(`wall lightness ${l.toFixed(2)} outside ${POP.light.join("–")}`);
  const mid = hexToRgb(hsl(h, s, (l + l2) / 2));
  const sep = contrastRatio(productMean(product), mid);
  if (sep < POP.separation - 0.15) out.push(`product and wall too close (${sep.toFixed(2)} < ${POP.separation})`);
  if ((product?.lightness ?? 0.5) < POP.darkProduct && l < POP.darkWallL - 0.02) out.push(`dark product on a dark wall (${l.toFixed(2)})`);
  return out;
}

/* ---------- contrast (WCAG) ---------- */

const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
export const luminance = (c: Rgb) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
/** The WCAG contrast ratio of two colours (1–21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/** The least contrast text must have against what is behind it (WCAG AA for normal text). */
export const MIN_CONTRAST = 4.5;

/** What is behind a text box on the frame, measured on the picture: its mean, its brightest tenth and its darkest
 *  tenth (light words must read on the brightest parts, dark words on the darkest). */
export type BackStats = { mean: Rgb; light: Rgb; dark: Rgb };

/** The ink (and, when the background can't give enough contrast, a scrim: a soft band of black or white behind the
 *  words, with the least opacity that does) that reads at MIN_CONTRAST on that background. The look's own ink first,
 *  then white or near-black. `contrast` is the worst case after the scrim. */
export function readableInk(back: BackStats, preferred: string, min = MIN_CONTRAST, keep = false): { ink: string; scrim: { colour: string; alpha: number } | null; contrast: number } {
  const worst = (ink: Rgb) => (luminance(ink) > luminance(back.mean) ? back.light : back.dark);
  // `keep`: the ink can't change (a metal fill): only a scrim may help
  const tries = keep ? [preferred] : [preferred, "#ffffff", "#141414"];
  for (const hex of tries) {
    const c = contrastRatio(hexToRgb(hex), worst(hexToRgb(hex)));
    if (c >= min) return { ink: hex, scrim: null, contrast: Math.round(c * 100) / 100 };
  }
  // a scrim under the preferred ink (dark scrim under light ink, light scrim under dark ink); then the plain inks
  for (const hex of tries) {
    const ink = hexToRgb(hex);
    const lightInk = luminance(ink) > 0.4;
    const scrim: Rgb = lightInk ? [0, 0, 0] : [255, 255, 255];
    for (let a = 0.1; a <= 0.86; a += 0.05) {
      const mix = (c: Rgb): Rgb => [c[0] * (1 - a) + scrim[0] * a, c[1] * (1 - a) + scrim[1] * a, c[2] * (1 - a) + scrim[2] * a];
      const c = Math.min(contrastRatio(ink, mix(back.light)), contrastRatio(ink, mix(back.dark)), contrastRatio(ink, mix(back.mean)));
      if (c >= min) return { ink: hex, scrim: { colour: lightInk ? "#000000" : "#ffffff", alpha: Math.round(a * 100) / 100 }, contrast: Math.round(c * 100) / 100 };
    }
  }
  return { ink: "#ffffff", scrim: { colour: "#000000", alpha: 0.86 }, contrast: Math.round(contrastRatio([255, 255, 255], [back.light[0] * 0.14, back.light[1] * 0.14, back.light[2] * 0.14]) * 100) / 100 };
}

/* ---------- the product's exposure / white-balance match (uniform, small, capped) ---------- */

/** The one adjustment allowed on the product's pixels in a video: the same small gain on every product pixel of the
 *  video (per colour channel), so a product photographed in other light sits in the look's light. Never local, never
 *  a shape change. Exposure between `min` and `max`; each channel at most `wb` from the mean gain (white balance). */
export const EXPOSURE_MATCH = { min: 0.88, max: 1.06, wb: 0.03 } as const;
export type Gain = [number, number, number];

/** True when a gain is one the check allows (EXPOSURE_MATCH). */
export function gainAllowed(g: readonly number[] | null | undefined): boolean {
  if (!g) return true;
  if (g.length !== 3 || g.some((x) => !Number.isFinite(x))) return false;
  const m = (g[0] + g[1] + g[2]) / 3;
  if (m < EXPOSURE_MATCH.min - 1e-6 || m > EXPOSURE_MATCH.max + 1e-6) return false;
  return g.every((x) => Math.abs(x / m - 1) <= EXPOSURE_MATCH.wb + 1e-6);
}

/** The gain for a product in a look: exposure moves a quarter of the way from the product's lightness to the stage's
 *  light where it stands (capped), white balance a fifth of the way toward the key light's colour (capped). */
export function exposureGain(product: Pick<ProductLookFacts, "lightness"> & { mean?: Rgb }, stage: { lightness: number; key: string }): Gain {
  const e = clamp(1 + 0.25 * (stage.lightness - product.lightness), EXPOSURE_MATCH.min, EXPOSURE_MATCH.max);
  const k = hexToRgb(stage.key);
  const km = (k[0] + k[1] + k[2]) / 3 || 1;
  const wb = k.map((c) => clamp(1 + 0.2 * (c / km - 1), 1 - EXPOSURE_MATCH.wb, 1 + EXPOSURE_MATCH.wb));
  const wm = (wb[0] + wb[1] + wb[2]) / 3;
  const g = wb.map((w) => Math.round(e * (w / wm) * 1000) / 1000) as Gain;
  return gainAllowed(g) ? g : [e, e, e].map((x) => Math.round(x * 1000) / 1000) as Gain;
}

/** One pixel value under a gain (the composer and the check use this same rounding). */
export const gained = (v: number, g: number) => Math.min(255, Math.round(v * g));

/* ---------- the label ---------- */

/** What the video's label says about its look (written by code). */
export function lookLabel(family: LookFamily): string {
  return family === "photo_scene" ? "" : `Background drawn by ${BRAND.name}: “${LOOKS[family].name}”, coloured from your product.`;
}

/** A label's fill and its ink (the price pill or block): the accent, darkened or lightened in steps until white or
 *  near-black words on it reach MIN_CONTRAST. */
export function labelColours(accent: string): { fill: string; ink: string; contrast: number } {
  const [h, sat, l0] = rgbToHsl(hexToRgb(accent));
  let l = l0;
  for (let k = 0; k < 40; k++) {
    const fill = hsl(h, sat, l);
    const c = hexToRgb(fill);
    const w = contrastRatio([255, 255, 255], c), b = contrastRatio([20, 20, 20], c);
    if (Math.max(w, b) >= MIN_CONTRAST) return { fill, ink: w >= b ? "#ffffff" : "#141414", contrast: Math.round(Math.max(w, b) * 100) / 100 };
    l = l > 0.5 ? Math.min(1, l + 0.02) : Math.max(0, l - 0.02);
  }
  return { fill: "#141414", ink: "#ffffff", contrast: 17.4 };
}
