/* The brand colour theme: one editable base value → brand-50 … brand-900 and what is readable on them (design-system
   §1.1). The default is the brand's own primary (packages/shared/src/brand.ts) with a hand-tuned scale; any other base
   uses the fixed white/black mixing rule. Light pages fill with step 500, dark pages with step 300 (globals.css). */
import { BRAND } from "@contentbee/shared/brand";

export const DEFAULT_BASE: string = BRAND.colors.primary;

export const BRAND_PRESETS: ReadonlyArray<{ name: string; base: string }> = [
  { name: "Harbour Teal", base: DEFAULT_BASE },
  { name: "Berry", base: "#C8336E" },
  { name: "Indigo", base: "#5650D8" },
  { name: "Lagoon", base: "#187BA0" },
];

export const BRAND_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
export type BrandStep = (typeof BRAND_STEPS)[number];
export type BrandScale = Record<BrandStep, string>;

/** The same values as :root in globals.css. 400 is the logo's second leaf, 300 the primary on dark pages. */
const DEFAULT_SCALE: BrandScale = {
  50: "#E9F4F3", 100: "#D3EAE7", 200: "#A5D8D2", 300: BRAND.colors.dark.primary, 400: "#17A3A0",
  500: DEFAULT_BASE, 600: "#0B5757", 700: "#094646", 800: "#073636", 900: "#052626",
};

/** Mix rule per step: [target, amount]. */
const MIX: Record<BrandStep, [string, number]> = {
  50: ["#FFFFFF", 0.92], 100: ["#FFFFFF", 0.78], 200: ["#FFFFFF", 0.58], 300: ["#FFFFFF", 0.36], 400: ["#FFFFFF", 0.16],
  500: ["#FFFFFF", 0], 600: ["#000000", 0.15], 700: ["#000000", 0.33], 800: ["#000000", 0.52], 900: ["#000000", 0.7],
};

export const INK: string = BRAND.colors.ink;
export const WHITE = "#FFFFFF";

/** Status hues a brand colour must stay away from (danger, ember, leaf, sky, AI violet). */
const STATUS_HUES: ReadonlyArray<[string, number]> = [
  ["danger red", 0], ["ember orange", 26], ["leaf green", 146], ["sky blue", 213], ["AI violet", 252],
];
export const MIN_HUE_DISTANCE = 9;
export const MIN_CONTRAST = 4.5;

export function normalizeHex(input: string): string {
  let h = input.trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`Not a hex colour: ${input}`);
  return "#" + h.toUpperCase();
}

export function isHex(input: string): boolean {
  try {
    normalizeHex(input);
    return true;
  } catch {
    return false;
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(normalizeHex(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(rgb: number[]): string {
  return "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
}

export function mix(a: string, b: string, t: number): string {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
}

function luminance(hex: string): number {
  const c = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function hue(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  if (!d) return 0;
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

export function brandScale(base: string): BrandScale {
  const b = normalizeHex(base);
  if (b === DEFAULT_BASE) return { ...DEFAULT_SCALE };
  const out = {} as BrandScale;
  for (const step of BRAND_STEPS) {
    const [target, t] = MIX[step];
    out[step] = t === 0 ? b : mix(b, target, t);
  }
  return out;
}

/** Ink or white, whichever contrasts more with a fill. */
export function brandOn(fill: string): string {
  const b = normalizeHex(fill);
  return contrast(b, INK) >= contrast(b, WHITE) ? INK : WHITE;
}

/** The brand-coloured text of light pages: the lightest step that reads on the brand tint (the hardest background it
 *  sits on), so a light brand colour gets a darker text and a dark one keeps its own look. */
export function brandTextStep(scale: BrandScale): BrandStep {
  return ([600, 700, 800] as const).find((step) => contrast(scale[step], scale[100]) >= MIN_CONTRAST) ?? 900;
}

export type BrandCheck = { on: string; contrast: number; warnings: string[] };

/** Guard rails: brand-on on brand-500 ≥ 4.5:1, and the hue more than 9° from every status hue. */
export function checkBrand(base: string): BrandCheck {
  const b = normalizeHex(base);
  const on = brandOn(b);
  const ratio = contrast(b, on);
  const warnings: string[] = [];
  if (ratio < MIN_CONTRAST) warnings.push(`Button text contrast ${ratio.toFixed(1)}:1 (needs ${MIN_CONTRAST})`);
  const H = hue(b);
  for (const [name, sh] of STATUS_HUES) {
    const d = Math.min(Math.abs(H - sh), 360 - Math.abs(H - sh));
    if (d < MIN_HUE_DISTANCE) warnings.push(`Close to the ${name} status colour`);
  }
  return { on, contrast: ratio, warnings };
}

/** CSS custom properties for a base colour, ready to set on :root. */
export function brandCssVars(base: string): Record<string, string> {
  const scale = brandScale(base);
  const vars: Record<string, string> = {
    "--brand-base": scale[500], "--brand-on-light": brandOn(scale[500]), "--brand-on-dark": brandOn(scale[300]), "--brand-text-light": scale[brandTextStep(scale)],
  };
  for (const step of BRAND_STEPS) vars[`--brand-${step}`] = scale[step];
  return vars;
}

export function applyBrand(base: string, el: HTMLElement = document.documentElement): void {
  const vars = brandCssVars(base);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
}

export const BRAND_STORAGE_KEY = "cb:brand";

/** Inline script for <head>: applies a saved brand colour before first paint (no flash of the default). */
export function brandBootScript(): string {
  const J = JSON.stringify;
  return `(function(){try{var b=JSON.parse(localStorage.getItem(${J(BRAND_STORAGE_KEY)})||"null");if(!b||!/^#[0-9A-Fa-f]{6}$/.test(b))return;
var h=function(x){var n=parseInt(x.slice(1),16);return[n>>16&255,n>>8&255,n&255]};
var hx=function(r){return"#"+r.map(function(v){return Math.round(Math.max(0,Math.min(255,v))).toString(16).padStart(2,"0")}).join("").toUpperCase()};
var m=function(a,c,t){var A=h(a),C=h(c);return hx(A.map(function(v,i){return v+(C[i]-v)*t}))};
var L=function(x){var c=h(x).map(function(v){v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)});return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]};
var C=function(a,c){var x=L(a),y=L(c);return(Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
var on=function(x){return C(x,${J(INK)})>=C(x,${J(WHITE)})?${J(INK)}:${J(WHITE)}};
var M=${J(MIX)},S=${J(DEFAULT_SCALE)},s=document.documentElement.style,u=b.toUpperCase(),o={};
Object.keys(M).forEach(function(k){o[k]=u===${J(DEFAULT_BASE)}?S[k]:(M[k][1]===0?u:m(u,M[k][0],M[k][1]));s.setProperty("--brand-"+k,o[k])});
s.setProperty("--brand-base",u);s.setProperty("--brand-on-light",on(o[500]));s.setProperty("--brand-on-dark",on(o[300]));
s.setProperty("--brand-text-light",o[[600,700,800].find(function(k){return C(o[k],o[100])>=${MIN_CONTRAST}})||900]);}catch(e){}})();`;
}
