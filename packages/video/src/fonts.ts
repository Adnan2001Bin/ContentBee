/* The type of the video looks (A8.5): free-licence fonts bundled with the package (packages/video/fonts, SIL Open Font
   License 1.1, licences beside the files; specs/ai/architecture.md §22.4). Static instances made from the Google Fonts
   variable files (fontTools instancer), so Pango (the FFmpeg fallback's words, the headline's measuring) and Chrome
   (the Remotion template) draw the very same outlines.

   They cover Latin scripts only. Words in another script are drawn in the market pack's font (code decides per line:
   `latinOnly`), so no language is left without letters. */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { FontKey, FontWeight } from "@contentbee/shared/rules/looks";

type FontFile = { file: string; family: string; style: string; weight: FontWeight };

/** The bundled faces: the CSS family + weight (Chrome) and the Pango description family + style. */
export const FONT_FILES: Record<FontKey, FontFile[]> = {
  cinzel: [
    { file: "Cinzel-Medium.ttf", family: "Cinzel", style: "Medium", weight: 500 },
    { file: "Cinzel-Bold.ttf", family: "Cinzel", style: "Bold", weight: 700 },
  ],
  playfair: [
    { file: "PlayfairDisplay-SemiBold.ttf", family: "Playfair Display", style: "SemiBold", weight: 600 },
    { file: "PlayfairDisplay-ExtraBold.ttf", family: "Playfair Display", style: "ExtraBold", weight: 800 },
  ],
  montserrat: [
    { file: "Montserrat-Light.ttf", family: "Montserrat", style: "Light", weight: 300 },
    { file: "Montserrat-Medium.ttf", family: "Montserrat", style: "Medium", weight: 500 },
    { file: "Montserrat-SemiBold.ttf", family: "Montserrat", style: "SemiBold", weight: 600 },
    { file: "Montserrat-ExtraBold.ttf", family: "Montserrat", style: "ExtraBold", weight: 800 },
  ],
  bebas: [{ file: "BebasNeue-Regular.ttf", family: "Bebas Neue", style: "Regular", weight: 400 }],
};

/** Where the font files are (the package's `fonts` folder; `VIDEO_FONT_DIR` overrides, e.g. in a bundled image). */
export function fontDir(): string {
  if (process.env.VIDEO_FONT_DIR) return process.env.VIDEO_FONT_DIR;
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "fonts");
}

/** The bundled face closest to a key and weight. */
export function fontFace(key: FontKey, weight: FontWeight): FontFile & { path: string } {
  const list = FONT_FILES[key] ?? FONT_FILES.montserrat;
  const f = list.reduce((best, x) => (Math.abs(x.weight - weight) < Math.abs(best.weight - weight) ? x : best), list[0]);
  return { ...f, path: join(fontDir(), f.file) };
}

/** Every bundled face (for the Remotion template's @font-face list). */
export const allFaces = () => (Object.keys(FONT_FILES) as FontKey[]).flatMap((k) => FONT_FILES[k].map((f) => ({ ...f, key: k, path: join(fontDir(), f.file) })));

let registered: Promise<boolean> | null = null;
/** Makes the bundled faces known to Pango (sharp's text with `fontfile` adds a file to fontconfig for the process).
 *  False when the files are missing (the words then use the market font). */
export function registerFonts(): Promise<boolean> {
  if (!registered) {
    registered = (async () => {
      const faces = allFaces();
      if (!faces.every((f) => existsSync(f.path))) return false;
      for (const f of faces) await sharp({ text: { text: "A", font: `${f.family} ${f.style} 12`, fontfile: f.path, dpi: 72, rgba: true } }).png().toBuffer();
      return true;
    })().catch(() => false);
  }
  return registered;
}

/** The Pango font description of a face (family + style). */
export const pangoFont = (key: FontKey, weight: FontWeight) => {
  const f = fontFace(key, weight);
  return `${f.family} ${f.style}`;
};

/** True when every letter of the line is a Latin-script letter (or a digit, a space, punctuation, a symbol): the bundled
 *  faces can draw it. Any other script → the market pack's font. */
export const latinOnly = (text: string) => /^[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]*$/u.test(text);
