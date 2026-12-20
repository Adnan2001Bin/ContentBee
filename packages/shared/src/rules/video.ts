/* The video engine's pure rules (A8, specs/ai/architecture.md §22), shared by the API, the worker's renderers, the web
   studio and the mock: templates and their scene plan, the timeline (scenes, transitions, the frame each product check
   reads), the camera windows (Ken Burns zoom and pan) that both renderers follow, the screen zones (text never over the
   product), the music envelope (fade and ducking), platform checks from the registry, the gate's lines, subtitles and
   the honest labels. No platform, country, currency or language is named here: they come from the registries. */
import { registry } from "../platforms/registry";
import { languages } from "../markets/languages";
import type { LanguageCode } from "../markets/types";
import type { PlatformId } from "../platforms/types";
import type { VideoScene } from "../types";
import { fallbackReason, type AiFallback } from "./captions";
import type { CapScope } from "./ai";
import type { ImageCheck } from "./images";

export const VIDEO_FPS = 30;
/** A transition between two scenes (seconds); the next scene appears over the last one. (A8 fix) Quick: the faster
 *  templates cut on the beat. */
export const TRANSITION_SEC = 0.3;
/** The default length; the storyboard keeps every video between these (and inside every platform's own limits). */
export const VIDEO_LENGTH = { min: 8, target: 15, max: 15 } as const;
/** A scene's length (seconds). (A8 fix) Faster cuts: 2–3 s scenes in Showcase and Lookbook. */
export const SCENE_SEC = { min: 1.5, max: 3.5 } as const;
/** The plate (the composed still under the camera) is this much larger than the frame, so the camera can move. */
export const PLATE_SCALE = 1.25;
/** How much a zoom grows the product at most over its resting size (the product's box leaves this much room in its
 *  zone). (A8 fix) Real zooms: 15–25 % between the widest and the closest frame of a move. */
export const MAX_GROW = 1.15;
/** The widest a move starts (a push-in starts this much smaller than rest, then grows to MAX_GROW). */
export const MIN_GROW = 0.92;
/** Telegram's Bot API takes uploads up to 50 MB; a bigger video goes as its cover and a link. */
export const TELEGRAM_VIDEO_MAX_BYTES = 50 * 1024 * 1024;

export const MUSIC_MOODS = ["calm", "upbeat", "elegant", "playful"] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];
export const MOTIONS = ["push_in", "zoom_in", "zoom_out", "pan_left", "pan_right", "still"] as const;
export type VideoMotion = (typeof MOTIONS)[number];
export const TRANSITIONS = ["fade", "slide", "zoom", "cut"] as const;
export type VideoTransition = (typeof TRANSITIONS)[number];
/** What the studio shows for a transition (the scene list's right-hand label). */
export const TRANSITION_LABEL: Record<VideoTransition, string> = { fade: "Fade", slide: "Slide", zoom: "Zoom in", cut: "Cut" };

/** (A8.5 review) A transition that never shows two half products: a slide between two scenes that both show a product
 *  leaves the outgoing product half on screen while the incoming one slides in, so it becomes a fade (a dissolve on a
 *  matched camera, `matchedMove`). A slide stays only where at least one side has no product (a card). */
export function productTransition(t: VideoTransition, outProduct: boolean, inProduct: boolean): VideoTransition {
  return t === "slide" && outProduct && inProduct ? "fade" : t;
}

export function transitionOf(label: string | undefined): VideoTransition {
  const t = (label ?? "").trim().toLowerCase();
  if ((TRANSITIONS as readonly string[]).includes(t)) return t as VideoTransition;
  const hit = (Object.entries(TRANSITION_LABEL) as [VideoTransition, string][]).find(([, l]) => l.toLowerCase() === t);
  return hit ? hit[0] : "fade";
}

export const isMotion = (m: unknown): m is VideoMotion => typeof m === "string" && (MOTIONS as readonly string[]).includes(m);
export const isMood = (m: unknown): m is MusicMood => typeof m === "string" && (MUSIC_MOODS as readonly string[]).includes(m);

/** (A8 re-test 2) The mood registry: which music moods fit a business (its category, an onboarding starter id) and its
 *  brand voice (the brand kit's tone), best first. A video's mood is one that fits both (the AI picks among them; the
 *  simple storyboard turns by the product), so a perfume shop with a friendly voice doesn't always get "elegant". */
export const MOOD_FIT: { categories: Record<string, readonly MusicMood[]>; tones: Record<string, readonly MusicMood[]> } = {
  categories: {
    fashion: ["upbeat", "elegant", "playful"],
    food: ["playful", "upbeat", "calm"],
    beauty: ["elegant", "calm", "upbeat"],
    fitness: ["upbeat", "playful"],
    electronics: ["upbeat", "calm"],
    other: ["calm", "upbeat", "elegant", "playful"],
  },
  tones: {
    friendly: ["upbeat", "playful", "calm"],
    elegant: ["elegant", "calm"],
    playful: ["playful", "upbeat"],
    professional: ["calm", "elegant", "upbeat"],
  },
};

/** The moods that fit a business category and a brand tone (both from the registry; unknown ones fit every mood). */
export function moodsFor(category: string | null | undefined, tone: string | null | undefined): MusicMood[] {
  const c = MOOD_FIT.categories[(category ?? "").trim().toLowerCase()] ?? MUSIC_MOODS;
  const t = MOOD_FIT.tones[(tone ?? "").trim().toLowerCase()] ?? MUSIC_MOODS;
  const both = c.filter((m) => t.includes(m));
  return [...(both.length ? both : c)];
}

/* ---------- headlines (A8 re-test 2: one short line) ---------- */

/** A headline's cap height as a share of the frame height: it is drawn at up to `max` and shrinks (on one line) down
 *  to `min`; a line that still doesn't fit is shortened by code. */
export const HEADLINE_CAP = { max: 0.039, min: 0.03 } as const;
/** (A8.5 review) The cap height a headline should reach (3.5–4 % reads on a phone): below it, a look's letter spacing
 *  narrows before the line shrinks toward `min` (never below `min`). (A8.5 fix 1) Still one line: two lines would
 *  crowd the product, which stands at half the frame's height or more. */
export const HEADLINE_TARGET = 0.035;
/** How many letters a headline may have on one line when the language doesn't say (its script's widths). */
export const HEADLINE_MAX_DEFAULT = 22;
const TRAIL = /[\s,;:·•\-–—&+/]+$/u;

/** A language's headline rule from the registry: its letters per line and its little words (never a headline's last). */
export function headlineRule(lang: string): { max: number; weak: readonly string[] } {
  const f = languages.has(lang as LanguageCode) ? languages.facts(lang as LanguageCode) : null;
  return { max: f?.headlineMax ?? HEADLINE_MAX_DEFAULT, weak: f?.common ?? [] };
}

/** (A8 re-test 2) The ways a headline may be shortened without breaking its sense: the whole line, then its leading
 *  clauses (cut only at punctuation: a comma, semicolon, colon, dash, middle dot or the danda), each of two words or
 *  more, with a trailing little word removed. Never a cut inside a phrase ("Lasts from day", "Water resistant to 50"). */
export function headlineCuts(text: string, weak: readonly string[] = []): string[] {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return [];
  const little = new Set(weak.map((w) => w.toLowerCase()));
  const parts = t.split(CLAUSE).map((x) => x.trim()).filter(Boolean);
  const out = [t];
  for (let i = parts.length - 1; i >= 1; i--) {
    const words = parts.slice(0, i).join(", ").split(" ");
    while (words.length > 1 && little.has(words[words.length - 1].toLowerCase().replace(TRAIL, ""))) words.pop();
    const line = words.join(" ").replace(TRAIL, "");
    if (words.length >= 2 && !out.includes(line)) out.push(line);
  }
  return out;
}
const CLAUSE = /\s*[,;:·•|।]\s*|\s+[-–—]\s+/u;

/** A headline of at most `max` letters: the whole line, else its leading clauses (`headlineCuts`); when no clause
 *  fits, `fallback` (the product's name) shortened the same way, and only when even that can't fit, its first whole
 *  words. A line is never cut inside a phrase. */
export function shortHeadline(text: string, max: number, fallback = "", weak: readonly string[] = []): string {
  const t = text.replace(/\s+/g, " ").trim();
  if ([...t].length <= max) return t;
  const fits = (s: string) => [...s].length <= max;
  const own = headlineCuts(t, weak).find(fits);
  if (own) return own;
  const f = fallback.replace(/\s+/g, " ").trim();
  const name = f && f !== t ? headlineCuts(f, weak).find(fits) : undefined;
  if (name) return name;
  const words = (f && f !== t ? f : t).split(" ");
  while (words.length > 1 && [...words.join(" ")].length > max) words.pop();
  const out = words.join(" ").replace(TRAIL, "");
  return fits(out) ? out : [...out].slice(0, max).join("").trim();
}

/* ---------- templates ---------- */

export type TemplateKey = "Showcase" | "Lookbook" | "Slideshow" | "Tips";
/** A template: its camera moves (one per scene in turn), transition, pacing (seconds per scene), whether a still scene
 *  may be used, how many backgrounds it rotates and how the words sit. */
export type VideoTemplate = {
  key: TemplateKey;
  description: string;
  mood: MusicMood;
  motions: VideoMotion[];
  transition: VideoTransition;
  /** Seconds per scene the template aims for (the storyboard's lengths are kept near it). */
  pace: number;
  stills: boolean;
  /** Backgrounds in one video: 1 (one scene, cropped differently) or more (each look on its own scene). */
  backgrounds: number;
  /** "centre": headline centred over the product; "side": a tag-like headline on the left with the look's number. */
  words: "centre" | "side";
};

/** The templates (the studio's list; the same keys the demo shows). (A8 fix) Showcase and Lookbook are clearly
 *  different: Showcase is one product on one scene with a push-in hook, zooms through and close moves (2.5 s scenes);
 *  Lookbook is quicker (2 s), slides from look to look, each look on its own background, pans that alternate. Neither
 *  has a still scene. */
export const VIDEO_TEMPLATES: VideoTemplate[] = [
  { key: "Showcase", description: "One product, close-ups", mood: "elegant", motions: ["push_in", "pan_right", "zoom_in", "pan_left", "zoom_in", "zoom_out"], transition: "zoom", pace: 2.5, stills: false, backgrounds: 1, words: "centre" },
  { key: "Lookbook", description: "Looks one after another", mood: "upbeat", motions: ["push_in", "pan_left", "pan_right", "pan_left", "pan_right", "zoom_out"], transition: "slide", pace: 2.1, stills: false, backgrounds: 3, words: "side" },
  { key: "Slideshow", description: "Photos with captions", mood: "calm", motions: ["zoom_in", "still", "zoom_out", "still"], transition: "fade", pace: 3, stills: true, backgrounds: 1, words: "centre" },
  { key: "Tips", description: "Numbered tips", mood: "playful", motions: ["push_in", "still", "zoom_in", "still"], transition: "slide", pace: 3, stills: true, backgrounds: 1, words: "centre" },
];
export const templateOf = (key: string): VideoTemplate => VIDEO_TEMPLATES.find((t) => t.key === key) ?? VIDEO_TEMPLATES[0];
export const isTemplate = (key: string) => VIDEO_TEMPLATES.some((t) => t.key === key);

/** A motion a template allows: a still in Showcase or Lookbook becomes the template's own move for that scene. */
export function motionFor(template: string, i: number, motion: unknown): VideoMotion {
  const t = templateOf(template);
  const own = t.motions[i % t.motions.length];
  if (i === 0) return own;
  if (!isMotion(motion)) return own;
  if (motion === "still" && !t.stills) return own;
  if (motion === "push_in") return own;
  return motion;
}

/** One slot of a template's plan: which product, what the scene is for, whether the price shows. Code builds the slots;
 *  the storyboard (the AI, or the simple version) only writes the words, the timing, the moves and the mood. (A post
 *  with no product gets a words-only video from its own text: rules/studio.ts `planWordScenes`.) */
export type SceneSlot = { kind: "open" | "product" | "detail" | "tip" | "close"; productId: string; price: boolean; tip?: number; look?: number };

/** How many scenes a template gets for a length (its pace; at least 4, at most 7). */
export const sceneCount = (template: string, lengthSec: number) => Math.max(4, Math.min(7, Math.round(lengthSec / templateOf(template).pace)));

export function sceneSlots(template: string, items: { productId: string }[], lengthSec: number = VIDEO_LENGTH.target): SceneSlot[] {
  if (!items.length) return [];
  const first = items[0].productId;
  const n = sceneCount(template, lengthSec);
  switch (templateOf(template).key) {
    case "Showcase": {
      // hook, then the product and its details in turn, then the close with the price
      const middle = Array.from({ length: n - 2 }, (_, i): SceneSlot => ({ kind: i % 2 ? "detail" : "product", productId: first, price: false }));
      return [{ kind: "open", productId: first, price: false }, ...middle, { kind: "close", productId: first, price: true }];
    }
    case "Tips": {
      const looks = items.slice(0, 3);
      return [{ kind: "open", productId: first, price: false }, ...looks.map((it, i) => ({ kind: "tip" as const, productId: it.productId, price: false, tip: i + 1 })), { kind: "close", productId: first, price: true }];
    }
    case "Lookbook": {
      // every look on its own background. (A8 re-test) One product is not "looks 1–5" of the same item: its scenes are
      // its selling points and close-ups in turn, with no look numbers
      if (new Set(items.map((x) => x.productId)).size === 1) {
        const middle = Array.from({ length: n - 2 }, (_, i): SceneSlot => ({ kind: i % 2 ? "detail" : "product", productId: first, price: false }));
        return [{ kind: "open", productId: first, price: false }, ...middle, { kind: "close", productId: first, price: true }];
      }
      const looks = Array.from({ length: n - 2 }, (_, i): SceneSlot => ({ kind: "product", productId: items[i % Math.min(items.length, 3)].productId, price: false, look: i + 1 }));
      return [{ kind: "open", productId: first, price: false }, ...looks, { kind: "close", productId: first, price: true }];
    }
    default: {
      const looks = items.slice(0, 3);
      return [{ kind: "open", productId: first, price: false }, ...looks.map((it) => ({ kind: "product" as const, productId: it.productId, price: false })), { kind: "close", productId: first, price: true }];
    }
  }
}

/** Splits `length` seconds over scenes by weight (each between SCENE_SEC.min and .max), in half seconds, summing to
 *  the length exactly when it can. */
export function sceneTimes(weights: number[], length: number): { from: number; to: number }[] {
  const n = weights.length;
  if (!n) return [];
  const total = clamp(length, Math.max(VIDEO_LENGTH.min, n * SCENE_SEC.min), Math.min(VIDEO_LENGTH.max, n * SCENE_SEC.max));
  const w = weights.map((x) => (Number.isFinite(x) && x > 0 ? x : 1));
  const sum = w.reduce((a, b) => a + b, 0);
  const raw = w.map((x) => clamp((x / sum) * total, SCENE_SEC.min, SCENE_SEC.max));
  const halves = raw.map((x) => Math.round(x * 2) / 2);
  // fix the rounding on the longest scenes first, inside the limits
  let diff = Math.round((total - halves.reduce((a, b) => a + b, 0)) * 2) / 2;
  const order = halves.map((_, i) => i).sort((a, b) => raw[b] - raw[a]);
  for (let k = 0; diff !== 0 && k < n * 20; k++) {
    const i = order[k % n];
    const step = diff > 0 ? 0.5 : -0.5;
    const next = halves[i] + step;
    if (next >= SCENE_SEC.min && next <= SCENE_SEC.max) {
      halves[i] = next;
      diff = Math.round((diff - step) * 2) / 2;
    }
  }
  let at = 0;
  return halves.map((d) => {
    const r = { from: at, to: Math.round((at + d) * 2) / 2 };
    at = r.to;
    return r;
  });
}

/** The simple storyboard (the AI off, its budget used up or failing, and the demo): an opening line, one scene per
 *  product look (close-ups carry no words), and a closing line with the price, with the template's moves. */
export function planScenes(template: string, items: { productId: string; name: string; price: string | null }[], title: string, lengthSec: number = VIDEO_LENGTH.target): VideoScene[] {
  const slots = sceneSlots(template, items, lengthSec);
  if (!slots.length) return [];
  const t = templateOf(template);
  const name = (id: string) => items.find((x) => x.productId === id)?.name ?? "";
  const price = items[0].price;
  let named = 0;
  const lines = slots.map((s) => {
    if (s.kind === "open") return title;
    if (s.kind === "tip") return `Tip ${s.tip}: ${name(s.productId)}`;
    if (s.kind === "close") return price ? `${name(s.productId)} · ${price}` : name(s.productId);
    if (s.kind === "detail") return "";
    // a look shows its product's name once; the next looks of the same product carry no words
    return named++ < Math.min(items.length, 3) ? name(s.productId) : "";
  });
  const times = sceneTimes(slots.map((s) => (s.kind === "open" ? 0.85 : s.kind === "close" ? 1.25 : 1)), lengthSec);
  return slots.map((s, i) => ({
    n: i + 1,
    ...times[i],
    productId: s.productId,
    text: lines[i],
    transition: TRANSITION_LABEL[i === 0 ? "fade" : t.transition],
    motion: t.stills ? t.motions[i % t.motions.length] : i === slots.length - 1 ? "zoom_out" : t.motions[i % (t.motions.length - 1)],
    ...(s.price && price ? { price: true } : {}),
  }));
}

/* ---------- timeline ---------- */

/** One scene on the timeline (seconds): it starts at `start`, is alone on screen from `start + enter` to `end`, and
 *  stays under the next scene's transition until `end + out`. `check` is the moment the product check reads (the middle
 *  of the time it is alone, late: CHECK_AT). Its camera runs over the whole clip (`start` → `end + out`). */
export type Clip = { index: number; start: number; end: number; enter: number; out: number; transition: VideoTransition; motion: VideoMotion; check: number };

/** Where in the time a scene is alone the check reads its frame: late, where the camera slows down. */
export const CHECK_AT = 0.8;

export function timeline(scenes: Pick<VideoScene, "from" | "to" | "transition" | "motion">[], transitionSec: number = TRANSITION_SEC): { clips: Clip[]; total: number } {
  // (A8.5) a look sets its transitions' length (calm looks dissolve slower), inside its style's range
  const enters = scenes.map((s, i) => {
    const t = transitionOf(s.transition);
    return i === 0 || t === "cut" ? 0 : Math.min(transitionSec, (s.to - s.from) / 3);
  });
  const clips = scenes.map((s, i): Clip => {
    const enter = enters[i];
    const out = enters[i + 1] ?? 0;
    return { index: i, start: s.from, end: s.to, enter, out, transition: i === 0 ? "cut" : transitionOf(s.transition), motion: isMotion(s.motion) ? s.motion : "still", check: s.from + enter + (s.to - s.from - enter) * CHECK_AT };
  });
  return { clips, total: scenes.length ? scenes[scenes.length - 1].to : 0 };
}

/** Frames, rounded the same way by both renderers. */
export const frameOf = (seconds: number, fps = VIDEO_FPS) => Math.round(seconds * fps);

/* ---------- screen zones and the camera ---------- */

export type Frac = { x: number; y: number; w: number; h: number };
/** (A8 re-test 2) `rightFrom`: where (a share of the height from the top) the right-hand buttons begin; above it the
 *  right edge is free (missing: the buttons run the whole height). */
export type SafeArea = { top: number; bottom: number; right: number; rightFrom?: number };
export type VideoZones = Record<"logo" | "headline" | "price" | "product" | "subtitle", Frac>;

/** Used when no platform of the post says where its buttons are. */
export const DEFAULT_SAFE: SafeArea = { top: 0.09, bottom: 0.15, right: 0.12, rightFrom: 0.45 };

/** The parts of a tall video the post's platforms cover with their own buttons and captions (the largest of each side,
 *  from the registry). */
export function safeArea(platforms: readonly PlatformId[]): SafeArea {
  let out: SafeArea | null = null;
  for (const p of platforms) {
    let s: SafeArea | undefined;
    try {
      s = registry.manifest(p).media.video?.safe;
    } catch {
      s = undefined;
    }
    if (!s) continue;
    const from = (x: SafeArea) => x.rightFrom ?? 0;
    out = out ? { top: Math.max(out.top, s.top), bottom: Math.max(out.bottom, s.bottom), right: Math.max(out.right, s.right), ...(Math.min(from(out), from(s)) > 0 ? { rightFrom: Math.min(from(out), from(s)) } : {}) } : { ...s };
  }
  return out ?? DEFAULT_SAFE;
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** Where things go on a tall frame (shares of the frame), inside the platforms' safe area (A8 fix): the headline and
 *  the logo under the top bar, the product big and centred in the middle (55–65 % of the height across its moves),
 *  one row under it for the price (or the subtitle), all clear of the right-hand buttons and the bottom caption. The
 *  product's zone never meets a text zone. */
export function videoZones(safe: SafeArea = DEFAULT_SAFE): VideoZones {
  const left = 0.05;
  const right = 1 - safe.right;
  const top = safe.top;
  const bottom = 1 - safe.bottom;
  const head = 0.095, row = 0.07, gap = 0.006, logo = 0.085;
  // (A8 re-test 2) the headline is one line across the whole top when the platforms' right-hand buttons begin below it
  // (`rightFrom` in the registry), else up to them; the logo moves to the price row's left, and the price and the
  // subtitle stay centred clear of it
  const inset = logo + 0.015;
  const headRight = safe.rightFrom != null && top + head <= safe.rightFrom ? 1 - left : right;
  return {
    logo: { x: left, y: r4(bottom - row + (row - 0.05) / 2), w: logo, h: 0.05 },
    headline: { x: left, y: r4(top), w: r4(headRight - left), h: head },
    product: { x: left, y: r4(top + head + gap), w: r4(right - left), h: r4(bottom - row - gap - (top + head + gap)) },
    price: { x: r4(left + inset), y: r4(bottom - row), w: r4(right - left - 2 * inset), h: row },
    subtitle: { x: r4(left + inset), y: r4(bottom - row), w: r4(right - left - 2 * inset), h: row },
  };
}

/** The zones for the platforms we have now (the default safe area). */
export const VIDEO_ZONES: VideoZones = videoZones(DEFAULT_SAFE);

/** The camera's window on the plate (shares of the plate): its top-left corner and its size (the same share of the
 *  plate's width and height, since the plate has the frame's shape). */
export type CamWindow = { x: number; y: number; s: number };
/** How a move eases: in and out (most), or fast then settling (the hook's push-in). */
export type MoveCurve = "inout" | "out";

/** The product's box on the frame when the camera rests (its zone, with room to grow by MAX_GROW). */
export function restingProduct(zones: VideoZones = VIDEO_ZONES): Frac {
  const z = zones.product;
  const w = z.w / MAX_GROW, h = z.h / MAX_GROW;
  return { x: z.x + (z.w - w) / 2, y: z.y + (z.h - h) / 2, w, h };
}

const S0 = 1 / PLATE_SCALE;
/** The resting window: the plate's middle. */
export const REST: CamWindow = { x: (1 - S0) / 2, y: (1 - S0) / 2, s: S0 };

/** Frame share → plate share under a window. */
export const toPlate = (w: CamWindow, f: Frac): Frac => ({ x: w.x + f.x * w.s, y: w.y + f.y * w.s, w: f.w * w.s, h: f.h * w.s });
/** Plate share → frame share under a window. */
export const toFrame = (w: CamWindow, p: Frac): Frac => ({ x: (p.x - w.x) / w.s, y: (p.y - w.y) / w.s, w: p.w / w.s, h: p.h / w.s });

/** The product's box on the plate (where the composer puts it). */
export const plateProduct = (zones: VideoZones = VIDEO_ZONES): Frac => toPlate(REST, restingProduct(zones));

/** The camera's first and last window for a move. A zoom keeps the product's centre still on the frame (15–25 %
 *  between its ends); a pan slides it sideways inside its zone, a little closer than rest. Every window stays inside
 *  the plate and keeps the product inside its zone (tested). */
export function cameraMove(motion: VideoMotion, product: Frac = plateProduct(), zones: VideoZones = VIDEO_ZONES, strength = 1): [CamWindow, CamWindow] {
  const cx = product.x + product.w / 2, cy = product.y + product.h / 2;
  const fx = (cx - REST.x) / REST.s, fy = (cy - REST.y) / REST.s;
  // (A8.5) a look's camera: elegant looks move less (strength < 1), lively ones the template's full move
  const k = clamp(strength, 0.4, 1);
  // a window that shows the product `grow` times its resting size, its centre at the same frame point as at rest
  const at = (g: number): CamWindow => {
    const grow = 1 + (g - 1) * k;
    const s = S0 / grow;
    return { x: cx - fx * s, y: cy - fy * s, s };
  };
  const top = MAX_GROW * 0.985;
  switch (motion) {
    case "push_in":
      return [at(MIN_GROW), at(top)];
    case "zoom_in":
      return [at(0.97), at(top)];
    case "zoom_out":
      return [at(top), at(0.95)];
    case "pan_left":
    case "pan_right": {
      // a little closer (and closing in while it moves, so a pan is never flat), sideways by what the zone leaves free
      const z = zones.product;
      const side = (grow: number, dir: 1 | -1): CamWindow => {
        const w = at(grow);
        const onFrame = toFrame(w, product);
        const room = Math.max(0, Math.min(onFrame.x - z.x, z.x + z.w - (onFrame.x + onFrame.w))) * 0.92 * w.s;
        const d = Math.min(room * k, w.x, 1 - (w.x + w.s));
        return { ...w, x: w.x + dir * d };
      };
      // the camera moves right → the product slides left on the frame
      return motion === "pan_left" ? [side(1.04, -1), side(1.1, 1)] : [side(1.04, 1), side(1.1, -1)];
    }
    default:
      return [at(1), at(1.025)];
  }
}

/** (A8.5) The headline's zone for a scene: close above the product (a small gap over the product's highest point on the
 *  frame during the camera's move), never higher than the safe area's headline zone and never lower than `maxDrop` of
 *  the frame below it. Less dead space between the words and a short (wide) product. */
export const HEADLINE_GAP = 0.012;
export function headlineNear(zones: VideoZones, move: readonly [CamWindow, CamWindow], product: Frac, maxDrop = 0.12): Frac {
  const top = Math.min(...move.map((w) => toFrame(w, product).y));
  const z = zones.headline;
  const y = clamp(top - HEADLINE_GAP - z.h, z.y, z.y + maxDrop);
  return { ...z, y: r4(y) };
}

/** (A8.5 review) A dissolve between two scenes of the SAME plate (one product's scenes in a look): the incoming scene's
 *  camera starts where the outgoing one ends, so mid-dissolve both show the same picture (no doubled product, no ghost).
 *  Both windows already keep the product in its zone and inside the plate, and those limits are linear in the window,
 *  so every window between them does too. */
export function matchedMove(prev: readonly [CamWindow, CamWindow], move: readonly [CamWindow, CamWindow]): [CamWindow, CamWindow] {
  return [{ ...prev[1] }, { ...move[1] }];
}

/** The curve a motion moves on. */
export const curveOf = (motion: VideoMotion): MoveCurve => (motion === "push_in" ? "out" : "inout");

/** (A8 fix) Parallax: the background's window for a scene whose product (and the floor it stands on) is a layer of its
 *  own. In a zoom the wall grows PARALLAX of what the product does (around the same point), so the product comes
 *  forward from it; in a pan the camera circles the product: the product barely moves and the wall sweeps past by
 *  PAN_SWEEP of the plate. */
export const PARALLAX = 0.55;
export const PAN_SWEEP = 0.07;
export function backMove(front: [CamWindow, CamWindow], motion: VideoMotion): [CamWindow, CamWindow] {
  const fit = (w: CamWindow): CamWindow => ({ x: clamp(w.x, 0, 1 - w.s), y: clamp(w.y, 0, 1 - w.s), s: Math.min(1, w.s) });
  if (motion === "pan_left" || motion === "pan_right") {
    const s = Math.min(S0, (front[0].s + front[1].s) / 2 / 0.98);
    const cx = (front[0].x + front[0].s / 2 + front[1].x + front[1].s / 2) / 2, cy = (front[0].y + front[0].s / 2 + front[1].y + front[1].s / 2) / 2;
    const d = Math.min(PAN_SWEEP, (1 - s) / 2);
    const x0 = clamp(cx - s / 2, d, 1 - s - d);
    const y = clamp(cy - s / 2, 0, 1 - s);
    // pan_left: the camera moves right, so the wall moves left on the frame (the window moves right)
    const dir = motion === "pan_left" ? 1 : -1;
    return [fit({ x: x0 - dir * d, y, s }), fit({ x: x0 + dir * d, y, s })];
  }
  const k = PARALLAX;
  return front.map((w) => {
    // the same frame point as the front's resting centre stays put; the scale moves k of the way from rest
    const s = S0 + (w.s - S0) * k;
    const fx = (w.x + w.s / 2 - REST.x) / REST.s, fy = (w.y + w.s / 2 - REST.y) / REST.s;
    const cx = REST.x + fx * REST.s, cy = REST.y + fy * REST.s;
    return fit({ x: cx - s / 2, y: cy - s / 2, s });
  }) as [CamWindow, CamWindow];
}

/** Ease in and out (the same curve in both renderers and in the check); "out": fast, then settling (cubic). */
export const ease = (p: number, curve: MoveCurve = "inout") => {
  const q = clamp(p, 0, 1);
  return curve === "out" ? 1 - Math.pow(1 - q, 3) : (1 - Math.cos(Math.PI * q)) / 2;
};

export function windowAt(move: [CamWindow, CamWindow], p: number, curve: MoveCurve = "inout"): CamWindow {
  const e = ease(p, curve);
  const [a, b] = move;
  return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, s: a.s + (b.s - a.s) * e };
}

/** The camera at a moment of a clip (seconds on the video's timeline). */
export function clipWindow(c: Clip, t: number, product?: Frac): CamWindow {
  const len = c.end + c.out - c.start;
  return windowAt(cameraMove(c.motion, product), len > 0 ? (t - c.start) / len : 0, curveOf(c.motion));
}

/** The frame the product check reads for a clip, and where the camera is then: on a whole frame (both renderers move
 *  the camera per frame), a quarter frame early so decoding lands on it. */
export function checkMoment(c: Clip, move: [CamWindow, CamWindow], fps = VIDEO_FPS): { time: number; window: CamWindow } {
  const from = frameOf(c.start, fps);
  const frames = Math.max(1, frameOf(c.end + c.out, fps) - from);
  const local = frameOf(c.check, fps) - from;
  return { time: Math.max(0, (from + local - 0.25) / fps), window: windowAt(move, local / Math.max(1, frames - 1), curveOf(c.motion)) };
}

/* ---------- music: fade and ducking ---------- */

/** (A8 fix) Real ducking: the music drops by DUCK_DB while a scene's words come on screen. */
export const DUCK_DB = -9;
export const MUSIC_LEVEL = { base: 0.85, ducked: 0.85 * Math.pow(10, DUCK_DB / 20), fadeIn: 0.5, fadeOut: 1.5, duck: 1.0, attack: 0.12, release: 0.4 } as const;
/** The loudness the music is normalised to before the envelope (EBU R128, integrated LUFS; true peak dBTP). */
export const MUSIC_LOUDNESS = { i: -16, tp: -1.5, lra: 11 } as const;

/** The music's volume (0–1) at `t` seconds: it fades in and out, and ducks while a scene's words come on screen (no
 *  voice-over in Phase 4; a voice would duck it the same way). Both renderers get a track with this already applied. */
export function musicGain(t: number, total: number, sceneStarts: number[]): number {
  const L = MUSIC_LEVEL;
  if (t < 0 || t > total) return 0;
  const fade = Math.min(1, t / L.fadeIn, (total - t) / L.fadeOut);
  let duck = 0;
  for (const s of sceneStarts) {
    const d = t - s;
    if (d < 0 || d > L.duck + L.release) continue;
    const k = d < L.attack ? d / L.attack : d <= L.duck ? 1 : 1 - (d - L.duck) / L.release;
    duck = Math.max(duck, k);
  }
  return Math.max(0, fade) * (L.base - (L.base - L.ducked) * duck);
}

/** A track for a mood: the library's tracks of that mood (else any), turned by the seed, skipping the ones used last
 *  (A8 fix: the workspace's last videos', not only this post's). */
export function pickTrack<T extends { id: string; mood: string }>(tracks: readonly T[], mood: string, seed: number, avoid?: string | readonly (string | null | undefined)[] | null): T | null {
  if (!tracks.length) return null;
  const same = tracks.filter((t) => t.mood === mood);
  const pool = same.length ? same : [...tracks];
  const skip = new Set((Array.isArray(avoid) ? avoid : [avoid]).filter((x): x is string => !!x));
  // the mood's own tracks that weren't used last; else any track that wasn't; else the mood's
  const own = pool.filter((t) => !skip.has(t.id));
  const fresh = own.length ? own : tracks.filter((t) => !skip.has(t.id));
  const list = (fresh.length ? fresh : pool).slice().sort((a, b) => a.id.localeCompare(b.id));
  return list[seed % list.length];
}

/* ---------- platform checks ---------- */

/** The video shapes the post's platforms need (from the registry): 9:16 for every platform we have now. */
export function videoRatios(platforms: readonly PlatformId[]): string[] {
  const out: string[] = [];
  for (const p of platforms) {
    let r: string | undefined;
    try {
      r = registry.manifest(p).media.video?.ratios[0];
    } catch {
      r = undefined;
    }
    if (r && !out.includes(r)) out.push(r);
  }
  return out.length ? out : ["9:16"];
}

/** The longest and shortest a video may be for all of these platforms (seconds). */
export function lengthLimits(platforms: readonly PlatformId[]): { min: number; max: number } {
  let min = 1, max = 600;
  for (const p of platforms) {
    try {
      const v = registry.manifest(p).media.video;
      if (v) {
        min = Math.max(min, v.minSec);
        max = Math.min(max, v.maxSec);
      }
    } catch {
      /* unknown platform: no limit from it */
    }
  }
  return { min, max };
}

export type VideoFacts = { seconds: number; width: number; height: number; bytes: number };
export type VideoPlatformCheck = { platform: PlatformId; label: string; ok: boolean; note?: string };

const ratioOfSize = (w: number, h: number) => {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(w, h) || 1;
  return `${w / d}:${h / d}`;
};
const ratioClose = (w: number, h: number, r: string) => {
  const [a, b] = r.split(":").map(Number);
  return a > 0 && b > 0 && Math.abs(w / h - a / b) < 0.01;
};

/** Length, shape and file size per platform (from each platform's manifest). */
export function videoChecks(platforms: readonly PlatformId[], v: VideoFacts): VideoPlatformCheck[] {
  const out: VideoPlatformCheck[] = [];
  for (const p of platforms) {
    let m;
    try {
      m = registry.manifest(p);
    } catch {
      continue;
    }
    const spec = m.media.video;
    if (!spec) {
      out.push({ platform: p, label: `${m.name} takes no video`, ok: false, note: `Remove ${m.name} from this post or use a photo.` });
      continue;
    }
    const secs = Math.round(v.seconds * 10) / 10;
    const lenOk = v.seconds >= spec.minSec && v.seconds <= spec.maxSec;
    const shapeOk = spec.ratios.some((r) => ratioClose(v.width, v.height, r));
    const mb = v.bytes / (1024 * 1024);
    const sizeOk = mb <= spec.maxMB;
    const ok = lenOk && shapeOk && sizeOk;
    const why = [!lenOk && `${secs} s (${spec.minSec}–${spec.maxSec} s allowed)`, !shapeOk && `shape ${ratioOfSize(v.width, v.height)} (${spec.ratios.join(", ")} allowed)`, !sizeOk && `${mb.toFixed(1)} MB (up to ${spec.maxMB} MB)`].filter(Boolean).join("; ");
    out.push({ platform: p, label: `Fits ${m.name} (${spec.ratios.find((r) => ratioClose(v.width, v.height, r)) ?? ratioOfSize(v.width, v.height)}, ${secs} s)`, ok, ...(why ? { note: why } : {}) });
  }
  return out;
}

/* ---------- the frame check, the gate and labels ---------- */

/** The frame check: on sampled frames (one per product scene, where it is alone on screen), the product area compared
 *  with the plate's own pixels moved by the same camera, after video encoding. Tolerant: video codecs and scaling soften
 *  edges; a redrawn, swapped or recoloured product goes far above these. */
export const FRAME_LIMITS = { mean: 9, p99: 60 } as const;

export type VideoCheck = ImageCheck & { frames: number };

export function frameVerdict(r: { mean: number; p99: number; pixels: number; frames: number }, limits: { mean: number; p99: number } = FRAME_LIMITS): VideoCheck {
  if (r.pixels <= 0 || r.frames <= 0) return { status: "skip", mean: 0, p99: 0, pixels: 0, frames: 0, note: "No product area to check." };
  const ok = r.mean <= limits.mean && r.p99 <= limits.p99;
  return {
    status: ok ? "pass" : "fail",
    mean: Math.round(r.mean * 100) / 100,
    p99: Math.round(r.p99),
    pixels: r.pixels,
    frames: r.frames,
    note: ok ? `The product in ${r.frames} sampled ${r.frames === 1 ? "frame matches" : "frames matches"} your photo.` : "The product in the video doesn't match your photo.",
  };
}

/** Why a simpler renderer made the video (code sets it; the label says it). */
export type VideoFallback = "remotion_off" | "remotion_failed" | "check_failed";
export type VideoRenderer = "remotion" | "ffmpeg" | "fake";

/** A finished render (on `VideoProject.render.output` and on the post). */
export type VideoOutput = {
  mediaId: string;
  src?: string;
  coverMediaId: string;
  coverSrc?: string;
  seconds: number;
  width: number;
  height: number;
  bytes: number;
  renderer: VideoRenderer;
  fallback: VideoFallback | null;
  check: VideoCheck;
  checks: VideoPlatformCheck[];
  label: string;
  /** The music: the library's track title, or null (no music library set up). */
  track: string | null;
  /** How the product appears: cut out on a scene, framed, or a card (no product photo). */
  kind: "scene" | "framed" | "card";
  renderMs: number;
  at: string;
  /** Subtitles from the scene text (WebVTT). */
  vtt: string;
  /** (A8 fix) The library scenes and the music track this video used (the next video of the workspace takes others). */
  sceneIds?: string[];
  trackId?: string | null;
  /** (A8 fix) A floor was made from a wall scene's own texture (the label says so). */
  madeFloor?: boolean;
  /** (A8 fix) A words-only video of a post with no product. */
  words?: boolean;
  /** (A8.5) The look code chose (rules/looks.ts): its id ("family:variant"), why, the product's uniform light match
   *  (gain), the photo's angle and the lowest text contrast measured on the frames. A re-render keeps it; "New video"
   *  rotates. */
  look?: VideoLook | null;
  /** (A8.5 fix 1) How the products show, one entry per kind used (the same kinds as images, rules/images.ts): a relit
   *  cut-out on a built set (studio, flat lay, lifestyle) or the owner's own photo (a close-up crop, the whole photo).
   *  The label, the gate's line and the badge are written from it. Missing: a video made before (its `kind`). */
  designs?: VideoDesignKind[];
};

/** (A8.5 fix 1) How a product shows in a video: the shared presentation types (rules/presentation.ts), as images. */
export type VideoDesignKind = "studio" | "flat_lay" | "lifestyle" | "closeup" | "full_photo";
const RELIT_KINDS: readonly VideoDesignKind[] = ["studio", "flat_lay", "lifestyle"];
export const relitDesign = (d: readonly VideoDesignKind[] | null | undefined) => !!d?.some((k) => RELIT_KINDS.includes(k));
/** The video's design kinds from its plates' presentations (unknown ones are a full photo: the owner's photo). */
export function videoDesigns(presentations: readonly (string | null | undefined)[]): VideoDesignKind[] {
  const out: VideoDesignKind[] = [];
  for (const p of presentations) {
    if (!p) continue;
    const k: VideoDesignKind = p === "studio" || p === "flat_lay" || p === "lifestyle" || p === "closeup" ? p : "full_photo";
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

/** (A8.5) The look of a finished video. */
export type VideoLook = {
  id: string; family: string; variant: number; name: string; why: string[]; gain: [number, number, number] | null; view: string | null; minContrast: number | null;
  palette?: { wall: [string, string]; accent: string; light: string };
  /** (A8.5 layer 2) The parameters drawn inside the style's ranges (a re-render keeps them). */
  params?: { light: number; lightX: number; scale: number; camera: number; transition: VideoTransition; transitionSec: number; type: number };
  /** (A8.5 layer 3) The scene blocks the video was assembled from. */
  blocks?: string[];
  /** (A8.5) The two records the look was chosen from (the samples and the owner's details show them). */
  profile?: Record<string, { value: unknown; source: string; confidence: number }>;
  business?: { priceTier: string; tone: string | null; audience: string | null; category: string | null };
  /** (A8.5) A plain tip when the owner's photo holds the video back (small, blurry, dark, cluttered, from above). */
  advice?: string | null;
  /** (A8.5 fix 1) The shared still system's choices for the hook product: its presentation (and why), the built set,
   *  the still parameters, whether the look came from the post's image (one campaign), and each plate's QA. */
  presentation?: { type: string; source: string; why: string[] } | null;
  set?: string | null;
  still?: Record<string, unknown> | null;
  campaign?: boolean;
  qa?: { ok: boolean; failed: string[]; tries: number } | null;
};

/** (A8 re-test) Which render a post uses. `video_projects.info.used` is the render "Use video" put on the post (its MP4
 *  is the post's media); `info.output` is the latest render. A newer render than the used one is a candidate ("New
 *  video ready: use it?") until a person uses it or keeps the current one. Projects from before the fix have no
 *  `used`: the latest render counts when it is the post's media. */
export type VideoUse = { used?: VideoOutput | null; output?: VideoOutput | null };

/** (A8 re-test 3) The tracks a new video rotates away from: the one of the video on the post, the latest render's
 *  and the last candidate's (a candidate thrown away with "Keep the current one" still counts, but never alone). */
export function tracksToAvoid(info: (VideoUse & { lastTrack?: string | null }) | null | undefined): string[] {
  return [...new Set([info?.used?.trackId, info?.output?.trackId, info?.lastTrack].filter((x): x is string => !!x))];
}

/** The render on the post (its file is one of the post's media), or null. */
export function usedVideo(info: VideoUse | null | undefined, mediaIds: readonly string[]): VideoOutput | null {
  const on = (v: VideoOutput | null | undefined): v is VideoOutput => !!v && mediaIds.includes(v.mediaId);
  if (on(info?.used)) return info!.used!;
  return on(info?.output) ? info!.output! : null;
}

/** A finished render newer than the one on the post and not used yet (only when the post has a video: a first video
 *  is the studio's "Use video"), or null. `outputMediaId` is the project's own pointer to its latest file. */
export function candidateVideo(info: VideoUse | null | undefined, mediaIds: readonly string[], project: { outputMediaId: string | null; renderState: string }): VideoOutput | null {
  const used = usedVideo(info, mediaIds);
  const out = info?.output;
  if (!used || !out || out.mediaId === used.mediaId || mediaIds.includes(out.mediaId)) return null;
  return project.renderState === "done" && project.outputMediaId === out.mediaId ? out : null;
}

/** How the storyboard was written. */
export type StoryboardInfo = { by: "ai" | "simple"; mood: MusicMood; fallback?: AiFallback | null; capScope?: CapScope | null; model?: string; style?: string | null };

const RENDERER_NOTE: Record<VideoFallback, string> = {
  remotion_off: "Made with the simple video maker (the main one isn't set up here).",
  remotion_failed: "Made with the simple video maker because the main one failed.",
  check_failed: "Made with the simple video maker because the main one changed the product's look.",
};

/** The honest label under the video, written by code. */
/** (A8.5 fix 1) What each design kind is, said plainly (the same wording as an image's label). */
const DESIGN_TEXT: Record<VideoDesignKind, string> = {
  studio: "Your product photo, cut out and placed on a set we built.",
  flat_lay: "Your product photo, cut out and laid flat on a surface we built.",
  lifestyle: "Your product photo, cut out and placed in a room-like set we built.",
  closeup: "A close-up crop of your own product photo.",
  full_photo: "Your whole product photo, edge to edge.",
};
const RELIT_TEXT = "Only its light and shine were adjusted; its shape, colours and details stay as in your photo.";

export function videoLabel(o: { kind: VideoOutput["kind"]; fallback: VideoFallback | null; track: string | null; storyboard?: StoryboardInfo | null; check?: Pick<VideoCheck, "status"> | null; madeFloor?: boolean; words?: boolean; look?: string | null; designs?: readonly VideoDesignKind[] | null }): string {
  const designed = o.kind !== "card" && !!o.designs?.length;
  const what = designed
    ? [...o.designs!.map((k) => DESIGN_TEXT[k]), ...(relitDesign(o.designs) ? [RELIT_TEXT] : []), "With camera moves."].join(" ")
    : o.kind === "scene" ? "Your product photos, cut out and placed on backgrounds, with camera moves." : o.kind === "framed" ? "Your product photos, whole and framed, with camera moves." : o.words ? "Brand-colour cards with your post's own words (the post has no product)." : "Brand-colour cards with your words (no product photo).";
  const parts = [what];
  // (A8.5) the drawn look, said plainly (written by code: rules/looks.ts lookLabel)
  if (o.look) parts.push(o.look);
  if (o.madeFloor) parts.push("The floor under the product is made from the background's own texture.");
  if (o.storyboard?.by === "simple") parts.push(o.storyboard.fallback ? `Simple scene text: ${fallbackReason(o.storyboard.fallback, o.storyboard.capScope ?? null)}.` : "Simple scene text.");
  if (o.fallback) parts.push(RENDERER_NOTE[o.fallback]);
  parts.push(o.track ? `Music: “${o.track}”.` : "No music (the music library isn't set up).");
  if (o.check?.status === "fail") parts.push("The product check failed: make the video again.");
  return parts.join(" ");
}

/** The gate's lines for a post's video: the product check and each platform's length, shape and size. */
export function videoGateChecks(v: (Pick<VideoOutput, "check" | "seconds" | "width" | "height" | "bytes" | "kind"> & Partial<Pick<VideoOutput, "designs">>) | null | undefined, platform: PlatformId): { label: string; status: "pass" | "fail" | "warn"; note?: string }[] {
  if (!v) return [];
  const out: { label: string; status: "pass" | "fail" | "warn"; note?: string }[] = [];
  // (A8.5 fix 1) one line per design kind, matching the label: a relit cut-out is the same product (checked against
  // the photo on its set, then on the video's frames); a crop or the whole photo is the owner's own photo
  const designed = v.kind !== "card" && !!v.designs?.length;
  const relit = designed && relitDesign(v.designs);
  const label = !designed ? "Product photo is unchanged" : relit ? "Same product as your photo" : "Your own photo";
  const frames = v.check.status === "pass" ? ` and on ${v.check.frames} video ${v.check.frames === 1 ? "frame" : "frames"}` : "";
  if (v.kind === "card") out.push({ label: "No product photo used", status: "pass", note: "Brand-colour cards" });
  else if (v.check.status === "fail") out.push({ label, status: "fail", note: "The product in the video doesn't match your photo. Make the video again." });
  else if (relit) out.push({ label, status: "pass", note: `Cut out and relit; its shape, colours and details checked against your photo${frames}` });
  else if (designed) out.push({ label, status: "pass", note: `Your photo with camera moves${frames ? `; checked${frames.replace(" and", "")}` : ""}` });
  else out.push({ label, status: "pass", note: v.check.status === "pass" ? `Checked on ${v.check.frames} video ${v.check.frames === 1 ? "frame" : "frames"}` : "Your photos, moved by the camera only" });
  for (const c of videoChecks([platform], v)) out.push({ label: c.label, status: c.ok ? "pass" : "fail", ...(c.note ? { note: c.note } : {}) });
  return out;
}

/* ---------- subtitles ---------- */

const vttTime = (s: number) => {
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), sec = Math.floor((ms % 60000) / 1000), r = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(r).padStart(3, "0")}`;
};

/** The subtitle line of a scene: its own line, else its on-screen text. */
export const subtitleOf = (s: Pick<VideoScene, "text" | "sub">) => (s.sub?.trim() || s.text).replace(/\s+/g, " ").trim();

/** WebVTT subtitles from the scene text (the scene's own times). */
export function toVtt(scenes: Pick<VideoScene, "from" | "to" | "text" | "sub">[]): string {
  const cues = scenes.filter((s) => subtitleOf(s)).map((s, i) => `${i + 1}\n${vttTime(s.from)} --> ${vttTime(s.to)}\n${subtitleOf(s).replace(/-->/g, "→")}`);
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}

/* ---------- small helpers ---------- */

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

/** Seconds as the studio shows them ("0:07", "1:05"). */
export const clockText = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
