/* Brand palette rules for onboarding: colour roles, contrast, logo colour extraction and the preview colours.
   Pure functions, shared by the brand step, the live preview and their tests. */
import { BRAND } from "../brand";

export type ColorRole = "primary" | "secondary" | "accent" | "background" | "text";
export type BrandColor = { hex: string; role: ColorRole; name?: string };

export const ROLES: ColorRole[] = ["primary", "secondary", "accent", "background", "text"];
export const ROLE_LABEL: Record<ColorRole, string> = { primary: "Primary", secondary: "Secondary", accent: "Accent", background: "Background", text: "Text" };
export const ROLE_HINT: Record<ColorRole, string> = {
  primary: "Buttons, price tags and highlights",
  secondary: "Shapes and second highlights",
  accent: "Badges and small details",
  background: "Behind text on your images",
  text: "Headlines and body text",
};
export const MAX_PALETTE = 6;

/** "#abc", "abc", "#AABBCC" → "#AABBCC"; anything else → null. */
export function normalizeHex(raw: string): string | null {
  const v = raw.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(v)) return `#${v.split("").map((c) => c + c).join("")}`.toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(v)) return `#${v}`.toUpperCase();
  return null;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = normalizeHex(hex) ?? "#000000";
  return [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)) as [number, number, number];
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export const INK = "#17161C";
export const WHITE = "#FFFFFF";
/** Near-black or white, whichever reads better on this colour. */
export const readableOn = (bg: string) => (contrast(bg, INK) >= contrast(bg, WHITE) ? INK : WHITE);

/** Mixes a colour with white (amount 0 → the colour, 1 → white). */
export function tint(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount);
}

/** Perceptual distance (OKLab × 100). Under ~4 looks like the same colour. */
export function distance(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r, g, b2] = hexToRgb(hex).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b2);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b2);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b2);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [x, y] = [lab(a), lab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) * 100;
}

export const SAME_COLOR = 4;
export const hasColor = (palette: BrandColor[], hex: string, ignore = -1) => palette.some((c, i) => i !== ignore && distance(c.hex, hex) < SAME_COLOR);

/** The role a new colour gets: the first free role that suits how light or dark it is. */
export function suggestRole(palette: BrandColor[], hex: string): ColorRole {
  const used = new Set(palette.map((c) => c.role));
  const l = luminance(hex);
  if (!used.has("primary")) return "primary";
  if (l > 0.8 && !used.has("background")) return "background";
  if (l < 0.03 && !used.has("text")) return "text";
  if (!used.has("secondary")) return "secondary";
  return "accent";
}

/** Gives a list of colours roles, in order (the first is the primary). */
export function assignRoles(hexes: string[]): BrandColor[] {
  const out: BrandColor[] = [];
  for (const h of hexes) {
    const hex = normalizeHex(h);
    if (!hex || hasColor(out, hex) || out.length >= MAX_PALETTE) continue;
    out.push({ hex, role: suggestRole(out, hex) });
  }
  return out;
}

/** "Accent", or "Accent 2" when there is more than one. */
export function colorLabel(palette: BrandColor[], i: number): string {
  const c = palette[i];
  if (c.name?.trim()) return c.name.trim();
  const same = palette.filter((x) => x.role === c.role && !x.name?.trim());
  const n = same.indexOf(c);
  return same.length > 1 && n > 0 ? `${ROLE_LABEL[c.role]} ${n + 1}` : ROLE_LABEL[c.role];
}

/** Makes one colour the primary; the old primary becomes secondary (or accent if secondary is taken). */
export function withPrimary(palette: BrandColor[], i: number): BrandColor[] {
  const hasSecondary = palette.some((c, j) => j !== i && c.role === "secondary");
  return palette.map((c, j) => (j === i ? { ...c, role: "primary" } : c.role === "primary" ? { ...c, role: hasSecondary ? "accent" : "secondary" } : c));
}

/** Primary first, then the rest in the order they were added. */
export const primaryOf = (palette: BrandColor[]) => palette.find((c) => c.role === "primary") ?? palette[0];

/** Why a colour can't be saved at position i (−1 for a new one), or null. */
export function colorError(palette: BrandColor[], raw: string, i = -1): string | null {
  const hex = normalizeHex(raw);
  if (!hex) return "Type a HEX value like #C2477A.";
  if (hasColor(palette, hex, i)) return "That colour is already in your palette.";
  if (i < 0 && palette.length >= MAX_PALETTE) return `Up to ${MAX_PALETTE} colours.`;
  return null;
}

export type PreviewColors = {
  bg: string;
  text: string;
  muted: string;
  primary: string;
  onPrimary: string;
  accent: string;
  onAccent: string;
  /** Plain-language notes when a colour had to be adjusted to stay readable. */
  notes: string[];
};

/** The colours a generated graphic uses, adjusted so text stays readable (4.5:1, buttons 3:1 at large size). */
export function previewColors(palette: BrandColor[]): PreviewColors {
  const find = (r: ColorRole) => palette.find((c) => c.role === r)?.hex;
  const primary = primaryOf(palette)?.hex ?? "#E8B23A";
  const bg = find("background") ?? tint(primary, 0.9);
  const notes: string[] = [];
  let text = find("text") ?? INK;
  if (contrast(text, bg) < 4.5) {
    if (find("text")) notes.push(`Your Text colour is hard to read on your Background colour, so ${BRAND.name} uses a readable one instead.`);
    text = readableOn(bg);
  }
  const accent = find("accent") ?? find("secondary") ?? primary;
  return { bg, text, muted: text, primary, onPrimary: readableOn(primary), accent, onAccent: readableOn(accent), notes };
}

/** Dominant colours in RGBA pixels (from a small canvas), most common first. Transparent and near-identical pixels are merged. */
export function extractColors(px: ArrayLike<number>, max = 5): string[] {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const cur = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    buckets.set(key, { n: cur.n + 1, r: cur.r + r, g: cur.g + g, b: cur.b + b });
  }
  // colours that cover only a sliver of the logo are edges or noise, not brand colours
  const total = [...buckets.values()].reduce((n, c) => n + c.n, 0);
  const ranked = [...buckets.values()].filter((c) => c.n >= Math.max(2, total * 0.03)).sort((a, b) => b.n - a.n).map((c) => rgbToHex(c.r / c.n, c.g / c.n, c.b / c.n));
  const out: string[] = [];
  for (const hex of ranked) {
    if (out.some((o) => distance(o, hex) < 12)) continue;
    out.push(hex);
    if (out.length >= max) break;
  }
  return out;
}

/** True when some pixels are see-through. */
export function hasTransparency(px: ArrayLike<number>): boolean {
  for (let i = 3; i < px.length; i += 4) if (px[i] < 250) return true;
  return false;
}
