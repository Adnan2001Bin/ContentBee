import { describe, expect, it } from "vitest";
import { cutoutFromMask, photoForCutout } from "@contentbee/media";
import { FakeCutout } from "../providers/cutout";
import { designStill, type StillBusiness } from "../stills";

/* (A7.5) The presentation per product in the still designer: chosen before the look, saved in the design, kept on a
   re-render; a presentation this photo can't carry is refused by code (the rule table decides then). No AI here. */
/* A drawn product photo (the owner's test photos are git-ignored, so CI has none): a folded brown knit on a light table. */
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="100%" height="100%" fill="#efece6"/><rect x="200" y="260" width="400" height="300" rx="40" fill="#8a5a44"/><rect x="200" y="330" width="400" height="22" fill="#6e4636"/><rect x="200" y="420" width="400" height="22" fill="#6e4636"/><rect x="200" y="500" width="400" height="22" fill="#a2735a"/></svg>`;
async function inputs() {
  const photo = (await photoForCutout(Buffer.from(SVG))).jpeg;
  const mask = (await new FakeCutout().cutout(photo)).png;
  const cut = await cutoutFromMask(photo, mask, { serviceRgb: true });
  return { photo, cutout: cut.png };
}
const business: StillBusiness = { name: "Knit Scarf", price: "$20", priceValue: 20, shopPrices: [10, 20, 30], category: "fashion", tone: null, words: "a wool scarf", brand: "#8a5a44", initials: "SH", logo: { initials: "SH" }, lang: "en", font: "Noto Sans", rtl: false, season: null };

describe("presentation in the still designer (A7.5)", () => {
  it("a flat lay is drawn from above on the look's surface, saved, and kept on a re-render", async () => {
    const { photo, cutout } = await inputs();
    const base = { photo, cutout, edgesDecided: true, ratios: ["4:5"], platforms: ["instagram" as const], business, seedKey: "x:1:0", recentLooks: [], library: null, long: 720 };
    const r = await designStill({ ...base, presentation: "flat_lay" });
    expect(r.design.presentation).toMatchObject({ type: "flat_lay", source: "chosen" });
    expect(r.design.set).toMatch(/-flat$/);
    expect(r.design.look.family).not.toBe("photo_scene");
    expect(r.renders[0].check.status).toBe("pass");
    const again = await designStill({ ...base, keep: r.design });
    expect(again.design.presentation?.type).toBe("flat_lay");
    expect(again.design.set).toBe(r.design.set);
  }, 120_000);
  it("no AI: the category's rule table; on a model (a later chunk) is refused with the reason", async () => {
    const { photo, cutout } = await inputs();
    const r = await designStill({ photo, cutout, edgesDecided: true, ratios: ["4:5"], platforms: ["instagram"], business, seedKey: "x:2:0", recentLooks: [], library: null, long: 720, presentation: "on_model" });
    expect(r.design.presentation?.type).not.toBe("on_model");
    expect(r.design.presentation?.why.join(" ")).toMatch(/chosen on_model not possible: on_model comes in a later chunk/);
    expect(r.design.presentation?.source).toBe("rules");
  }, 120_000);
});
