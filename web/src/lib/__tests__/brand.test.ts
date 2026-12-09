import { describe, expect, it } from "vitest";
import { applyBrand, BRAND_PRESETS, brandScale, checkBrand, contrast, HONEY, isHex, normalizeHex } from "../brand";

describe("brand colour theme", () => {
  it("normalises hex input", () => {
    expect(normalizeHex("f5a300")).toBe("#F5A300");
    expect(normalizeHex("#abc")).toBe("#AABBCC");
    expect(isHex("#12345")).toBe(false);
  });

  it("builds a 10-step scale from one base colour", () => {
    const s = brandScale(HONEY);
    expect(Object.keys(s)).toHaveLength(10);
    expect(s[500].toUpperCase()).toBe(HONEY);
  });

  it("passes the guard rails for honey and every preset", () => {
    for (const p of [{ name: "Honey", base: HONEY }, ...BRAND_PRESETS]) {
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

  it("writes the brand variables onto an element", () => {
    const el = document.createElement("div");
    applyBrand("#5650D8", el);
    expect(el.style.getPropertyValue("--brand-500")).toBe("#5650D8");
  });
});
