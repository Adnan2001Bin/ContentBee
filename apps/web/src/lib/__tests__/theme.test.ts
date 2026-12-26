import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BRAND } from "@contentbee/shared/brand";
import { BRAND_PRESETS, brandCssVars, brandScale, contrast, DEFAULT_BASE } from "../brand";

/* (BR1) The theme as the browser reads it: the tokens of globals.css, resolved for light and dark pages. The brand's
   colours must be the brand config's, and every pair used for words, icons and focus must be readable (WCAG AA). */

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
function tokens(selector: string): Record<string, string> {
  const at = css.search(new RegExp(`(^|\\n)${selector.replace(".", "\\.")} \\{`));
  expect(at, `${selector} in globals.css`).toBeGreaterThanOrEqual(0);
  const block = css.slice(css.indexOf("{", at) + 1, css.indexOf("\n}", at));
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].replace(/\s+/g, " ").trim()]));
}
const root = tokens(":root");
const THEMES = { light: root, dark: { ...root, ...tokens(".dark") } };
type Theme = keyof typeof THEMES;

type Rgba = [number, number, number, number];
const hexRgba = (h: string): Rgba => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1) as Rgba;
/** One colour value: a hex, rgb(r g b / a), var(--x), or color-mix(in srgb, <colour> n%, transparent | <colour>). */
function colour(theme: Theme, value: string): Rgba {
  const v = value.trim();
  if (v === "transparent") return [0, 0, 0, 0];
  if (/^#[0-9a-f]{6}$/i.test(v)) return hexRgba(v);
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref) {
    const next = THEMES[theme][ref[1]];
    if (!next) throw new Error(`${ref[1]} has no value (${theme})`);
    return colour(theme, next);
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: ?\/ ?([\d.]+))?\)$/.exec(v);
  if (rgb) return [+rgb[1], +rgb[2], +rgb[3], rgb[4] == null ? 1 : +rgb[4]];
  const mix = /^color-mix\(in srgb, (.+) ([\d.]+)%, (.+)\)$/.exec(v);
  if (mix) {
    const a = colour(theme, mix[1]), b = colour(theme, mix[3]), p = +mix[2] / 100;
    const alpha = a[3] * p + b[3] * (1 - p);
    return [0, 1, 2].map((i) => (a[i] * a[3] * p + b[i] * b[3] * (1 - p)) / alpha).concat(alpha) as Rgba;
  }
  throw new Error(`Can't read the colour "${v}" (${theme})`);
}
const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgba;
const hex = (c: Rgba) => "#" + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
/** Token on token, with what lies under a see-through background. */
function ratio(theme: Theme, fg: string, bg: string, under = "--surface"): number {
  const back = over(colour(theme, `var(${bg})`), colour(theme, `var(${under})`));
  return contrast(hex(over(colour(theme, `var(${fg})`), back)), hex(back));
}

const SURFACES = ["--paper", "--surface", "--raised", "--sunken"];
const both = (check: (theme: Theme) => void) => (Object.keys(THEMES) as Theme[]).forEach(check);

describe("the theme's tokens", () => {
  it("carry the brand config's colours", () => {
    const hexOf = (theme: Theme, name: string) => hex(colour(theme, `var(${name})`)).toUpperCase();
    const { colors } = BRAND;
    expect({ base: hexOf("light", "--brand-base"), fill: hexOf("light", "--brand"), accent: hexOf("light", "--spark"), ink: hexOf("light", "--ink"), paper: hexOf("light", "--paper") })
      .toEqual({ base: colors.primary, fill: colors.primary, accent: colors.accent, ink: colors.ink, paper: colors.background });
    expect({ fill: hexOf("dark", "--brand"), ink: hexOf("dark", "--ink"), paper: hexOf("dark", "--paper"), accent: hexOf("dark", "--spark"), fixed: hexOf("dark", "--ink-fixed") })
      .toEqual({ fill: colors.dark.primary, ink: colors.dark.ink, paper: colors.dark.background, accent: colors.accent, fixed: colors.ink });
  });

  it("are the same as what the brand colour module writes for the default", () => {
    for (const [name, value] of Object.entries(brandCssVars(DEFAULT_BASE))) expect(root[name]?.toUpperCase(), name).toBe(value.toUpperCase());
  });

  it("words are readable on every surface (4.5:1), light and dark", () => {
    both((t) => {
      for (const s of SURFACES) for (const fg of ["--ink", "--ink-2", "--muted-text", "--brand-text"]) expect(ratio(t, fg, s), `${t}: ${fg} on ${s}`).toBeGreaterThanOrEqual(4.5);
      for (const s of SURFACES) for (const tint of ["--brand-tint", "--brand-tint-2"]) for (const fg of ["--brand-text", "--ink"]) expect(ratio(t, fg, tint, s), `${t}: ${fg} on ${tint} over ${s}`).toBeGreaterThanOrEqual(4.5);
      for (const c of ["spark", "ok", "info", "warn", "danger", "ai", "teal", "slate"]) for (const s of ["--paper", "--surface", "--raised"]) {
        expect(ratio(t, `--${c}-ink`, `--${c}-t`, s), `${t}: ${c} badge over ${s}`).toBeGreaterThanOrEqual(4.5);
        expect(ratio(t, `--${c}-ink`, s), `${t}: ${c} words on ${s}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  });

  it("buttons are readable, also under the pointer, and the accent only ever carries ink", () => {
    both((t) => {
      expect(ratio(t, "--brand-on", "--brand"), `${t}: button`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t, "--brand-on", "--brand-hover"), `${t}: button hover`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t, "--spark-on", "--spark"), `${t}: accent`).toBeGreaterThanOrEqual(4.5);
    });
  });

  it("the focus ring, selected borders and chart marks stand out (3:1)", () => {
    both((t) => {
      for (const s of SURFACES) for (const mark of ["--ring", "--brand-strong", "--brand", "--chart-1"]) expect(ratio(t, mark, s), `${t}: ${mark} on ${s}`).toBeGreaterThanOrEqual(3);
    });
  });

  it("dark words read on the whole dawn gradient", () => {
    const stops = [...(root["--dawn"].match(/var\(--[\w-]+\)|#[0-9a-f]{6}/gi) ?? [])];
    expect(stops.length).toBe(3);
    const ink = hex(colour("light", "var(--ink-fixed)"));
    for (const s of stops) both((t) => {
      const back = colour(t, s);
      expect(contrast(ink, hex(back)), `${t}: ink on ${s}`).toBeGreaterThanOrEqual(4.5);
      // the band's second line is ink at 80%
      const soft = [...hexRgba(ink).slice(0, 3), 0.8] as unknown as Rgba;
      expect(contrast(hex(over(soft, back)), hex(back)), `${t}: softer ink on ${s}`).toBeGreaterThanOrEqual(4.5);
    });
  });
});

describe("another brand colour", () => {
  it("keeps every preset readable on light and dark pages", () => {
    for (const p of BRAND_PRESETS) {
      const s = brandScale(p.base), v = brandCssVars(p.base);
      expect(contrast(v["--brand-on-light"], s[500]), `${p.name}: button, light`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--brand-on-dark"], s[300]), `${p.name}: button, dark`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--brand-text-light"], s[100]), `${p.name}: words on the tint`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s[300], BRAND.colors.dark.background), `${p.name}: words on a dark page`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
