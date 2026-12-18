/* A8 re-test 2 fixes in shared code: the render in use (an unused newer render is a candidate, never the post's video),
   caption edits checked by code (shorter is shorter, no call to action nobody asked for), words that describe the
   photo, one-line headlines from the language registry, the mood registry, single-product Lookbook scenes and the
   Telegram buttons for a new video. */
import { describe, expect, it } from "vitest";
import { editProblem, lengthIntent } from "../captions";
import { photoWordIn, storyProblemText, withoutPhotoWords } from "../facts";
import { NEW_VIDEO_BUTTONS } from "../telegram";
import { chatTexts } from "../telegram-chat";
import { candidateVideo, headlineCuts, headlineRule, HEADLINE_CAP, moodsFor, MUSIC_MOODS, sceneSlots, shortHeadline, usedVideo, type VideoOutput } from "../video";
import { videoInUse } from "../posts";

const out = (mediaId: string): VideoOutput => ({ mediaId, coverMediaId: `${mediaId}-c`, seconds: 15, width: 1080, height: 1920, bytes: 1, renderer: "fake", fallback: null, check: { status: "skip", mean: 0, p99: 0, pixels: 0, frames: 0, note: "" }, checks: [], label: "", track: null, kind: "scene", renderMs: 1, at: "", vtt: "" });

describe("the render in use", () => {
  it("the post shows the used render even when a newer one exists; the newer one is a candidate", () => {
    const info = { used: out("A"), output: out("B") };
    expect(usedVideo(info, ["A"])?.mediaId).toBe("A");
    expect(candidateVideo(info, ["A"], { outputMediaId: "B", renderState: "done" })?.mediaId).toBe("B");
    // still rendering, or the project points elsewhere: no candidate yet
    expect(candidateVideo(info, ["A"], { outputMediaId: "B", renderState: "rendering" })).toBeNull();
    expect(candidateVideo(info, ["A"], { outputMediaId: "A", renderState: "done" })).toBeNull();
    // the same render on the post, or no video on the post: no candidate (a first video is the studio's "Use video")
    expect(candidateVideo({ used: out("A"), output: out("A") }, ["A"], { outputMediaId: "A", renderState: "done" })).toBeNull();
    expect(candidateVideo({ output: out("B") }, [], { outputMediaId: "B", renderState: "done" })).toBeNull();
    // the page's own check reads the post's video, whatever the project's newest render is
    expect(videoInUse({ media: [{ id: "A" }], video: usedVideo(info, ["A"]) })?.mediaId).toBe("A");
  });

  it("projects from before the pointer: the latest render counts when it is the post's media", () => {
    expect(usedVideo({ output: out("B") }, ["B"])?.mediaId).toBe("B");
    expect(usedVideo({ output: out("B") }, ["A"])).toBeNull();
    // a used render no longer on the post (a photo replaced it) is not shown
    expect(usedVideo({ used: out("A"), output: out("A") }, ["photo"])).toBeNull();
  });

  it("Telegram offers Use / Keep under a new video", () => {
    expect(NEW_VIDEO_BUTTONS.map((b) => b.action)).toEqual(["use_video", "keep_video"]);
    expect(chatTexts("en").videoReady("Rose")).toMatch(/New video ready for “Rose”: use it\?/);
  });
});

describe("caption edits checked by code (an A6 regression)", () => {
  const before = "Soft linen tunic, breathable and light. In three colours.";
  it("reads what a typed change asks of the length, in the registry's languages", () => {
    expect(lengthIntent("make the caption a bit shorter")).toBe("shorter");
    expect(lengthIntent("can you make it longer")).toBe("longer");
    expect(lengthIntent("hazlo más corto")).toBe("shorter");
    expect(lengthIntent("add the price")).toBeNull();
  });
  it("shorter must be shorter, longer longer; translate is never measured", () => {
    expect(editProblem("shorter", before, `${before} Extra words.`)).toMatch(/shorter/);
    expect(editProblem("instruction", before, `${before} More.`, "a bit shorter please")).toMatch(/shorter/);
    expect(editProblem("instruction", before, "Linen.", "make it longer")).toMatch(/longer/);
    expect(editProblem("shorter", before, "Soft linen tunic, in three colours.")).toBeNull();
    expect(editProblem("translate", before, "Túnica de lino suave, transpirable y ligera. En tres colores, para todo el verano.")).toBeNull();
  });
  it("never adds a way to order nobody asked for (hashtags don't count toward the length)", () => {
    expect(editProblem("shorter", before, "Soft linen tunic. Order on our website or DM us to order")).toMatch(/call to action/);
    expect(editProblem("instruction", before, `${before} DM us to order.`, "add that people can DM us to order")).toBeNull();
    expect(editProblem("pro", "Order on our website. Soft linen.", "Soft linen. Order on our website.")).toBeNull();
    expect(editProblem("shorter", `${before} #linen #summer`, `${before.slice(0, 30)} #linen #summer #tunic`)).toBeNull();
  });
});

describe("words that describe the photo, not the product", () => {
  it("finds backdrop, surface, light and photo words (registry), but not the product's own words", () => {
    for (const line of ["Light surface, soft backdrop", "Against a blurred outdoor background", "Small beige label", "Standing on a wooden tabletop", "Sobre un fondo blanco", "Auf dem Foto"]) expect(photoWordIn(line), line).not.toBeNull();
    for (const line of ["Rose and warm amber", "Lasts from day to night", "Hand-poured soy wax", "Protects against the cold", "Fond de teint léger"]) expect(photoWordIn(line), line).toBeNull();
    expect(photoWordIn("The Label Tee", "Label Tee")).toBeNull();
    expect(storyProblemText({ kind: "photo", hit: "backdrop" })).toMatch(/describe the photo/);
  });
  it("a description read from a photo keeps the product's facts and loses the photo's", () => {
    const d = "Rose eau de parfum in a faceted glass bottle with a gold cap, standing on a light surface against a soft backdrop. Notes of rose and amber.";
    const clean = withoutPhotoWords(d);
    expect(clean).toMatch(/Rose eau de parfum in a faceted glass bottle with a gold cap/);
    expect(clean).toMatch(/Notes of rose and amber\./);
    expect(clean).not.toMatch(/surface|backdrop/);
    expect(withoutPhotoWords("Photographed on a marble surface.")).toBe("");
  });
});

describe("one-line headlines (supervisor decision)", () => {
  it("the cap height stays 3–4 % of the frame", () => {
    expect(HEADLINE_CAP.max).toBeGreaterThanOrEqual(0.035);
    expect(HEADLINE_CAP.max).toBeLessThanOrEqual(0.04);
    expect(HEADLINE_CAP.min).toBeCloseTo(0.03, 5);
  });
  it("letters per line come from the language registry (~22 Latin, fewer for wider scripts)", () => {
    expect(headlineRule("en").max).toBe(22);
    expect(headlineRule("bn").max).toBeLessThan(22);
    expect(headlineRule("xx").max).toBe(22);
  });
  it("shortens only at a clause (a comma, colon, dash), never inside a phrase; else the product's name", () => {
    const { max, weak } = headlineRule("en");
    expect(shortHeadline("Rose and amber", max)).toBe("Rose and amber");
    expect(shortHeadline("Sandalwood and vanilla, hand-poured", max, "Brass Candle", weak)).toBe("Sandalwood and vanilla");
    expect(shortHeadline("Gold cap: faceted clear glass bottle", max, "Rose Parfum", weak)).toBe("Gold cap");
    // the A8 @live lines cut word by word read "Lasts from day" and "Water resistant to 50": now the name
    expect(shortHeadline("Lasts from day to evening", max, "Rose Eau de Parfum", weak)).toBe("Rose Eau de Parfum");
    expect(shortHeadline("Water resistant to 50 m", max, "Steel Watch", weak)).toBe("Steel Watch");
    expect(shortHeadline("Extraordinarilylongsingleword plus", 12, "Rose Parfum", weak)).toBe("Rose Parfum");
    // a name too long itself keeps its first whole words
    expect(shortHeadline("A very long line of words here", 12, "Amber Candle Large Edition", weak)).toBe("Amber Candle");
    expect(headlineCuts("Soft rose, warm amber — all day", weak)).toEqual(["Soft rose, warm amber — all day", "Soft rose, warm amber", "Soft rose"]);
  });
});

describe("the mood registry", () => {
  it("moods fit the business and its voice, so they vary between shops", () => {
    expect(moodsFor("beauty", "Elegant")).toEqual(["elegant", "calm"]);
    expect(moodsFor("beauty", "Friendly")).not.toContain("elegant");
    expect(moodsFor("food", "Playful")[0]).toBe("playful");
    expect(moodsFor("", "")).toEqual([...MUSIC_MOODS]);
  });
});

describe("single-product Lookbook", () => {
  it("one product's scenes are details and selling points, never numbered looks", () => {
    const slots = sceneSlots("Lookbook", [{ productId: "p1" }], 15);
    expect(slots.every((s) => s.look == null)).toBe(true);
    expect(slots.map((s) => s.kind)).toContain("detail");
    // several products keep their numbered looks
    expect(sceneSlots("Lookbook", [{ productId: "p1" }, { productId: "p2" }], 15).some((s) => s.look)).toBe(true);
  });
});
