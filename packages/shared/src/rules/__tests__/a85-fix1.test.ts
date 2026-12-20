/* A8.5 fix round 1: video on the shared still system (honest labels and gate lines per design kind), bolder type,
   no two half products on screen, a pop wall in harmony with the product, designed brand cards, and a business profile
   that says "unknown" instead of guessing. */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import { businessInfo } from "../look-params";
import { CARD_DESIGN, LOOKS, popHarmony, popPalette, priceTier, typeViolations, type LookFamily, type ProductLookFacts } from "../looks";
import { STYLE_RULES } from "../look-params";
import { cameraMove, plateProduct, matchedMove, productTransition, relitDesign, videoDesigns, videoGateChecks, videoLabel, videoZones, DEFAULT_SAFE, type VideoOutput } from "../video";

const platforms = registry.enabled().map((p) => p.id);
const P = (o: Partial<ProductLookFacts> & { hex: string }): ProductLookFacts => ({ colours: [{ hex: o.hex, share: 0.7 }, { hex: "#808080", share: 0.3 }], lightness: 0.5, saturation: 0.3, shine: 0.02, aspect: 1, view: "eye", texture: 0.06, fill: 0.75, size: 0.3, ...o });

describe("video design kinds: the label and the gate say what the video shows", () => {
  const v = (o: Partial<VideoOutput> = {}) => ({ kind: "scene" as const, check: { status: "pass" as const, mean: 3, p99: 9, pixels: 100, frames: 4, note: "" }, seconds: 15, width: 1080, height: 1920, bytes: 4e6, ...o });

  it("maps plate presentations to design kinds once each, unknown ones to the full photo", () => {
    expect(videoDesigns(["studio", "studio", null, "closeup", "on_model"])).toEqual(["studio", "closeup", "full_photo"]);
    expect(relitDesign(["closeup", "full_photo"])).toBe(false);
    expect(relitDesign(["flat_lay"])).toBe(true);
  });

  it("a relit cut-out is 'Same product as your photo'; a crop or the whole photo is 'Your own photo'", () => {
    const relit = videoGateChecks(v({ designs: ["studio"] }), platforms[0]);
    expect(relit[0]).toMatchObject({ label: "Same product as your photo", status: "pass" });
    expect(relit[0].note).toMatch(/relit/i);
    expect(relit[0].note).toMatch(/4 video frames/);
    const photo = videoGateChecks(v({ kind: "framed", designs: ["full_photo"] }), platforms[0]);
    expect(photo[0]).toMatchObject({ label: "Your own photo", status: "pass" });
    expect(photo[0].note).not.toMatch(/relit|cut out/i);
    const failed = videoGateChecks(v({ designs: ["lifestyle"], check: { status: "fail", mean: 40, p99: 120, pixels: 100, frames: 4, note: "" } }), platforms[0]);
    expect(failed[0]).toMatchObject({ label: "Same product as your photo", status: "fail" });
    // a video from before the fix (no designs) keeps its old line
    expect(videoGateChecks(v(), platforms[0])[0].label).toBe("Product photo is unchanged");
  });

  it("the label names each design kind and never says 'framed' for a full photo", () => {
    const studio = videoLabel({ kind: "scene", fallback: null, track: null, designs: ["studio"] });
    expect(studio).toMatch(/cut out/i);
    expect(studio).toMatch(/light and shine/);
    expect(studio).toMatch(/camera moves/);
    const photo = videoLabel({ kind: "framed", fallback: null, track: null, designs: ["full_photo"] });
    expect(photo).not.toMatch(/framed|cut out|light and shine/i);
    const both = videoLabel({ kind: "scene", fallback: null, track: null, designs: ["studio", "closeup"] });
    expect(both.length).toBeGreaterThan(studio.length);
    // brand cards keep their own sentence
    expect(videoLabel({ kind: "card", fallback: null, track: null, designs: [] })).toMatch(/cards/);
  });
});

describe("headlines: bold enough, never thin", () => {
  it("every style's type passes the weight and tracking floor", () => {
    for (const [family, rules] of Object.entries(STYLE_RULES)) for (const t of rules.types) expect(typeViolations(t), `${family} ${t.display.font}`).toEqual([]);
    for (const family of Object.keys(LOOKS) as LookFamily[]) expect(typeViolations(LOOKS[family].type), family).toEqual([]);
  });
});

describe("transitions: never two half products on screen", () => {
  it("a slide between two product scenes becomes a dissolve; a card may still slide", () => {
    expect(productTransition("slide", true, true)).toBe("fade");
    expect(productTransition("slide", false, true)).toBe("slide");
    expect(productTransition("zoom", true, true)).toBe("zoom");
  });

  it("a dissolve on the same plate starts where the last camera ended", () => {
    const zones = videoZones(DEFAULT_SAFE);
    const a = cameraMove("push_in", plateProduct(zones), zones, 1);
    const b = cameraMove("pan_left", plateProduct(zones), zones, 1);
    const m = matchedMove(a, b);
    expect(m[0]).toEqual(a[1]);
    expect(m[1]).toEqual(b[1]);
  });
});

describe("bold pop: the wall in harmony with the product", () => {
  it("a dark product gets a light, calm wall; no style breaks its own harmony rules", () => {
    for (const hex of ["#141414", "#1d2a44", "#3a1f12"]) {
      const dark = P({ hex, lightness: 0.12, saturation: 0.2 });
      for (let v = 0; v < 3; v++) {
        const pl = popPalette(dark, "#e4572e", v);
        expect(popHarmony(pl, dark), `${hex} v${v}`).toEqual([]);
      }
    }
    const coral = P({ hex: "#e86a4a", lightness: 0.6, saturation: 0.7 });
    expect(popHarmony(popPalette(coral, "#2a6fdb", 0), coral)).toEqual([]);
  });
});

describe("brand cards are designed per look", () => {
  it("every look has a card design with a shape and its alignment", () => {
    for (const f of Object.keys(LOOKS) as LookFamily[]) {
      expect(CARD_DESIGN[f], f).toBeTruthy();
      expect(["centre", "left"]).toContain(CARD_DESIGN[f].align);
    }
    expect(new Set(Object.values(CARD_DESIGN).map((c) => c.shape)).size).toBeGreaterThan(4);
  });
});

describe("business profile: 'unknown' instead of a guess", () => {
  it("a price tier needs a price and three priced products", () => {
    expect(priceTier(null, [10, 20, 30])).toBe("unknown");
    expect(priceTier(20, [20])).toBe("unknown");
    expect(priceTier(90, [10, 20, 30, 90])).toBe("high");
  });

  it("no tone, no category 'other', no audience from nothing", () => {
    const b = businessInfo({ price: null, shopPrices: [], tone: "  ", category: "other" });
    expect(b).toEqual({ priceTier: "unknown", tone: null, audience: null, category: null });
    expect(businessInfo({ price: 30, shopPrices: [10, 30, 50], tone: "warm", category: "beauty" }).category).toBe("beauty");
  });
});
