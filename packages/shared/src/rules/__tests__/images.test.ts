/* The image engine's pure rules (A7): ratios from the platform registry, sizes, the layout that keeps every overlay off
   the product, the scene library's pick (season by hemisphere, category, mood, "Another image"), the background-only
   prompt, the honest labels and the pixel verdict that guards the real product photo. */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import { markets } from "../../markets/registry";
import type { PlatformId } from "../../platforms/types";
import {
  budgetWho, cutoutNote, cutoutUse, EDGE_LIMIT, edgeSides, fitInBox, hashSeed, imageBadge, imageDesignKind, imageTip, isFlatLay, isWallOnly, needsFloor, imageHeadline, photoCutoutView, RECENT_SCENES, SANDBOX_NOTE, sceneCrop, jpegLimits, imageGateCheck, imageLabel, imageRatios, layoutFor, moodFor, overlaps, pickScene, pixelVerdict, PIXEL_LIMITS, ratioValue, renderFor, renderSize, scenePrompt, seasonFor,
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
  it("picks a scene that fits the season and the category, never another season's or category's", () => {
    for (let seed = 0; seed < 40; seed++) {
      const b = brief({ seed });
      const pick = pickScene(lib, b);
      expect(pick.seasons.length === 0 || pick.seasons.includes("summer")).toBe(true);
      expect(pick.categories.includes("*") || pick.categories.includes("beauty")).toBe(true);
      expect(pickScene(lib, brief({ seed, season: "winter" })).seasons).not.toContain("summer");
      expect(pickScene(lib, brief({ seed, category: "food" })).id).not.toMatch(/beauty$|winter/);
    }
    // the season's own scenes come first more often than the neutral one
    const counts = new Map<string, number>();
    for (let seed = 0; seed < 200; seed++) { const id = pickScene(lib, brief({ seed: hashSeed(`p${seed}`) })).id; counts.set(id, (counts.get(id) ?? 0) + 1); }
    expect((counts.get("summer-beauty") ?? 0) + (counts.get("summer-beauty-2") ?? 0)).toBeGreaterThan(counts.get("any") ?? 0);
  });
  it("photographed scenes stand in front of drawn ones when any fits; drawn ones are the fallback (CI has no files)", () => {
    const withPhotos: SceneEntry[] = [...lib, { id: "file:wood", label: "wood", seasons: [], categories: ["*"], moods: [], photo: true }, { id: "file:snow", label: "snow", seasons: ["winter"], categories: ["*"], moods: [], photo: true }];
    for (let seed = 0; seed < 20; seed++) expect(pickScene(withPhotos, brief({ seed })).photo).toBe(true);
    expect(pickScene(withPhotos, brief({ season: "summer" })).id).toBe("file:wood");
    const onlyWinterPhotos = withPhotos.filter((e) => e.id !== "file:wood");
    expect(pickScene(onlyWinterPhotos, brief()).photo).toBeUndefined();
  });
  it("doesn't repeat a recent scene while another fits; with all excluded it still avoids the very last", () => {
    const many: SceneEntry[] = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, label: `s${i}`, seasons: [], categories: ["*"], moods: ["warm"] }));
    const recent: string[] = [];
    for (let i = 0; i < 12; i++) {
      const pick = pickScene(many, brief({ attempt: i }), recent.slice(-(RECENT_SCENES.product)));
      expect(recent.slice(-RECENT_SCENES.product)).not.toContain(pick.id);
      recent.push(pick.id);
    }
    expect(new Set(recent).size).toBeGreaterThanOrEqual(7);
    const two: SceneEntry[] = many.slice(0, 2);
    expect(pickScene(two, brief(), ["s0", "s1"]).id).toBe("s1");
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
  it("(A7 re-test) a standing cut-out prefers backdrops and tabletops to flat lays; framed photos don't mind", () => {
    const top = (id: string): SceneEntry => ({ id: `file:${id}`, label: id, seasons: ["winter"], categories: ["*"], moods: [], photo: true, surface: [0, 1] });
    const wall = (id: string): SceneEntry => ({ id: `file:${id}`, label: id, seasons: ["winter"], categories: ["*"], moods: [], photo: true });
    const table = (id: string): SceneEntry => ({ id: `file:${id}`, label: id, seasons: [], categories: ["*"], moods: [], photo: true, surface: [0.7, 1] });
    const mix = [top("snow"), top("linen"), top("fabric"), top("leaves"), wall("bokeh"), wall("plaster"), table("boards"), table("shelf")];
    expect(isFlatLay(mix[0])).toBe(true);
    expect(isFlatLay(mix[4]) || isFlatLay(mix[6])).toBe(false);
    const flat = (standing: boolean) => Array.from({ length: 200 }, (_, i) => pickScene(mix, brief({ season: "winter", seed: hashSeed(`post-${i}`), ...(standing ? { standing } : {}) }))).filter(isFlatLay).length;
    expect(flat(true)).toBeLessThan(flat(false) / 2);
    expect(flat(true)).toBeLessThan(40);
    // with every other scene used recently, a flat lay still comes rather than a repeat
    expect(isFlatLay(pickScene(mix, brief({ season: "winter", standing: true }), mix.filter((e) => !isFlatLay(e)).map((e) => e.id)))).toBe(true);
  });
  it("(A8: A7 follow-up) a standing cut-out prefers wall + floor and tabletops to a wall alone", () => {
    const wall = (id: string): SceneEntry => ({ id: `file:${id}`, label: id, seasons: [], categories: ["*"], moods: [], photo: true });
    const floor = (id: string): SceneEntry => ({ id: `file:${id}`, label: id, seasons: [], categories: ["*"], moods: [], photo: true, surface: [0.62, 1] });
    const mix = [wall("plaster"), wall("bokeh"), wall("brick"), floor("studio"), floor("boards"), floor("shelf")];
    expect([isWallOnly(mix[0]), isWallOnly(mix[3]), isWallOnly({ surface: null })]).toEqual([true, false, false]);
    const walls = (standing: boolean) => Array.from({ length: 200 }, (_, i) => pickScene(mix, brief({ seed: hashSeed(`w-${i}`), ...(standing ? { standing } : {}) }))).filter(isWallOnly).length;
    expect(walls(true)).toBeLessThan(walls(false) / 2);
    // (A8 fix) a video takes walls too (each gets a made floor), never a flat lay while any other fits, and rotates
    // over many scenes: floors a little more often than walls
    const top: SceneEntry = { id: "file:linen", label: "linen", seasons: [], categories: ["*"], moods: [], photo: true, surface: [0, 1] };
    const picks = Array.from({ length: 200 }, (_, i) => pickScene([...mix, top], brief({ seed: hashSeed(`f-${i}`), standing: true, floor: true })));
    expect(picks.some(isFlatLay)).toBe(false);
    expect(new Set(picks.map((e) => e.id)).size).toBe(6);
    expect(picks.filter((e) => !isWallOnly(e)).length).toBeGreaterThan(picks.filter(isWallOnly).length);
    expect(needsFloor(mix[0])).toBe(true);
    expect(needsFloor(mix[3])).toBe(false);
  });
  it("(A8: A7 follow-up) with every fitting scene used lately it takes the ones used longest ago, so a small library rotates", () => {
    const four: SceneEntry[] = ["a", "b", "c", "d"].map((id) => ({ id, label: id, seasons: [], categories: ["*"], moods: id === "a" || id === "b" ? ["warm"] : [] }));
    // most recent first: d is the oldest, then c
    for (let i = 0; i < 20; i++) expect(["c", "d"]).toContain(pickScene(four, brief({ attempt: i, seed: hashSeed(`r${i}`) }), ["a", "b", "c", "d"]).id);
    // "Another image" again and again walks through all four (not the two best-scoring ones)
    const recent: string[] = [];
    for (let i = 0; i < 12; i++) recent.unshift(pickScene(four, brief({ attempt: i }), recent.slice(0, RECENT_SCENES.product)).id);
    expect(new Set(recent.slice(0, 8)).size).toBe(4);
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
    // (A7 browser test) the line says what happened: a card used no product photo, a framed photo is whole
    expect(imageGateCheck({ kind: "card", check: pass, fallback: null })).toEqual({ label: "No product photo used", status: "pass", note: "A template card with your brand colours" });
    expect(imageGateCheck({ kind: "framed", check: pass, fallback: "edge_cut" })?.note).toMatch(/framed \(not cut out\)/);
    expect(imageGateCheck({ kind: "scene", check: pass, fallback: null })?.note).toMatch(/Only the background/);
    expect(imageGateCheck(null)).toBeNull();
  });
  it("a failed product check fails the quality gate's product line", () => {
    const base = { manifest: registry.manifest(platforms[0]), captions: { en: "Lovely." }, hashtags: [], ratio: "4:5", product: { price: 10 }, region: { currency: "USD", locale: "en-US" }, banned: [], tone: "" } as Parameters<typeof qualityChecks>[0];
    const line = (image: Parameters<typeof imageGateCheck>[0]) => qualityChecks({ ...base, image } as Parameters<typeof qualityChecks>[0]).find((c) => /Product photo/i.test(c.label));
    expect(line({ kind: "scene", check: { status: "fail", mean: 30, p99: 200, pixels: 10, note: "" }, fallback: null })?.status).toBe("fail");
    expect(line({ kind: "scene", check: { status: "pass", mean: 1, p99: 4, pixels: 10, note: "" }, fallback: null })?.status).toBe("pass");
  });
});

describe("the cut-out's edges and the owner's choice (A7 browser test)", () => {
  const clear = { top: 0, right: 0, bottom: 0, left: 0 };
  it("a side is cut above 1% of its length; the 12 test photos' numbers fall on the right sides of the limit", () => {
    expect(EDGE_LIMIT).toBe(0.01);
    expect(edgeSides(clear)).toEqual([]);
    expect(edgeSides({ ...clear, right: 0.016 })).toEqual(["right"]); // the pendant's chain
    expect(edgeSides({ ...clear, left: 0.083 })).toEqual(["left"]); // the handbag's strap
    expect(edgeSides({ top: 0.085, right: 1, bottom: 0.8, left: 0.043 })).toEqual(["top", "right", "bottom", "left"]); // T-shirts on a rail
    expect(edgeSides({ ...clear, bottom: 0.009 })).toEqual([]); // a stray hair of the mask
    expect(edgeSides(null)).toEqual([]);
  });
  it("the owner's choice wins, else the edge check, else the cut-out", () => {
    expect(cutoutUse(null, clear)).toEqual({ use: "cutout", why: "auto" });
    expect(cutoutUse(null, { ...clear, bottom: 0.76 })).toEqual({ use: "framed", why: "edge" });
    expect(cutoutUse("cutout", { ...clear, bottom: 0.76 })).toEqual({ use: "cutout", why: "owner" });
    expect(cutoutUse("framed", clear)).toEqual({ use: "framed", why: "owner" });
    expect(cutoutUse(null, null).use).toBe("cutout");
  });
  it("the product sheet's view and sentence follow the check and the choice", () => {
    const v = photoCutoutView({ mediaId: "m", src: "/c", edges: { ...clear, left: 0.15 }, choice: null, available: true });
    expect(v).toMatchObject({ sides: ["left"], suggested: "framed", uses: "framed", choice: null });
    expect(cutoutNote(v)).toMatch(/reaches the photo's edge.*framed/);
    expect(cutoutNote({ ...v, choice: "cutout" })).toMatch(/You chose the cut-out, even though/);
    expect(cutoutNote({ ...v, choice: "framed" })).toMatch(/You chose to show this photo framed/);
    expect(photoCutoutView({ mediaId: "m", src: null, edges: null, choice: null, available: false })).toMatchObject({ suggested: null, uses: "cutout", available: false });
    expect(photoCutoutView({ mediaId: "m", src: "/c", edges: clear, choice: null, available: true, sandbox: true }).sandbox).toBe(true);
  });
});

describe("honest wording (A7 browser test)", () => {
  const scene = { provider: "library" as const, id: "file:wood", label: "wooden boards" };
  it("an edge cut and the owner's framed choice say so", () => {
    expect(imageLabel({ kind: "framed", fallback: "edge_cut", scene })).toContain("Part of your product reaches the photo's edge, so it's shown framed.");
    expect(imageLabel({ kind: "framed", fallback: "owner_framed", scene })).toMatch(/You chose to show this photo framed/);
  });
  it("the budget sentence names whose budget: today's, this month's, or ContentBee's shared one", () => {
    expect(imageLabel({ kind: "framed", fallback: "cap", capScope: "day", scene })).toMatch(/^Your product photo.*Today's AI budget for this workspace is used up/);
    expect(imageLabel({ kind: "scene", fallback: "scene_cap", capScope: "month", scene })).toMatch(/This month's AI budget for this workspace is used up, so the background is from our scene library/);
    expect(imageLabel({ kind: "framed", fallback: "cap", capScope: "global", scene })).toMatch(/ContentBee's shared AI budget is used up/);
    expect(budgetWho(undefined)).toBe("This workspace's AI budget");
  });
  it("the test key's watermark is named only for a cut-out made with it", () => {
    const cut = { provider: "photoroom", cached: true };
    expect(imageLabel({ kind: "scene", fallback: null, scene, cutout: { ...cut, sandbox: true } })).toContain(SANDBOX_NOTE);
    expect(imageLabel({ kind: "scene", fallback: null, scene, cutout: cut })).not.toContain("watermark");
    expect(imageLabel({ kind: "framed", fallback: "edge_cut", scene, cutout: null })).not.toContain("watermark");
  });
  it("a framed photo is never announced as a new background; a card says no product photo was used", () => {
    expect(imageHeadline({ kind: "scene" })).toBe("New background made");
    expect(imageHeadline({ kind: "framed" })).not.toMatch(/background/);
    expect(imageHeadline({ kind: "card" })).toBe("New card made");
    expect(imageLabel({ kind: "card", fallback: null, scene: { provider: "none", id: "", label: "" } })).toMatch(/no product photo/);
  });
  it("the gate's product line for a person's own photo says it is theirs, not a changed background", () => {
    const base = { manifest: registry.manifest(platforms[0]), captions: { en: "Lovely." }, hashtags: [], ratio: "4:5", product: { price: 10 }, region: { currency: "USD", locale: "en-US" }, banned: [], tone: "" } as Parameters<typeof qualityChecks>[0];
    const line = qualityChecks({ ...base, photo: { width: 1080, height: 1350 } }).find((c) => /Product photo/i.test(c.label));
    expect(line?.note).toBe("Your own photo, as you uploaded it");
    const card = qualityChecks({ ...base, image: { kind: "card", check: { status: "skip", mean: 0, p99: 0, pixels: 0, note: "" }, fallback: "no_photo" } });
    expect(card.some((c) => c.label === "No product photo used")).toBe(true);
    expect(card.some((c) => /Only the background/.test(c.note ?? ""))).toBe(false);
  });
  it("(A7 re-test) a post without a product says its card used no product photo; without an image it says nothing", () => {
    const base = { manifest: registry.manifest(platforms[0]), captions: { en: "Thank you." }, hashtags: [], ratio: "4:5", product: null, region: { currency: "USD", locale: "en-US" }, banned: [], tone: "" } as Parameters<typeof qualityChecks>[0];
    const card = qualityChecks({ ...base, image: { kind: "card", check: { status: "skip", mean: 0, p99: 0, pixels: 0, note: "" }, fallback: null } });
    expect(card.find((c) => c.label === "No product photo used")?.note).toBe("A template card with your brand colours");
    expect(qualityChecks(base).some((c) => /product photo/i.test(c.label))).toBe(false);
  });
});

describe("scene crops (A7 browser test)", () => {
  it("puts the product's floor line on the scene's surface band, on every shape", () => {
    const src = { width: 1920, height: 1280 };
    for (const ratio of ["4:5", "1:1", "1.91:1", "9:16"]) {
      const out = renderSize(ratio);
      const floorY = Math.round(out.height * 0.84);
      for (let seed = 0; seed < 10; seed++) {
        const c = sceneCrop(src, out, { surface: [0.7, 1], floorY, seed: hashSeed(`x${seed}`) });
        expect(c.width).toBeGreaterThanOrEqual(out.width);
        expect(c.height).toBeGreaterThanOrEqual(out.height);
        expect(c.left + out.width).toBeLessThanOrEqual(c.width);
        expect(c.top + out.height).toBeLessThanOrEqual(c.height);
        const y = (c.top + floorY) / c.height;
        expect(y, `${ratio} ${seed}`).toBeGreaterThan(0.7);
        expect(c.onSurface).toBe(true);
      }
    }
  });
  it("varies the window between posts; a backdrop has no surface to aim at", () => {
    const out = renderSize("4:5");
    const lefts = new Set(Array.from({ length: 12 }, (_, i) => sceneCrop({ width: 1920, height: 1280 }, out, { surface: null, floorY: 1000, seed: hashSeed(`p${i}`) }).left));
    expect(lefts.size).toBeGreaterThan(3);
    expect(sceneCrop({ width: 1920, height: 1280 }, out, { surface: null, floorY: 1000, seed: 1 }).onSurface).toBeNull();
  });
});

describe("(A7.5 browser test) one truthful label, gate line and badge per design kind", () => {
  const scene = { provider: "library" as const, id: "look:studio:plinth", label: "Studio: a plinth" };
  const pass = { status: "pass" as const, mean: 0, p99: 0, pixels: 100, note: "", same: { iou: 0.99, aspect: 0, deltaE: [1], structure: 0.9, tile: 0.8, shown: true } };
  const design = (type: string, source = "drawn") => ({ presentation: { type }, background: { source, label: "a plinth" } });
  const all = [
    { kind: "scene" as const, design: design("studio"), want: "studio", label: /cut out and placed on a set we built.*light and shine/, gate: "Same product as your photo", badge: "Same product" },
    { kind: "scene" as const, design: design("flat_lay"), want: "flat_lay", label: /cut out and laid flat on a set we built/, gate: "Same product as your photo", badge: "Same product" },
    { kind: "scene" as const, design: design("lifestyle", "library"), want: "lifestyle", label: /cut out and placed in a photo scene from our library/, gate: "Same product as your photo", badge: "Same product" },
    { kind: "scene" as const, design: design("lifestyle", "openai"), want: "lifestyle", label: /placed in an AI-made background/, gate: "Same product as your photo", badge: "Same product" },
    { kind: "scene" as const, design: design("closeup"), want: "closeup", label: /^A close-up crop of your own product photo/, gate: "Your own photo", badge: "Your photo" },
    { kind: "scene" as const, design: design("full_photo"), want: "full_photo", label: /^Your whole product photo, with the name and price added\.$/, gate: "Your own photo", badge: "Your photo" },
    { kind: "framed" as const, design: design("full_photo"), want: "full_photo", label: /^Your whole product photo/, gate: "Your own photo", badge: "Your photo" },
    { kind: "scene" as const, design: undefined, want: "cutout", label: /cut out and placed on a background from our library/, gate: "Product photo is unchanged", badge: "Same product" },
    { kind: "framed" as const, design: undefined, want: "framed", label: /whole, in a frame/, gate: "Product photo is unchanged", badge: "Your photo" },
  ];
  it("each kind's label, gate line and badge agree (and none claims a cut-out or a frame it isn't)", () => {
    for (const c of all) {
      const img = { kind: c.kind, fallback: null, scene, design: c.design, check: pass };
      expect(imageDesignKind(img)).toBe(c.want);
      const label = imageLabel(img);
      expect(label).toMatch(c.label);
      expect(imageGateCheck(img)?.label).toBe(c.gate);
      expect(imageBadge(img)).toBe(c.badge);
      if (c.want === "closeup" || c.want === "full_photo") {
        expect(label).not.toMatch(/cut out|frame|check didn't pass|background from our library/);
        expect(imageGateCheck(img)?.note).not.toMatch(/Only the background/);
      }
    }
  });
  it("a full photo says why it stands in, without a frame, for every fallback", () => {
    const fallbacks = ["no_cutout", "cutout_limit", "cutout_failed", "check_failed", "edge_cut", "owner_framed", "mask_poor", "cap"] as const;
    for (const f of fallbacks) {
      const label = imageLabel({ kind: "framed", fallback: f, scene, design: design("full_photo"), capScope: "day" });
      expect(label).toMatch(/^Your whole product photo/);
      expect(label).not.toMatch(/in a frame|shown framed/);
    }
    expect(imageLabel({ kind: "framed", fallback: "mask_poor", scene, design: design("full_photo") })).toMatch(/wasn't clean enough/);
    expect(imageLabel({ kind: "framed", fallback: "check_failed", scene, design: design("full_photo") })).toMatch(/same-product check/);
    expect(imageLabel({ kind: "framed", fallback: "cap", scene, design: design("full_photo"), capScope: "day" })).toMatch(/Today's AI budget/);
    // a chosen full photo with no fallback says nothing about a failed check
    expect(imageLabel({ kind: "framed", fallback: null, scene, design: design("full_photo") })).not.toMatch(/check/);
  });
  it("the sandbox note only on a cut-out; headlines match the kind; a failed check is named everywhere", () => {
    const cut = { provider: "photoroom", cached: true, sandbox: true };
    expect(imageLabel({ kind: "scene", fallback: null, scene, design: design("studio"), cutout: cut })).toContain(SANDBOX_NOTE);
    expect(imageLabel({ kind: "scene", fallback: null, scene, design: design("closeup"), cutout: cut })).not.toContain(SANDBOX_NOTE);
    expect(imageHeadline({ kind: "scene", design: design("closeup") })).toMatch(/close-up/);
    expect(imageHeadline({ kind: "framed", design: design("full_photo") })).toMatch(/whole photo/);
    const fail = { ...pass, status: "fail" as const };
    expect(imageBadge({ kind: "scene", check: fail, design: design("studio") })).toBe("Product check failed");
    expect(imageGateCheck({ kind: "scene", check: fail, fallback: null, design: design("studio") })?.status).toBe("fail");
  });
  it("the photo tip shows only when the photo had something to improve", () => {
    expect(imageTip({ tips: { verdict: "usable", problems: ["extra"], text: "The cut-out also holds things around the product. A photo with only the product in it works best." } })).toMatch(/only the product/);
    expect(imageTip({ tips: { verdict: "good", problems: [], text: "Your photo works well." } })).toBeNull();
    expect(imageTip(null)).toBeNull();
  });
  it("a post with no image yet gets no product line in the gate (nothing passed)", () => {
    const base = { manifest: registry.manifest(platforms[0]), captions: { en: "Lovely." }, hashtags: [], ratio: "4:5", product: { price: 10 }, region: { currency: "USD", locale: "en-US" }, banned: [], tone: "" } as Parameters<typeof qualityChecks>[0];
    const checks = qualityChecks({ ...base, image: null });
    expect(checks.some((c) => /Product photo|Same product|Your own photo/.test(c.label))).toBe(false);
  });
});
