/* The video engine's pure rules (A8, specs/ai/architecture.md §22), shared by the API, the worker's renderers, the web
   studio and the mock: templates and their scene plan, the timeline (scenes, transitions, the frame each product check
   reads), the camera windows (Ken Burns zoom and pan) that both renderers follow, the screen zones (text never over the
   product), the music envelope (fade and ducking), platform checks from the registry, the gate's lines, subtitles and
   the honest labels. No platform, country, currency or language is named here: they come from the registries. */
import { registry } from "../platforms/registry";
import type { PlatformId } from "../platforms/types";
import type { VideoScene } from "../types";
import { fallbackReason, type AiFallback } from "./captions";
import type { CapScope } from "./ai";
import type { ImageCheck } from "./images";

export const VIDEO_FPS = 30;
/** A transition between two scenes (seconds); the next scene appears over the last one. */
export const TRANSITION_SEC = 0.4;
/** The default length; the storyboard keeps every video between these (and inside every platform's own limits). */
export const VIDEO_LENGTH = { min: 8, target: 15, max: 15 } as const;
/** A scene's length (seconds). */
export const SCENE_SEC = { min: 1.5, max: 5 } as const;
/** The plate (the composed still under the camera) is this much larger than the frame, so the camera can move. */
export const PLATE_SCALE = 1.25;
/** How much a zoom grows the product at most (the product's box leaves this much room in its zone). */
export const MAX_GROW = 1.1;
/** Telegram's Bot API takes uploads up to 50 MB; a bigger video goes as its cover and a link. */
export const TELEGRAM_VIDEO_MAX_BYTES = 50 * 1024 * 1024;

export const MUSIC_MOODS = ["calm", "upbeat", "elegant", "playful"] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];
export const MOTIONS = ["zoom_in", "zoom_out", "pan_left", "pan_right", "still"] as const;
export type VideoMotion = (typeof MOTIONS)[number];
export const TRANSITIONS = ["fade", "slide", "zoom", "cut"] as const;
export type VideoTransition = (typeof TRANSITIONS)[number];
/** What the studio shows for a transition (the scene list's right-hand label). */
export const TRANSITION_LABEL: Record<VideoTransition, string> = { fade: "Fade", slide: "Slide", zoom: "Zoom in", cut: "Cut" };

export function transitionOf(label: string | undefined): VideoTransition {
  const t = (label ?? "").trim().toLowerCase();
  if ((TRANSITIONS as readonly string[]).includes(t)) return t as VideoTransition;
  const hit = (Object.entries(TRANSITION_LABEL) as [VideoTransition, string][]).find(([, l]) => l.toLowerCase() === t);
  return hit ? hit[0] : "fade";
}

export const isMotion = (m: unknown): m is VideoMotion => typeof m === "string" && (MOTIONS as readonly string[]).includes(m);
export const isMood = (m: unknown): m is MusicMood => typeof m === "string" && (MUSIC_MOODS as readonly string[]).includes(m);

/* ---------- templates ---------- */

export type TemplateKey = "Showcase" | "Lookbook" | "Slideshow" | "Tips";
export type VideoTemplate = { key: TemplateKey; description: string; mood: MusicMood; motions: VideoMotion[]; transition: VideoTransition };

/** The templates (the studio's list; the same keys the demo shows). Each has its own camera moves and transition. */
export const VIDEO_TEMPLATES: VideoTemplate[] = [
  { key: "Showcase", description: "One product, close-ups", mood: "elegant", motions: ["zoom_in", "pan_right", "zoom_out", "zoom_in"], transition: "zoom" },
  { key: "Lookbook", description: "Looks one after another", mood: "upbeat", motions: ["zoom_in", "pan_left", "pan_right", "zoom_out"], transition: "slide" },
  { key: "Slideshow", description: "Photos with captions", mood: "calm", motions: ["still", "zoom_in", "still", "zoom_out"], transition: "fade" },
  { key: "Tips", description: "Numbered tips", mood: "playful", motions: ["zoom_in", "still", "zoom_in", "still"], transition: "slide" },
];
export const templateOf = (key: string): VideoTemplate => VIDEO_TEMPLATES.find((t) => t.key === key) ?? VIDEO_TEMPLATES[0];
export const isTemplate = (key: string) => VIDEO_TEMPLATES.some((t) => t.key === key);

/** One slot of a template's plan: which product, what the scene is for, whether the price shows. Code builds the slots;
 *  the storyboard (the AI, or the simple version) only writes the words, the timing, the moves and the mood. */
export type SceneSlot = { kind: "open" | "product" | "detail" | "tip" | "close"; productId: string; price: boolean; tip?: number };

export function sceneSlots(template: string, items: { productId: string }[]): SceneSlot[] {
  if (!items.length) return [];
  const first = items[0].productId;
  const looks = items.slice(0, 3);
  switch (templateOf(template).key) {
    case "Showcase":
      return [{ kind: "open", productId: first, price: false }, { kind: "product", productId: first, price: false }, { kind: "detail", productId: first, price: false }, { kind: "close", productId: first, price: true }];
    case "Tips":
      return [{ kind: "open", productId: first, price: false }, ...looks.map((it, i) => ({ kind: "tip" as const, productId: it.productId, price: false, tip: i + 1 })), { kind: "close", productId: first, price: true }];
    default:
      return [{ kind: "open", productId: first, price: false }, ...looks.map((it) => ({ kind: "product" as const, productId: it.productId, price: false })), { kind: "close", productId: first, price: true }];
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
 *  product look, and a closing line with the price, with the template's moves. */
export function planScenes(template: string, items: { productId: string; name: string; price: string | null }[], title: string, lengthSec: number = VIDEO_LENGTH.target): VideoScene[] {
  const slots = sceneSlots(template, items);
  if (!slots.length) return [];
  const t = templateOf(template);
  const name = (id: string) => items.find((x) => x.productId === id)?.name ?? "";
  const price = items[0].price;
  const lines = slots.map((s) =>
    s.kind === "open" ? title
      : s.kind === "tip" ? `Tip ${s.tip}: ${name(s.productId)}`
        : s.kind === "detail" ? "Close-up"
          : s.kind === "close" ? (price ? `${name(s.productId)} · ${price}` : name(s.productId))
            : name(s.productId),
  );
  const times = sceneTimes(slots.map((s) => (s.kind === "open" || s.kind === "close" ? 1.2 : 1)), lengthSec);
  return slots.map((s, i) => ({
    n: i + 1,
    ...times[i],
    productId: s.productId,
    text: lines[i],
    transition: TRANSITION_LABEL[i === 0 ? "fade" : t.transition],
    motion: t.motions[i % t.motions.length],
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

export function timeline(scenes: Pick<VideoScene, "from" | "to" | "transition" | "motion">[]): { clips: Clip[]; total: number } {
  const enters = scenes.map((s, i) => {
    const t = transitionOf(s.transition);
    return i === 0 || t === "cut" ? 0 : Math.min(TRANSITION_SEC, (s.to - s.from) / 3);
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

/** Where things go on a tall frame (shares of the frame): the top 14% and the bottom 20% stay free for the platform's
 *  own buttons. The product's zone never meets a text zone. */
export const VIDEO_ZONES = {
  logo: { x: 0.07, y: 0.14, w: 0.1, h: 0.056 },
  headline: { x: 0.2, y: 0.14, w: 0.73, h: 0.11 },
  price: { x: 0.07, y: 0.258, w: 0.86, h: 0.045 },
  product: { x: 0.06, y: 0.315, w: 0.88, h: 0.385 },
  subtitle: { x: 0.07, y: 0.712, w: 0.86, h: 0.08 },
} as const satisfies Record<string, Frac>;

/** The camera's window on the plate (shares of the plate): its top-left corner and its size (the same share of the
 *  plate's width and height, since the plate has the frame's shape). */
export type CamWindow = { x: number; y: number; s: number };

/** The product's box on the frame when the camera rests (its zone, with room to grow by MAX_GROW). */
export function restingProduct(): Frac {
  const z = VIDEO_ZONES.product;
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
export const plateProduct = (): Frac => toPlate(REST, restingProduct());

/** The camera's first and last window for a move. A zoom keeps the product's centre still on the frame; a pan slides it
 *  sideways inside its zone. Both stay inside the plate and keep the product inside its zone (tested). */
export function cameraMove(motion: VideoMotion, product: Frac = plateProduct()): [CamWindow, CamWindow] {
  const cx = product.x + product.w / 2, cy = product.y + product.h / 2;
  const around = (s: number): CamWindow => {
    // the product's centre stays at the same frame point as at rest
    const fx = (cx - REST.x) / REST.s, fy = (cy - REST.y) / REST.s;
    return { x: cx - fx * s, y: cy - fy * s, s };
  };
  const zoomed = around(S0 / (MAX_GROW * 0.985));
  switch (motion) {
    case "zoom_in":
      return [REST, zoomed];
    case "zoom_out":
      return [zoomed, REST];
    case "pan_left":
    case "pan_right": {
      // a little closer, then sideways by what the zone leaves free
      const s = S0 / 1.04;
      const base = around(s);
      const z = VIDEO_ZONES.product;
      const onFrame = toFrame(base, product);
      const room = Math.max(0, Math.min(onFrame.x - z.x, z.x + z.w - (onFrame.x + onFrame.w))) * 0.9 * s;
      const room2 = Math.min(room, base.x, 1 - (base.x + s));
      const a = { ...base, x: base.x - room2 }, b = { ...base, x: base.x + room2 };
      // the camera moves right → the product slides left on the frame
      return motion === "pan_left" ? [a, b] : [b, a];
    }
    default:
      return [REST, around(S0 / 1.025)];
  }
}

/** Ease in and out (the same curve in both renderers and in the check). */
export const ease = (p: number) => (1 - Math.cos(Math.PI * clamp(p, 0, 1))) / 2;

export function windowAt(move: [CamWindow, CamWindow], p: number): CamWindow {
  const e = ease(p);
  const [a, b] = move;
  return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, s: a.s + (b.s - a.s) * e };
}

/** The camera at a moment of a clip (seconds on the video's timeline). */
export function clipWindow(c: Clip, t: number, product?: Frac): CamWindow {
  const len = c.end + c.out - c.start;
  return windowAt(cameraMove(c.motion, product), len > 0 ? (t - c.start) / len : 0);
}

/** The frame the product check reads for a clip, and where the camera is then: on a whole frame (both renderers move
 *  the camera per frame), a quarter frame early so decoding lands on it. */
export function checkMoment(c: Clip, move: [CamWindow, CamWindow], fps = VIDEO_FPS): { time: number; window: CamWindow } {
  const from = frameOf(c.start, fps);
  const frames = Math.max(1, frameOf(c.end + c.out, fps) - from);
  const local = frameOf(c.check, fps) - from;
  return { time: Math.max(0, (from + local - 0.25) / fps), window: windowAt(move, local / Math.max(1, frames - 1)) };
}

/* ---------- music: fade and ducking ---------- */

export const MUSIC_LEVEL = { base: 0.85, ducked: 0.55, fadeIn: 0.6, fadeOut: 1.5, duck: 1.1, attack: 0.15, release: 0.35 } as const;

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

/** A track for a mood: the library's tracks of that mood (else any), turned by the seed, skipping the last one used. */
export function pickTrack<T extends { id: string; mood: string }>(tracks: readonly T[], mood: string, seed: number, avoid?: string | null): T | null {
  if (!tracks.length) return null;
  const same = tracks.filter((t) => t.mood === mood);
  const pool = same.length ? same : [...tracks];
  const fresh = pool.filter((t) => t.id !== avoid);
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
};

/** How the storyboard was written. */
export type StoryboardInfo = { by: "ai" | "simple"; mood: MusicMood; fallback?: AiFallback | null; capScope?: CapScope | null; model?: string };

const RENDERER_NOTE: Record<VideoFallback, string> = {
  remotion_off: "Made with the simple video maker (the main one isn't set up here).",
  remotion_failed: "Made with the simple video maker because the main one failed.",
  check_failed: "Made with the simple video maker because the main one changed the product's look.",
};

/** The honest label under the video, written by code. */
export function videoLabel(o: { kind: VideoOutput["kind"]; fallback: VideoFallback | null; track: string | null; storyboard?: StoryboardInfo | null; check?: Pick<VideoCheck, "status"> | null }): string {
  const what = o.kind === "scene" ? "Your product photos, cut out and placed on backgrounds, with gentle camera moves." : o.kind === "framed" ? "Your product photos, whole and framed, with gentle camera moves." : "Brand-colour cards with your words (no product photo).";
  const parts = [what];
  if (o.storyboard?.by === "simple") parts.push(o.storyboard.fallback ? `Simple scene text: ${fallbackReason(o.storyboard.fallback, o.storyboard.capScope ?? null)}.` : "Simple scene text.");
  if (o.fallback) parts.push(RENDERER_NOTE[o.fallback]);
  parts.push(o.track ? `Music: “${o.track}”.` : "No music (the music library isn't set up).");
  if (o.check?.status === "fail") parts.push("The product check failed: make the video again.");
  return parts.join(" ");
}

/** The gate's lines for a post's video: the product check and each platform's length, shape and size. */
export function videoGateChecks(v: Pick<VideoOutput, "check" | "seconds" | "width" | "height" | "bytes" | "kind"> | null | undefined, platform: PlatformId): { label: string; status: "pass" | "fail" | "warn"; note?: string }[] {
  if (!v) return [];
  const out: { label: string; status: "pass" | "fail" | "warn"; note?: string }[] = [];
  if (v.kind === "card") out.push({ label: "No product photo used", status: "pass", note: "Brand-colour cards" });
  else if (v.check.status === "fail") out.push({ label: "Product photo is unchanged", status: "fail", note: "The product in the video doesn't match your photo. Make the video again." });
  else out.push({ label: "Product photo is unchanged", status: "pass", note: v.check.status === "pass" ? `Checked on ${v.check.frames} video ${v.check.frames === 1 ? "frame" : "frames"}` : "Your photos, moved by the camera only" });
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
