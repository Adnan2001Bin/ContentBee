/* A8 re-test 3 fixes in shared code: the replies about a new video keep Approve / Reject at hand, the deep link's
   "/start@bot BEE-…" form, captions lose sentences about the photo (not the product), and a new video's music rotates
   away from the video on the post as well as from a thrown-away candidate's. */
import { describe, expect, it } from "vitest";
import { checkCaption, PHOTO_FIX, type CaptionFacts } from "../captions";
import { normalizeLinkCode, videoReplyButtons } from "../telegram";
import { chatTexts } from "../telegram-chat";
import { pickTrack, tracksToAvoid } from "../video";

const facts = (photo: CaptionFacts["photo"] = { own: "Gold Link Watch" }): CaptionFacts => ({ price: 120, region: { currency: "USD", locale: "en-US" }, banned: [], sizes: "", languages: ["en"], photo });

describe("Telegram: the replies about a new video", () => {
  it("carry Approve / Reject while the post waits, and another try when asked", () => {
    const labels = (o: Parameters<typeof videoReplyButtons>[0]) => videoReplyButtons(o).map((b) => b.action);
    expect(labels({ inReview: true, newVideo: true })).toEqual(["approve", "reject", "new_video"]);
    expect(labels({ inReview: true, newVideo: false })).toEqual(["approve", "reject"]);
    // already approved (or sent back): nothing to decide, only another try
    expect(labels({ inReview: false, newVideo: true })).toEqual(["new_video"]);
    expect(labels({ inReview: false, newVideo: false })).toEqual([]);
  });

  it("links with the deep link's payload, also in the /start@bot form", () => {
    expect(normalizeLinkCode("/start BEE-ABC234")).toBe("BEE-ABC234");
    expect(normalizeLinkCode("/start@ContentBeeBot BEE-ABC234")).toBe("BEE-ABC234");
    expect(normalizeLinkCode("/start@ContentBeeBot")).toBeNull();
  });

  it("a workspace with no name yet is named plainly", () => {
    const t = chatTexts("en");
    expect(t.unnamedWorkspace.trim().length).toBeGreaterThan(3);
    expect(t.linked(t.unnamedWorkspace, "Tara Bloom", "Owner")).toMatch(/^✅ Linked to your new ContentBee workspace as Tara Bloom \(Owner\)/);
  });
});

describe("captions: words sell the product, never describe its photo", () => {
  it("a sentence about the backdrop or the surface goes; the rest stays", () => {
    const r = checkCaption("Meet the Gold Link Watch. The dark backdrop and wooden surface make the gold shine.\n\nMessage us to order.", facts(), { max: 2200, money: "$120" });
    expect(r.text).toBe("Meet the Gold Link Watch.\n\nMessage us to order.");
    expect(r.fixes).toContain(PHOTO_FIX);
  });

  it("in other languages of the registry too", () => {
    const r = checkCaption("Un reloj dorado para cada día. En la foto brilla sobre una mesa de madera.", { ...facts(), languages: ["es"] }, { max: 2200, money: null });
    expect(r.text).toBe("Un reloj dorado para cada día.");
  });

  it("a word the product's name or the person already uses stays", () => {
    expect(checkCaption("The Label Tee is back in white.", facts({ own: "Label Tee" }), { max: 2200 }).text).toBe("The Label Tee is back in white.");
    // without the photo check (storyboard lines have their own): unchanged
    expect(checkCaption("The dark backdrop makes the gold shine.", facts(null), { max: 2200 }).text).toBe("The dark backdrop makes the gold shine.");
  });

  it("only photo sentences: nothing usable is left (the caller uses its fallback)", () => {
    expect(checkCaption("Shot on a wooden surface against a dark backdrop.", facts(), { max: 2200 }).text).toBeNull();
  });
});

describe("music: a new video rotates away from the video on the post", () => {
  const tracks = [{ id: "a", mood: "calm" }, { id: "b", mood: "calm" }, { id: "c", mood: "calm" }];
  it("after Keep, the used render's track and the thrown-away candidate's are both avoided", () => {
    // kept: the project points at the used render again (track a); the candidate that went had track b
    const info = { used: { trackId: "a" }, output: { trackId: "a" }, lastTrack: "b" } as Parameters<typeof tracksToAvoid>[0];
    expect(tracksToAvoid(info)).toEqual(["a", "b"]);
    for (let seed = 0; seed < 12; seed++) expect(pickTrack(tracks, "calm", seed, tracksToAvoid(info))?.id).toBe("c");
  });
  it("nothing to avoid without renders", () => {
    expect(tracksToAvoid(null)).toEqual([]);
  });
});
