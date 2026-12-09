import { describe, expect, it } from "vitest";
import { languages } from "../languages";
import { markets } from "../registry";

describe("market packs and languages", () => {
  it("ships the Global pack enabled and local packs as coming soon", () => {
    expect(markets.enabled().map((p) => p.id)).toEqual(["global"]);
    expect(markets.default().id).toBe("global");
    expect(markets.list().filter((p) => p.status === "coming_soon").map((p) => p.id)).toEqual(["bd", "in", "gulf"]);
  });

  it("offers only caption languages from enabled packs", () => {
    const codes = markets.captionLanguagesFor(["global", "bd"]).map((l) => l.code);
    expect(codes).toContain("en");
    expect(codes).not.toContain("bn");
  });

  it("has English as the interface language", () => {
    expect(languages.uiLanguages().map((l) => l.code)).toEqual(["en"]);
    expect(languages.get("es").native).toBe("Español");
  });
});
