/* The Remotion template's input (JSON, small: pictures and music are URLs served for the render). Kept free of Node
   and of the shared registries, so the browser bundle stays small; the camera curve is the shared one (tested). */
export type Win = { x: number; y: number; s: number };
export type Zone = { x: number; y: number; w: number; h: number };

export type ReelScene = {
  plate: string;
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
  music: string | null;
  zones: Record<"logo" | "headline" | "price" | "product" | "subtitle", Zone>;
};

/** The camera's ease (the same curve as shared/rules/video.ts `ease`). */
export const ease = (p: number) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, p)))) / 2;

export function windowAt(move: [Win, Win], p: number): Win {
  const e = ease(p);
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
  music: null,
  zones: { logo: { x: 0, y: 0, w: 0, h: 0 }, headline: { x: 0, y: 0, w: 0, h: 0 }, price: { x: 0, y: 0, w: 0, h: 0 }, product: { x: 0, y: 0, w: 0, h: 0 }, subtitle: { x: 0, y: 0, w: 0, h: 0 } },
};

/** Text sizes as a share of the frame height (both renderers use these, so the two look alike). */
export const headlineSize = (text: string, H: number) => (text.length <= 18 ? H * 0.04 : text.length <= 32 ? H * 0.032 : H * 0.026);
export const PRICE_SIZE = 0.026;
export const SUBTITLE_SIZE = 0.02;
