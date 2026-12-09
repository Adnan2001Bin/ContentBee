/* Brand colour: one editable base value → brand-50 … brand-900 + brand-on (design-system §1.1).
   The honey scale is hand-tuned; any other base uses the fixed white/black mixing rule. */

export const HONEY = "#F5A300";

export const BRAND_PRESETS: ReadonlyArray<{ name: string; base: string }> = [
  { name: "Honey", base: HONEY },
  { name: "Berry", base: "#C8336E" },
  { name: "Indigo", base: "#5650D8" },
  { name: "Lagoon", base: "#1E8FB8" },
];

export const BRAND_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
export type BrandStep = (typeof BRAND_STEPS)[number];
export type BrandScale = Record<BrandStep, string>;

const HONEY_SCALE: BrandScale = {
  50: "#FFF8E6", 100: "#FFEDBF", 200: "#FFDD85", 300: "#FFC94A", 400: "#FFB71F",
  500: "#F5A300", 600: "#D48A00", 700: "#A86A00", 800: "#7A4D00", 900: "#4D3000",
};

/** Mix rule per step: [target, amount]. */
const MIX: Record<BrandStep, [string, number]> = {
  50: ["#FFFFFF", 0.92], 100: ["#FFFFFF", 0.78], 200: ["#FFFFFF", 0.58], 300: ["#FFFFFF", 0.36], 400: ["#FFFFFF", 0.16],
  500: ["#FFFFFF", 0], 600: ["#000000", 0.15], 700: ["#000000", 0.33], 800: ["#000000", 0.52], 900: ["#000000", 0.7],
};

export const INK = "#1A1712";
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
  if (b === HONEY) return { ...HONEY_SCALE };
  const out = {} as BrandScale;
  for (const step of BRAND_STEPS) {
    const [target, t] = MIX[step];
    out[step] = t === 0 ? b : mix(b, target, t);
  }
  return out;
}

/** Ink or white, whichever contrasts more with the base. */
export function brandOn(base: string): string {
  const b = normalizeHex(base);
  return contrast(b, INK) >= contrast(b, WHITE) ? INK : WHITE;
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
  const vars: Record<string, string> = { "--brand-base": scale[500], "--brand-on": brandOn(scale[500]) };
  for (const step of BRAND_STEPS) vars[`--brand-${step}`] = scale[step];
  return vars;
}

export function applyBrand(base: string, el: HTMLElement = document.documentElement): void {
  const vars = brandCssVars(base);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
}

export const BRAND_STORAGE_KEY = "cb:brand";

/** Inline script for <head>: applies a saved brand colour before first paint (no flash of honey). */
export function brandBootScript(): string {
  const fn = `(function(){try{var b=JSON.parse(localStorage.getItem(${JSON.stringify(BRAND_STORAGE_KEY)})||"null");if(!b||!/^#[0-9A-Fa-f]{6}$/.test(b))return;
var h=function(x){var n=parseInt(x.slice(1),16);return[n>>16&255,n>>8&255,n&255]};
var hx=function(r){return"#"+r.map(function(v){return Math.round(Math.max(0,Math.min(255,v))).toString(16).padStart(2,"0")}).join("").toUpperCase()};
var m=function(a,c,t){var A=h(a),C=h(c);return hx(A.map(function(v,i){return v+(C[i]-v)*t}))};
var M=${JSON.stringify(MIX)},H=${JSON.stringify(HONEY_SCALE)},s=document.documentElement.style,u=b.toUpperCase();
var L=function(x){var c=h(x).map(function(v){v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)});return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]};
var C=function(a,c){var x=L(a),y=L(c);return(Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
Object.keys(M).forEach(function(k){var v=u===${JSON.stringify(HONEY)}?H[k]:(M[k][1]===0?u:m(u,M[k][0],M[k][1]));s.setProperty("--brand-"+k,v)});
s.setProperty("--brand-base",u);s.setProperty("--brand-on",C(u,${JSON.stringify(INK)})>=C(u,${JSON.stringify(WHITE)})?${JSON.stringify(INK)}:${JSON.stringify(WHITE)});}catch(e){}})();`;
  return fn;
}
