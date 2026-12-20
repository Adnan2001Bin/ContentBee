import { describe, expect, it } from "vitest";
import { cutoutFromMask, photoForCutout, rawRgba } from "@contentbee/media";
import { lookPalette } from "@contentbee/shared/rules/looks";
import { pickSet, stillParams } from "@contentbee/shared/rules/still-design";
import { FakeCutout } from "../providers/cutout";
import { analyseStill } from "../stills";
import { videoPlate } from "../video-design";

/* (A8.5 fix 1) A video's product plates on the shared still system: a relit cut-out on a built set (with its set and
   product layers apart for Remotion) that passes the same-product QA; the owner's photo edge to edge for a close-up,
   a full photo or a cut-out that can't be trusted, the product inside its room. Drawn photos (the owner's test photos
   are git-ignored). No AI. */
const BOTTLE = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="100%" height="100%" fill="#efece6"/><rect x="320" y="220" width="160" height="440" rx="30" fill="#c0603a"/><rect x="380" y="220" width="100" height="440" fill="#8a4428"/><rect x="360" y="150" width="80" height="70" fill="#2a2a2a"/></svg>`;
async function inputs() {
  const photo = (await photoForCutout(Buffer.from(BOTTLE))).jpeg;
  const mask = (await new FakeCutout().cutout(photo)).png;
  const cut = await cutoutFromMask(photo, mask, { serviceRgb: true });
  const an = await analyseStill({ photo, cutout: cut.png, edgesDecided: true, analysis: null, business: { name: "Amber Bottle", category: "beauty", words: "an amber bottle", lang: "en", priceValue: null, shopPrices: [], tone: null } });
  return { photo, cutout: cut.png, an };
}
const PW = 450, PH = 800;
const zone = { x: 140, y: 250, w: 170, h: 330 };
const room = { x: 40, y: 220, w: 370, h: 380 };

describe("video plates on the still system (A8.5 fix 1)", () => {
  it("studio: the relit cut-out on a built set, passing the same-product QA, with its layers apart", async () => {
    const { photo, cutout, an } = await inputs();
    expect(an.maskOk).toBe(true);
    // an unknown price is "unknown", not a guessed tier
    expect(an.business.priceTier).toBe("unknown");
    const family = "luxe_dark" as const;
    const set = pickSet(family, 3, an.facts?.view ?? null);
    const vp = await videoPlate({ width: PW, height: PH, zone, room, photo, cutout, an, family, palette: lookPalette(family, 0, an.facts, "#8a5a44"), params: stillParams(family, 3, { facts: an.facts }), set, presentation: "studio", seed: 3, layers: true, canMelt: false });
    expect(vp.presentation).toBe("studio");
    expect(vp.qa.ok).toBe(true);
    expect(vp.set).toBe(set.id);
    expect(vp.split).toBeTruthy();
    expect(vp.c.product).toBeTruthy();
    // the product stands inside its zone (or a smaller one on a retry)
    const p = vp.c.product!;
    expect(p.x).toBeGreaterThanOrEqual(zone.x - 2);
    expect(p.x + p.w).toBeLessThanOrEqual(zone.x + zone.w + 2);
    expect(p.y + p.h).toBeLessThanOrEqual(zone.y + zone.h + 2);
    // the frame check compares with the plate's own (relit) product pixels
    expect(vp.c.reference!.width).toBe(p.w);
  }, 120_000);

  it("close-up and full photo: the owner's photo edge to edge, the product in its room, words on a soft gradient", async () => {
    const { photo, cutout, an } = await inputs();
    const family = "clean_minimal" as const;
    for (const presentation of ["closeup", "full_photo"] as const) {
      const vp = await videoPlate({ width: PW, height: PH, zone, room, photo, cutout, an, family, palette: lookPalette(family, 0, an.facts, "#8a5a44"), params: stillParams(family, 5, { facts: an.facts }), set: null, presentation, seed: 5, layers: true, canMelt: false });
      expect(vp.presentation).toBe(presentation);
      expect(vp.split).toBeNull();
      expect(vp.set).toBeNull();
      const p = vp.c.product!;
      expect(p.y).toBeGreaterThanOrEqual(room.y - 2);
      expect(p.y + p.h).toBeLessThanOrEqual(room.y + room.h + 2);
      // no frame and no flat card around it: the plate's corners are the photo's (light table), darkened by the
      // words' gradient at the top, never a solid card colour
      const { data } = await rawRgba(vp.c.jpeg);
      const top = data[(4 * PW + PW / 2) * 4], mid = data[((room.y + 4) * PW + 8) * 4];
      expect(top).toBeLessThan(mid);
    }
  }, 120_000);

  it("a cut-out that can't be trusted shows the full photo, and says why", async () => {
    const { photo, cutout, an } = await inputs();
    const family = "fresh_daylight" as const;
    const vp = await videoPlate({ width: PW, height: PH, zone, room, photo, cutout, an: { ...an, maskOk: false }, family, palette: lookPalette(family, 0, an.facts, "#8a5a44"), params: stillParams(family, 7, { facts: an.facts }), set: pickSet(family, 7, "eye"), presentation: "studio", seed: 7, layers: true, canMelt: false });
    expect(vp.presentation).toBe("full_photo");
    expect(vp.why.join(" ")).toMatch(/full photo/);
  }, 120_000);

  it("clear glass with a ragged outline is refused (the full photo), a smooth one is kept", async () => {
    const teeth = Array.from({ length: 40 }, (_, i) => `${i % 2 ? 300 : 330},${220 + i * 11} `).join("") + Array.from({ length: 40 }, (_, i) => `${i % 2 ? 500 : 470},${649 - i * 11} `).join("");
    const RAGGED = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="100%" height="100%" fill="#efece6"/><polygon points="${teeth}" fill="#d9c9a0"/></svg>`;
    const photo = (await photoForCutout(Buffer.from(RAGGED))).jpeg;
    const mask = (await new FakeCutout().cutout(photo)).png;
    const cut = await cutoutFromMask(photo, mask, { serviceRgb: true });
    const business = { name: "Clear Bottle", category: "beauty", words: "a clear glass bottle", lang: "en", priceValue: null, shopPrices: [], tone: null };
    const an = await analyseStill({ photo, cutout: cut.png, edgesDecided: true, analysis: null, business });
    expect(an.profile.transparency.value).toBe("clear");
    expect(an.maskOk).toBe(false);
    expect(an.roughGlass).toBeGreaterThan(0.12);
    const smooth = await inputs();
    expect(smooth.an.maskOk).toBe(true);
  }, 120_000);
});
