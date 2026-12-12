import { describe, expect, it } from "vitest";
import {
  assignRoles, colorError, colorLabel, contrast, extractColors, hasTransparency, normalizeHex, previewColors, readableOn, suggestRole, withPrimary, type BrandColor,
} from "../brand-colors";

const kit = ["#B5487A", "#F8E6EE", "#2B2A33", "#D9A441"];

describe("brand colours", () => {
  it("normalises HEX values", () => {
    expect(normalizeHex("c2477a")).toBe("#C2477A");
    expect(normalizeHex("#abc")).toBe("#AABBCC");
    expect(normalizeHex("#12345")).toBeNull();
    expect(normalizeHex("red")).toBeNull();
  });

  it("gives logo colours sensible roles, one primary", () => {
    const p = assignRoles(kit);
    expect(p.map((c) => c.role)).toEqual(["primary", "background", "text", "secondary"]);
    expect(p.filter((c) => c.role === "primary")).toHaveLength(1);
  });

  it("drops duplicates and near-duplicates", () => {
    expect(assignRoles(["#B5487A", "#b5487a", "#B6497B", "#2B2A33"])).toHaveLength(2);
    expect(colorError(assignRoles(kit), "#B5487A")).toMatch(/already/);
    expect(colorError(assignRoles(kit), "#B5487A", 0)).toBeNull();
    expect(colorError(assignRoles(kit), "#zzz")).toMatch(/HEX/);
  });

  it("keeps only one primary when another colour becomes primary", () => {
    const p = withPrimary(assignRoles(kit), 2);
    expect(p.filter((c) => c.role === "primary").map((c) => c.hex)).toEqual(["#2B2A33"]);
    expect(p[0].role).toBe("accent"); // secondary was taken
  });

  it("numbers repeated roles", () => {
    const p: BrandColor[] = [{ hex: "#111111", role: "primary" }, { hex: "#E8B23A", role: "accent" }, { hex: "#11837B", role: "accent" }];
    expect([colorLabel(p, 1), colorLabel(p, 2)]).toEqual(["Accent", "Accent 2"]);
    expect(colorLabel([{ hex: "#111111", role: "primary", name: "Berry" }], 0)).toBe("Berry");
    expect(suggestRole(p, "#FAFAFA")).toBe("background");
  });

  it("keeps preview text readable", () => {
    const ok = previewColors(assignRoles(kit));
    expect(contrast(ok.text, ok.bg)).toBeGreaterThanOrEqual(4.5);
    expect(ok.notes).toEqual([]);
    const bad = previewColors([{ hex: "#E8B23A", role: "primary" }, { hex: "#FFFFFF", role: "background" }, { hex: "#F0F0F0", role: "text" }]);
    expect(contrast(bad.text, bad.bg)).toBeGreaterThanOrEqual(4.5);
    expect(bad.notes).toHaveLength(1);
    expect(readableOn("#FFFFFF")).not.toBe("#FFFFFF");
  });

  it("finds the main colours of a logo and ignores transparent pixels", () => {
    const px: number[] = [];
    const put = (n: number, r: number, g: number, b: number, a = 255) => { for (let i = 0; i < n; i++) px.push(r, g, b, a); };
    put(60, 194, 71, 122);
    put(30, 255, 255, 255);
    put(10, 196, 72, 120); // same pink
    put(80, 0, 0, 0, 0); // transparent
    put(1, 20, 200, 20); // a stray edge pixel
    const out = extractColors(px);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(/^#C[0-9A-F]47/);
    expect(hasTransparency(px)).toBe(true);
    expect(hasTransparency([1, 2, 3, 255])).toBe(false);
  });
});
