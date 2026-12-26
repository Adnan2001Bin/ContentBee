import { beforeEach, describe, expect, it } from "vitest";
import { BRAND } from "@contentbee/shared/brand";
import { applyBrand, BRAND_PRESETS, BRAND_STORAGE_KEY, brandBootScript, brandCssVars, brandOn, brandScale, brandTextStep, checkBrand, contrast, DEFAULT_BASE, INK, isHex, normalizeHex, WHITE } from "../brand";

describe("brand colour theme", () => {
  it("normalises hex input", () => {
    expect(normalizeHex("0e6b6b")).toBe("#0E6B6B");
    expect(normalizeHex("#abc")).toBe("#AABBCC");
    expect(isHex("#12345")).toBe(false);
  });

  it("starts from the brand's own primary, and builds a 10-step scale from one base colour", () => {
    expect(DEFAULT_BASE).toBe(BRAND.colors.primary);
    const s = brandScale(DEFAULT_BASE);
    expect(Object.keys(s)).toHaveLength(10);
    expect(s[500].toUpperCase()).toBe(DEFAULT_BASE);
    expect(s[300]).toBe(BRAND.colors.dark.primary);
    expect(Object.keys(brandScale("#5650D8"))).toHaveLength(10);
  });

  it("passes the guard rails for the default and every preset", () => {
    expect(BRAND_PRESETS[0].base).toBe(DEFAULT_BASE);
    for (const p of BRAND_PRESETS) {
      const c = checkBrand(p.base);
      expect(c.contrast, p.name).toBeGreaterThanOrEqual(4.5);
      expect(c.warnings, p.name).toEqual([]);
    }
  });

  it("warns when a custom colour is too close to a status colour", () => {
    expect(checkBrand("#E5484D").warnings.join(" ")).toMatch(/Close to/);
  });

  it("measures contrast", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 0);
  });

  it("puts white on a dark fill and ink on a light one", () => {
    expect(brandOn(DEFAULT_BASE)).toBe(WHITE);
    expect(brandOn(BRAND.colors.dark.primary)).toBe(INK);
  });

  it("a light brand colour gets darker words, so they still read on its tint", () => {
    expect(brandTextStep(brandScale(DEFAULT_BASE))).toBe(600);
    const light = brandScale("#F2C200");
    expect(brandTextStep(light)).toBeGreaterThan(600);
    expect(contrast(light[brandTextStep(light)], light[100])).toBeGreaterThanOrEqual(4.5);
  });

  it("writes the brand variables onto an element", () => {
    const el = document.createElement("div");
    applyBrand("#5650D8", el);
    expect(el.style.getPropertyValue("--brand-500")).toBe("#5650D8");
    expect(el.style.getPropertyValue("--brand-on-light")).toBe(WHITE);
  });

  describe("before the first paint", () => {
    const style = document.documentElement.style;
    beforeEach(() => { style.cssText = ""; localStorage.clear(); });
    const boot = () => new Function(brandBootScript())();

    it("does nothing without a saved colour", () => {
      boot();
      expect(style.cssText).toBe("");
    });

    it("paints a saved colour exactly as the module does later", () => {
      for (const base of [...BRAND_PRESETS.map((p) => p.base), "#F2C200"]) {
        style.cssText = "";
        localStorage.setItem(BRAND_STORAGE_KEY, JSON.stringify(base));
        boot();
        for (const [k, v] of Object.entries(brandCssVars(base))) expect(style.getPropertyValue(k), `${base} ${k}`).toBe(v);
      }
    });
  });
});
