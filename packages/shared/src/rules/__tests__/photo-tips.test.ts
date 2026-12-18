/* (A8 re-test 3) The photo upload tip comes from the language registry: every language there has it, and a language
   without it (or a regional tag) falls back sensibly. */
import { describe, expect, it } from "vitest";
import { allLanguageFacts } from "../../markets/language-facts";
import { languages } from "../../markets/languages";
import { photoTipsFor } from "../photo-tips";

describe("photo tips", () => {
  it("every language in the facts registry has a title and the four tips", () => {
    for (const f of allLanguageFacts()) {
      expect(f.photoTips?.title.trim(), f.sizes).toBeTruthy();
      expect(f.photoTips?.items, f.sizes).toHaveLength(4);
      for (const t of f.photoTips!.items) expect(t.trim()).toBeTruthy();
    }
  });

  it("every interface and caption language gets tips in its own words", () => {
    for (const l of [...languages.uiLanguages(), ...languages.captionLanguages()]) {
      if (languages.facts(l.code)?.photoTips) expect(photoTipsFor(l.code)).toBe(languages.facts(l.code)!.photoTips);
    }
    expect(photoTipsFor("es")).not.toEqual(photoTipsFor("en"));
  });

  it("falls back: a regional tag reads its base language, an unknown or missing language reads English", () => {
    expect(photoTipsFor("pt-BR")).toBe(photoTipsFor("pt"));
    expect(photoTipsFor("xx")).toBe(photoTipsFor("en"));
    expect(photoTipsFor(undefined)).toBe(photoTipsFor("en"));
    expect(photoTipsFor("en").items.join(" ")).toMatch(/plain background.*eye level.*light.*other brands/i);
  });
});
