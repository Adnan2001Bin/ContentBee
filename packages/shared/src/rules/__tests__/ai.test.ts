/* AI rules (A1): cap periods in the workspace's own time zone, notice levels, plain-words messages, and the checks
   code applies to what the AI reads from a product photo. */
import { describe, expect, it } from "vitest";
import { capMessage, capPeriods, cleanPhotoReading, formatAiCost, noticeLevel, noticeText, shapeFor } from "../ai";

describe("cap periods", () => {
  it("the day and month are the workspace's own; the global month is UTC", () => {
    // 23:30 UTC on 31 March is already 1 April in Dhaka (UTC+6) and still 31 March in New York.
    const at = new Date("2026-03-31T23:30:00Z");
    const dhaka = capPeriods(at, "Asia/Dhaka");
    expect(dhaka).toMatchObject({ dayKey: "2026-04-01", monthKey: "2026-04", globalPeriod: "2026-03" });
    expect(dhaka.monthStart.toISOString()).toBe("2026-03-31T18:00:00.000Z");
    const ny = capPeriods(at, "America/New_York");
    expect(ny).toMatchObject({ dayKey: "2026-03-31", monthKey: "2026-03" });
    expect(capPeriods(at, null).dayKey).toBe("2026-03-31");
  });
});

describe("notices and messages", () => {
  it("80% and 100% levels; a zero cap is always reached", () => {
    expect(noticeLevel(7_900_000, 10_000_000)).toBeNull();
    expect(noticeLevel(8_000_000, 10_000_000)).toBe(80);
    expect(noticeLevel(10_000_000, 10_000_000)).toBe(100);
    expect(noticeLevel(0, 0)).toBe(100);
  });
  it("plain words per scope", () => {
    expect(capMessage("month")).toMatch(/This month's AI budget/);
    expect(capMessage("day")).toMatch(/Today's AI budget/);
    expect(capMessage("global")).toMatch(/paused/);
    expect(noticeText("month", 80)).toMatch(/80%/);
    expect(noticeText("day", 100)).toMatch(/approved posts still publish/);
  });
  it("costs show in dollars with the workspace's locale", () => {
    expect(formatAiCost(1_240_000, "en-US")).toBe("$1.24");
    expect(formatAiCost(1_500, "en-US")).toBe("$0.0015");
  });
});

describe("photo readings: code decides", () => {
  const base = { name: "Shirt", category: "Top", type: "Shirt", colorHex: "#abc", colorName: "Blue", material: null, description: "A shirt.", tags: ["shirt"] };
  it("removes price-like text in any common currency", () => {
    for (const p of ["$25", "€19.99", "£5", "৳1,200", "₹499", "25 USD", "1200 taka"]) {
      const r = cleanPhotoReading({ ...base, name: `Shirt ${p}`, description: `Now ${p} only.` });
      expect(r.name, p).toBe("Shirt");
      expect(r.description, p).not.toMatch(/\d/);
    }
  });
  it("a short hex colour is expanded; a bad one falls back", () => {
    expect(cleanPhotoReading(base).colorHex).toBe("#AABBCC");
    expect(cleanPhotoReading({ ...base, colorHex: "blue" }, "#123456").colorHex).toBe("#123456");
  });
  it("material is only ever a guess", () => {
    expect(cleanPhotoReading({ ...base, material: "Possibly cotton" }).material).toBe("Possibly cotton");
    expect(cleanPhotoReading({ ...base, material: "  " }).material).toBeNull();
  });
  it("shapes come from the type or the category", () => {
    expect(shapeFor("Midi dress", "")).toBe("dress");
    expect(shapeFor("Thing", "Bags")).toBe("bag");
    expect(shapeFor("Lamp", "Home")).toBe("other");
  });
});
