/* The Remotion template's input (JSON, small: pictures and music are URLs served for the render). Kept free of Node
   and of the shared registries, so the browser bundle stays small; the camera curve is the shared one (tested). */
export type Win = { x: number; y: number; s: number };
/** (A8.5) An ink chosen by code on the frame (colour + an optional scrim behind the words). */
export type ReelInk = { colour: string; scrim: { colour: string; alpha: number } | null };
/** (A8.5) The look's type and motion for the template (fonts are the bundled faces, loaded from `fonts`). */
export type ReelLook = {
  family: string;
  display: { family: string; weight: number };
  text: { family: string; weight: number };
  upper: boolean;
  tracking: number;
  fill: "metal" | "solid";
  rule: boolean;
  price: "plain" | "pill" | "block";
  accent: string;
  light: string;
  /** The price label's fill and its ink (contrast checked by code). */
  priceFill: string;
  priceInk: string;
  ambient: { kind: "dust" | "bokeh" | "embers" | "confetti" | "sparkle" | "none"; seed: number; sweep: boolean; haze: boolean };
  /** Elegant looks reveal their words slowly (blur, scale, a growing rule); lively ones quickly. */
  calm: boolean;
};
export type Zone = { x: number; y: number; w: number; h: number };

export type ReelScene = {
  plate: string;
  /** (A8 fix) Parallax: the wall alone (JPEG) and the floor + product layer (PNG with alpha), each under its own camera.
   *  Without them the plate moves as one. */
  back?: string | null;
  front?: string | null;
  backMove?: [Win, Win] | null;
  /** (A8.5) A haze layer between the wall and the product (PNG with alpha), drifting slowly. */
  haze?: string | null;
  /** (A8.5) The inks for the headline and the price/subtitle row, and this scene's headline zone. */
  ink?: { head: ReelInk; row: ReelInk } | null;
  headline?: Zone | null;
  /** (A8.5) The words are Latin script: the look's fonts draw them (else the market font). */
  latin?: boolean;
  curve: "inout" | "out";
  /** "product": the plate shows a product; "card": a brand card (the words big over its panel). */
  layout: "product" | "card";
  /** The first scene: its words are on screen from the first frame (the cover and the scroll-stopping hook). */
  first: boolean;
  /** A Lookbook look's number. */
  look?: number;
  plateWidth: number;
  plateHeight: number;
  /** Frames on the video's timeline. */
  from: number;
  /** Frames the scene is alone + the next scene's transition (the clip's length). */
  frames: number;
  /** Frames of the transition into this scene. */
  enter: number;
  transition: "fade" | "slide" | "zoom" | "cut";
  move: [Win, Win];
  text: string;
  sub: string;
  price: string | null;
  tip?: number;
  /** (A8 re-test 2) The headline's size (px) on one line; missing: fitText. */
  size?: number;
  /** Frames until the next scene starts (the words leave then). */
  own: number;
};

export type ReelProps = {
  width: number;
  height: number;
  fps: number;
  frames: number;
  scenes: ReelScene[];
  brand: { name: string; initials: string; colors: string[]; logo: string | null; showLogo: boolean; displayFont: string; textFont: string; rtl: boolean };
  textStyle: "bold" | "clean" | "label";
  subtitles: boolean;
  template: string;
  /** "centre": headline centred; "side": a tag-like headline on the left with the look's number (Lookbook). */
  words: "centre" | "side";
  music: string | null;
  zones: Record<"logo" | "headline" | "price" | "product" | "subtitle", Zone>;
  /** (A8.5) The look, and the bundled font files served for the render. */
  look?: ReelLook | null;
  fonts?: { family: string; weight: number; url: string }[];
};

/** The camera's ease (the same curves as shared/rules/video.ts `ease`). */
export const ease = (p: number, curve: "inout" | "out" = "inout") => {
  const q = Math.min(1, Math.max(0, p));
  return curve === "out" ? 1 - Math.pow(1 - q, 3) : (1 - Math.cos(Math.PI * q)) / 2;
};

export function windowAt(move: [Win, Win], p: number, curve: "inout" | "out" = "inout"): Win {
  const e = ease(p, curve);
  const [a, b] = move;
  return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, s: a.s + (b.s - a.s) * e };
}

export const EMPTY_PROPS: ReelProps = {
  width: 1080,
  height: 1920,
  fps: 30,
  frames: 30,
  scenes: [],
  brand: { name: "", initials: "", colors: ["#3d5a80"], logo: null, showLogo: false, displayFont: "sans-serif", textFont: "sans-serif", rtl: false },
  textStyle: "bold",
  subtitles: true,
  template: "Slideshow",
  words: "centre",
  music: null,
  zones: { logo: { x: 0, y: 0, w: 0, h: 0 }, headline: { x: 0, y: 0, w: 0, h: 0 }, price: { x: 0, y: 0, w: 0, h: 0 }, product: { x: 0, y: 0, w: 0, h: 0 }, subtitle: { x: 0, y: 0, w: 0, h: 0 } },
};

/** Text sizes as a share of the frame height (both renderers use these, so the two look alike). (A8 fix) The price
 *  pill about twice and the subtitles about 1.6 times the first version's. */
export const PRICE_SIZE = 0.05;
export const SUBTITLE_SIZE = 0.032;
export const HEADLINE_MAX = 0.052;
export const CARD_HEADLINE_MAX = 0.075;

/** A size that fits words in a box (A8 fix: long names shrink instead of wrapping awkwardly): the largest size up to
 *  `max` (share of H) at which the words fit in at most `lines` lines (by a measured average letter width per script)
 *  and the box's height. Deterministic, so both renderers agree. */
export function fitText(text: string, box: { w: number; h: number }, H: number, max: number, lines = 2, lineHeight = 1.15): { size: number; lines: number } {
  const t = text.trim();
  if (!t) return { size: H * max, lines: 1 };
  // wide scripts (CJK) are about 1 em per letter, Latin and most others about 0.56 em
  const wide = /[\u3000-\u9fff\uac00-\ud7af]/u.test(t);
  const em = wide ? 1 : 0.56;
  const words = t.split(/\s+/);
  for (let size = H * max; size >= H * 0.018; size *= 0.94) {
    const perLine = Math.max(1, Math.floor(box.w / (size * em)));
    // greedy wrap by words
    let n = 1, cur = 0, fits = true;
    for (const w of words) {
      if (w.length > perLine) { fits = false; break; }
      const add = cur ? w.length + 1 : w.length;
      if (cur + add > perLine) { n++; cur = w.length; } else cur += add;
    }
    if (fits && n <= lines && n * size * lineHeight <= box.h) return { size, lines: n };
  }
  return { size: H * 0.018, lines };
}

/** The headline's size in its zone (a share of the frame height × H). */
export const headlineSize = (text: string, H: number, W = H * 0.5625, zone: { w: number; h: number } = { w: 0.7, h: 0.095 }) =>
  fitText(text, { w: zone.w * W * 0.9, h: zone.h * H * 0.92 }, H, HEADLINE_MAX).size;
