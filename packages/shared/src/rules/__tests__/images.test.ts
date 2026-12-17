/* The image engine's pure rules (A7): ratios from the platform registry, sizes, the layout that keeps every overlay off
   the product, the scene library's pick (season by hemisphere, category, mood, "Another image"), the background-only
   prompt, the honest labels and the pixel verdict that guards the real product photo. */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import { markets } from "../../markets/registry";
import type { PlatformId } from "../../platforms/types";
import {
  fitInBox, hashSeed, imageBadge, jpegLimits, imageGateCheck, imageLabel, imageRatios, layoutFor, moodFor, overlaps, pickScene, pixelVerdict, PIXEL_LIMITS, ratioValue, renderFor, renderSize, scenePrompt, seasonFor,
  type ImageRender, type SceneBrief, type SceneEntry,
} from "../images";
import { qualityChecks } from "../quality";

const platforms = registry.enabled().map((m) => m.id) as PlatformId[];
const brief = (o: Partial<SceneBrief> = {}): SceneBrief => ({ category: "beauty", season: "summer", mood: "warm", colors: ["#c0392b"], ratio: "4:5", attempt: 0, seed: 7, ...o });

describe("ratios and sizes", () => {
  it("takes every image ratio the post's platforms list, from their manifests, most common first", () => {
    const r = imageRatios(platforms, "image");
    const all = new Set(platforms.flatMap((p) => registry.manifest(p).media.image?.ratios ?? []));
    expect(new Set(r)).toEqual(all);
    expect(r.length).toBe(all.size);
    // a ratio every platform takes comes before one only some take
    const shared = r.filter((x) => platforms.every((p) => registry.manifest(p).media.image?.ratios.includes(x)));
    expect(r.slice(0, shared.length).sort()).toEqual(shared.sort());
  });
  it("a story is one image: the tallest ratio", () => {
    const r = imageRatios(platforms, "story");
    expect(r).toHaveLength(1);
    const tallest = Math.min(...platforms.flatMap((p) => registry.manifest(p).media.image?.ratios ?? []).map(ratioValue));
    expect(ratioValue(r[0])).toBe(tallest);
  });
  it("sizes have even sides and the right shape; renderFor picks the closest", () => {
    for (const ratio of ["4:5", "1:1", "1.91:1", "9:16"]) {
      const { width, height } = renderSize(ratio);
      expect(width % 2 + height % 2).toBe(0);
      expect(Math.max(width, height)).toBe(1440);
      expect(Math.abs(width / height - ratioValue(ratio))).toBeLessThan(0.01);
    }
    const renders: ImageRender[] = ["4:5", "1:1", "1.91:1"].map((ratio, i) => ({ ratio, mediaId: String(i), ...renderSize(ratio) }));
    expect(renderFor({ renders }, "4:5")?.ratio).toBe("4:5");
    expect(renderFor({ renders }, "9:16")?.ratio).toBe("4:5");
    expect(renderFor({ renders }, "16:9")?.ratio).toBe("1.91:1");
    expect(renderFor({ renders: [] }, "1:1")).toBeNull();
  });
});

describe("layout", () => {
  it("never puts the logo, headline or price over the product box, on every shape and logo setting", () => {
    for (const ratio of ["4:5", "1:1", "1.91:1", "9:16"]) {
      const { width, height } = renderSize(ratio);
      for (const logo of ["never", "corner", "big"] as const) {
        const l = layoutFor(width, height, { headline: true, price: true, logo });
        for (const b of [l.headline, l.price, l.logo]) if (b) expect(overlaps(b, l.product), `${ratio} ${logo}`).toBe(false);
        for (const b of [l.product, l.headline, l.price, l.logo]) if (b) {
          expect(b.x).toBeGreaterThanOrEqual(0);
          expect(b.y).toBeGreaterThanOrEqual(0);
          expect(b.x + b.w).toBeLessThanOrEqual(width);
          expect(b.y + b.h).toBeLessThanOrEqual(height);
        }
        if (logo === "never") expect(l.logo).toBeNull();
      }
    }
  });
  it("keeps a story's top and bottom free for the platform's own buttons", () => {
    const { width, height } = renderSize("9:16");
    const l = layoutFor(width, height, { headline: true, price: true, logo: "corner" });
    expect(l.logo!.y).toBeGreaterThanOrEqual(height * 0.14 - 1);
    expect(l.price!.y + l.price!.h).toBeLessThanOrEqual(height * 0.8 + 1);
  });
  it("fits an item inside its box, standing on the bottom, never stretched", () => {
    const box = { x: 100, y: 100, w: 400, h: 600 };
    const f = fitInBox(800, 400, box);
    expect(f.w / f.h).toBeCloseTo(2, 1);
    expect(f.y + f.h).toBe(box.y + box.h);
    expect(f.w).toBeLessThanOrEqual(box.w);
    expect(fitInBox(10, 10, box, 3).w).toBe(30);
  });
});

describe("scene picks", () => {
  const lib: SceneEntry[] = [
    { id: "any", label: "any", seasons: [], categories: ["*"], moods: ["calm"] },
    { id: "summer-beauty", label: "s", seasons: ["summer"], categories: ["beauty"], moods: ["warm"] },
    { id: "winter-beauty", label: "w", seasons: ["winter"], categories: ["beauty"], moods: ["warm"] },
    { id: "summer-food", label: "f", seasons: ["summer"], categories: ["food"], moods: ["warm"] },
    { id: "summer-beauty-2", label: "s2", seasons: ["summer"], categories: ["beauty", "*"], moods: ["fresh"] },
  ];
  it("the season comes from the market pack's hemisphere: the same day is summer in one country and winter in another", () => {
    const regions = markets.enabled().flatMap((m) => m.regions);
    const north = regions.filter((r) => r.seasons === "north").map((r) => seasonFor("2026-07-10", r.country));
    const south = regions.filter((r) => r.seasons === "south").map((r) => seasonFor("2026-07-10", r.country));
    expect(north.length && south.length).toBeTruthy();
    expect(new Set(north)).toEqual(new Set(["summer"]));
    expect(new Set(south)).toEqual(new Set(["winter"]));
    expect(seasonFor("2026-07-10", "")).toBeNull();
  });
  it("picks the season's and category's scene, never another season's", () => {
    expect(pickScene(lib, brief()).id).toMatch(/^summer-beauty/);
    expect(pickScene(lib, brief({ season: "winter" })).id).toBe("winter-beauty");
    expect(pickScene(lib, brief({ category: "food" })).id).toBe("summer-food");
  });
  it("'Another image' walks to a different fitting scene; the post's seed spreads posts over the scenes", () => {
    const first = pickScene(lib, brief());
    const next = pickScene(lib, brief({ attempt: 1 }), [first.id]);
    expect(next.id).not.toBe(first.id);
    expect(next.seasons).not.toContain("winter");
    const twins: SceneEntry[] = ["a", "b", "c", "d"].map((id) => ({ id, label: id, seasons: [], categories: ["*"], moods: ["warm"] }));
    const seeds = new Set(Array.from({ length: 20 }, (_, i) => pickScene(twins, brief({ seed: hashSeed(`post-${i}`) })).id));
    expect(seeds.size).toBeGreaterThan(1);
  });
  it("mood comes from the brand colour", () => {
    expect(moodFor([])).toBe("calm");
    expect(moodFor(["#888888"])).toBe("calm");
    expect(moodFor(["#ff0000"])).toBe("bold");
    expect(moodFor(["#c08060"])).toBe("warm");
    expect(moodFor(["#6080c0"])).toBe("fresh");
  });
  it("the AI scene prompt asks for an empty background only: no product, people, text or logos, and no country", () => {
    const p = scenePrompt(brief());
    expect(p).toMatch(/empty/i);
    for (const w of ["no products", "no people", "no text", "no logos"]) expect(p).toContain(w);
    expect(p).toContain("summer");
    expect(scenePrompt(brief({ season: null, category: "something-new" }))).toMatch(/studio/);
    expect(p).not.toMatch(/Bangladesh|USA|Facebook|Instagram/i);
  });
});

describe("labels and the pixel check", () => {
  const scene = { provider: "library" as const, id: "studio-ivory", label: "ivory studio sweep" };
  it("labels say what was made and why a simpler version stands in", () => {
    expect(imageLabel({ kind: "scene", fallback: null, scene })).toMatch(/cut out.*ivory studio sweep/);
    expect(imageLabel({ kind: "scene", fallback: null, scene: { ...scene, provider: "openai" } })).toMatch(/AI-made background/);
    expect(imageLabel({ kind: "framed", fallback: "no_cutout", scene })).toMatch(/frame.*isn't set up/);
    expect(imageLabel({ kind: "framed", fallback: "cutout_limit", scene })).toMatch(/limit/);
    expect(imageLabel({ kind: "framed", fallback: "cap", scene })).toMatch(/budget/);
    expect(imageLabel({ kind: "scene", fallback: "scene_cap", scene })).toMatch(/budget.*library/);
    expect(imageLabel({ kind: "scene", fallback: "scene_failed", scene })).toMatch(/library/);
    expect(imageLabel({ kind: "card", fallback: "no_photo", scene: { provider: "none", id: "", label: "" } })).toMatch(/template card.*Add a photo/);
  });
  it("the verdict passes compression noise and fails a changed product", () => {
    expect(pixelVerdict({ mean: 1.2, p99: 6, pixels: 5000 }).status).toBe("pass");
    expect(pixelVerdict({ mean: PIXEL_LIMITS.mean + 0.5, p99: 10, pixels: 5000 }).status).toBe("fail");
    expect(pixelVerdict({ mean: 1, p99: PIXEL_LIMITS.p99 + 1, pixels: 5000 }).status).toBe("fail");
    expect(pixelVerdict({ mean: 0, p99: 0, pixels: 0 }).status).toBe("skip");
    // a finely textured product (jewellery, leaves) loses more to JPEG alone: its limits grow with that, never shrink
    expect(jpegLimits({ mean: 0.5, p99: 4 })).toEqual(PIXEL_LIMITS);
    const fine = jpegLimits({ mean: 3.4, p99: 14 });
    expect(pixelVerdict({ mean: 4.96, p99: 16, pixels: 5000 }, fine).status).toBe("pass");
    expect(pixelVerdict({ mean: 20, p99: 90, pixels: 5000 }, fine).status).toBe("fail");
  });
  it("badges and the gate's line follow the check", () => {
    const pass = { status: "pass" as const, mean: 1, p99: 4, pixels: 100, note: "" };
    const fail = { ...pass, status: "fail" as const, mean: 20 };
    expect(imageBadge({ kind: "scene", check: pass })).toBe("Product untouched");
    expect(imageBadge({ kind: "scene", check: fail })).toBe("Product check failed");
    expect(imageBadge({ kind: "card", check: pass })).toBe("Template card");
    expect(imageGateCheck({ kind: "scene", check: fail, fallback: null })?.status).toBe("fail");
    expect(imageGateCheck({ kind: "framed", check: pass, fallback: "no_cutout" })?.status).toBe("pass");
    expect(imageGateCheck({ kind: "card", check: pass, fallback: null })).toBeNull();
  });
  it("a failed product check fails the quality gate's product line", () => {
    const base = { manifest: registry.manifest(platforms[0]), captions: { en: "Lovely." }, hashtags: [], ratio: "4:5", product: { price: 10 }, region: { currency: "USD", locale: "en-US" }, banned: [], tone: "" } as Parameters<typeof qualityChecks>[0];
    const line = (image: Parameters<typeof imageGateCheck>[0]) => qualityChecks({ ...base, image } as Parameters<typeof qualityChecks>[0]).find((c) => /Product photo/i.test(c.label));
    expect(line({ kind: "scene", check: { status: "fail", mean: 30, p99: 200, pixels: 10, note: "" }, fallback: null })?.status).toBe("fail");
    expect(line({ kind: "scene", check: { status: "pass", mean: 1, p99: 4, pixels: 10, note: "" }, fallback: null })?.status).toBe("pass");
  });
});
