/* What a renderer gets and gives back (specs/ai/architecture.md §22). Every renderer draws the same timeline and the
   same camera (shared/rules/video.ts), so the product check reads the same frames whichever one made the video. */
import type { CamWindow, Frac, MoveCurve, VideoMotion, VideoTransition } from "@contentbee/shared/rules/video";
import type { VideoTextStyle } from "@contentbee/shared/types";
import type { AmbientKind, LookFamily, LookType } from "@contentbee/shared/rules/looks";

/** (A8.5) An ink decision made by code on the frame (rules/looks.ts readableInk): the colour, and a soft scrim behind
 *  the words when the background alone can't give MIN_CONTRAST. */
export type Ink = { colour: string; scrim: { colour: string; alpha: number } | null; contrast: number };

/** (A8.5) The look a video is drawn in: its type (bundled fonts), colours, ambient motion and light sweep. Missing: the
 *  A8 styles (pills in the brand colour, the market font). */
export type RenderLook = {
  family: LookFamily;
  type: LookType;
  accent: string;
  light: string;
  /** The price label's fill and its ink (contrast checked by code). */
  priceFill: string;
  priceInk: string;
  ambient: { kind: AmbientKind; seed: number; sweep: boolean; haze: boolean };
  /** Elegant looks reveal their words slowly; lively ones quickly. */
  calm: boolean;
};

export type RenderScene = {
  /** The composed still under the camera (JPEG), PLATE_SCALE times the frame's size. */
  plate: Buffer;
  plateWidth: number;
  plateHeight: number;
  /** Seconds on the video's timeline (shared `timeline`). */
  start: number;
  end: number;
  /** The transition into this scene (seconds) and its kind; the next scene's transition (`out`) keeps this one under it. */
  enter: number;
  out: number;
  transition: VideoTransition;
  motion: VideoMotion;
  /** The camera's first and last window on the plate, and its curve. */
  move: [CamWindow, CamWindow];
  curve: MoveCurve;
  /** (A8 fix) Parallax layers of the plate (Remotion moves them apart; the FFmpeg renderer uses the flat plate): the
   *  wall alone (JPEG) under `backMove`, the floor + product + shadows (PNG with alpha) under `move`. */
  layers?: { back: Buffer; front: Buffer; backMove: [CamWindow, CamWindow]; haze?: Buffer | null } | null;
  /** "card": a brand card (its words big over its panel); "product": a product scene. */
  layout: "product" | "card";
  /** A Lookbook look's number. */
  look?: number;
  /** Words on screen (the headline), the subtitle line, the price (written by code) and a tip number. */
  text: string;
  sub: string;
  price: string | null;
  tip?: number;
  /** (A8 re-test 2) The headline's size (px) on one line (fitHeadline); missing: fitText (a brand card's words). */
  size?: number;
  /** (A8.5) The inks code chose for the headline and for the price / subtitle row, measured on this scene's plate. */
  ink?: { head: Ink; row: Ink } | null;
  /** (A8.5) The headline zone for this scene (shares of the frame): close above the product. Missing: `zones.headline`. */
  headline?: { x: number; y: number; w: number; h: number } | null;
  /** (A8.5) The words are in a Latin script, so the look's bundled fonts can draw them (else the market font). */
  latin?: boolean;
};

export type RenderBrand = {
  name: string;
  initials: string;
  colors: string[];
  /** The logo (PNG), or null (the initials in a circle). Not drawn when the workspace turned the logo off. */
  logo: Buffer | null;
  showLogo: boolean;
  /** CSS font lists: the market pack's display and text fonts first, then fonts that cover many scripts. */
  displayFont: string;
  textFont: string;
  rtl: boolean;
};

export type RenderInput = {
  width: number;
  height: number;
  fps: number;
  /** Total seconds. */
  seconds: number;
  scenes: RenderScene[];
  brand: RenderBrand;
  textStyle: VideoTextStyle;
  subtitles: boolean;
  template: string;
  /** How the words sit: "centre" (Showcase and the rest) or "side" (Lookbook: a tag on the left with the look's number). */
  words: "centre" | "side";
  /** The music with its fades and ducking already applied (AAC in MP4), exactly `seconds` long; null: silence. */
  music: Buffer | null;
  /** The screen zones (shares of the frame). */
  zones: Record<"logo" | "headline" | "price" | "product" | "subtitle", Frac>;
  /** (A8.5) The look (type, colours, ambient motion). */
  look?: RenderLook | null;
};

export type RenderResult = {
  mp4: Buffer;
  seconds: number;
  width: number;
  height: number;
  renderMs: number;
  /** The fake renderer's tiny stand-in file (not probed; the cover comes from the first plate). */
  fake?: boolean;
};

export interface VideoRenderer {
  readonly name: "remotion" | "ffmpeg" | "fake";
  render(input: RenderInput, onProgress?: (share: number) => void): Promise<RenderResult>;
}

export class RenderError extends Error {
  constructor(message: string, readonly renderer: string, readonly cause?: unknown) {
    super(message);
    this.name = "RenderError";
  }
}
