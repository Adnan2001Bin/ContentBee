/* (I1, own images; DECISIONS 2026-12-24) The owner's own photos, never changed: each platform's photo rules from its
   manifest as plain warnings, what a post still needs from the owner, approving without media (a text post on the
   platforms that take one), the caption made for text, the gate lines and the Telegram buttons. */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import { validateAgainstManifest } from "../../platforms/validate";
import type { PlatformManifest } from "../../platforms/types";
import { MB } from "../media";
import {
  askText, carouselMin, mediaNeedOf, mediaWordIn, needAction, needText, ownPhotoChecks, photoWarnings, pickPhotos, pictureWordsIn, postMediaNeed, shapeInRange, shapeRange, textPostFits, textPostNeedsEdit, textPostText, textPostCaption, textPostNote, textPostPlan,
} from "../own-photo";
import { qualityChecks } from "../quality";
import { submitProblem } from "../posts";
import { approveButtonsFor } from "../telegram";

const fb = registry.manifest("facebook");
const ig = registry.manifest("instagram");
const m = (id: string) => registry.manifest(id as "facebook");
const name = (id: string) => registry.manifest(id as "facebook").name;
const square = { width: 1080, height: 1080, bytes: 2 * MB, mime: "image/jpeg" };
const tall = { width: 1080, height: 1920, bytes: 2 * MB, mime: "image/jpeg" };

describe("shape and size checks come from each manifest (never a fix)", () => {
  it("a shape range is said from the narrowest to the widest listed ratio", () => {
    expect(shapeRange(ig.media.image!.ratios)).toBe("between 4:5 and 1.91:1");
    expect(shapeRange(["1:1"])).toBe("1:1");
    expect(shapeInRange(1080, 1350, ig.media.image!.ratios)).toBe(true);
    expect(shapeInRange(1080, 1920, ig.media.image!.ratios)).toBe(false);
    expect(shapeInRange(1080, 1920, fb.media.image!.ratios)).toBe(true);
  });
  it("a 9:16 photo: Instagram says what it needs; Facebook takes it", () => {
    const igc = ownPhotoChecks(ig, "image", tall);
    expect(igc.find((c) => c.status === "fail")?.note).toBe("Instagram feed photos must be between 4:5 and 1.91:1; this one is 9:16.");
    expect(ownPhotoChecks(fb, "image", tall).every((c) => c.status === "pass")).toBe(true);
  });
  it("file size, file type and width from the manifest; a carousel names the photo", () => {
    expect(ownPhotoChecks(ig, "image", { ...square, bytes: 9 * MB }).find((c) => c.status === "fail")?.note).toBe("Instagram feed photos can be up to 8 MB; this one is 9.0 MB.");
    expect(ownPhotoChecks(ig, "image", { ...square, mime: "image/png" }).find((c) => c.status === "fail")?.note).toBe("Instagram feed photos must be JPEG; this one is PNG.");
    expect(ownPhotoChecks(fb, "image", { ...square, mime: "image/png" }).every((c) => c.status === "pass")).toBe(true);
    expect(ownPhotoChecks(ig, "image", { width: 300, height: 300, bytes: 1000, mime: "image/jpeg" }).find((c) => c.status === "warn")?.note).toMatch(/at least 320 pixels wide; this one is 300, so it may look blurry/);
    expect(ownPhotoChecks(ig, "carousel", tall, { n: 2, of: 3 }).find((c) => c.status === "fail")?.note).toBe("Instagram carousel photos must be between 4:5 and 1.91:1; photo 2 is 9:16.");
    const big: PlatformManifest = { ...fb, media: { ...fb.media, image: { ...fb.media.image!, maxEdge: 2048 } } };
    expect(ownPhotoChecks(big, "image", { ...square, width: 4000, height: 3000 }).find((c) => c.status === "fail")?.note).toMatch(/at most 2048 pixels on the long side; this one is 4000/);
  });
  it("photoWarnings lists one line per platform and problem; blocks marks a platform that refuses it", () => {
    const w = photoWarnings(["facebook", "instagram"], "image", [tall], m);
    expect(w).toEqual([{ platform: "instagram", text: "Instagram feed photos must be between 4:5 and 1.91:1; this one is 9:16.", blocks: true }]);
    expect(photoWarnings(["facebook", "instagram"], "text", [tall], m)).toEqual([]);
    expect(photoWarnings(["facebook", "instagram"], "image", [square], m)).toEqual([]);
  });
  it("the publish check (validateAgainstManifest) says the same and refuses a photo post with no photo", () => {
    const ref = { kind: "image" as const, ratio: "1080:1920", sizeMB: 1.2, type: "jpeg", width: 1080, height: 1920 };
    const v = validateAgainstManifest(ig, { platform: "instagram", format: "image", caption: "Hi", media: [ref] } as never);
    expect(v.issues.map((e) => e.message)).toContain("Instagram feed photos must be between 4:5 and 1.91:1; this one is 9:16.");
    const none = validateAgainstManifest(ig, { platform: "instagram", format: "image", caption: "Hi", media: [] } as never);
    expect(none.issues.map((e) => e.code)).toContain("media_missing");
    expect(none.issues.find((e) => e.code === "media_missing")!.message).toMatch(/no photo yet/);
  });
});

describe("what a post needs from the owner", () => {
  const manifests = [fb, ig];
  it("engine off: a photo post without a photo needs one; a carousel needs the platforms' minimum; a text post nothing", () => {
    expect(mediaNeedOf({ format: "image", media: [] }, { imageEngine: false, manifests })).toEqual({ kind: "photo", count: 1, have: 0 });
    expect(mediaNeedOf({ format: "image", media: [{ kind: "image" }] }, { imageEngine: false, manifests })).toBeNull();
    expect(carouselMin(manifests)).toBe(2);
    expect(mediaNeedOf({ format: "carousel", media: [{ kind: "image" }] }, { imageEngine: false, manifests })).toEqual({ kind: "photo", count: 2, have: 1 });
    expect(mediaNeedOf({ format: "text", media: [] }, { imageEngine: false, manifests })).toBeNull();
    expect(mediaNeedOf({ format: "story", media: [] }, { imageEngine: false, manifests })).toEqual({ kind: "photo_or_video", count: 1, have: 0 });
  });
  it("a Reel needs the owner's video either way; with the engine on, photo posts need nothing", () => {
    expect(mediaNeedOf({ format: "reel", media: [] }, { imageEngine: true, manifests })).toEqual({ kind: "video", count: 1, have: 0 });
    expect(mediaNeedOf({ format: "reel", media: [{ kind: "video" }] }, { imageEngine: false, manifests })).toBeNull();
    expect(mediaNeedOf({ format: "image", media: [] }, { imageEngine: true, manifests })).toBeNull();
  });
  it("a post that is out or on its way needs nothing", () => {
    expect(postMediaNeed({ status: "published", format: "image", platforms: ["facebook"], media: [] }, false, m)).toBeNull();
    expect(postMediaNeed({ status: "review", format: "image", platforms: ["facebook"], media: [] }, false, m)).not.toBeNull();
  });
  it("the words: the need, the button and the ask", () => {
    expect(needText({ kind: "photo", count: 1, have: 0 })).toBe("This post needs a photo.");
    expect(needText({ kind: "photo", count: 2, have: 1 })).toBe("This carousel needs at least 2 photos (it has 1).");
    expect(needAction({ kind: "photo", count: 1, have: 0 })).toBe("Add a photo");
    expect(needAction({ kind: "video", count: 1, have: 0 })).toBe("Add a video");
    const note = textPostNote(textPostPlan(["facebook", "instagram"], m), name);
    expect(askText({ title: "Linen dress", need: { kind: "photo", count: 1, have: 0 }, when: "Fri 18:00", note })).toBe(
      "“Linen dress” needs a photo before it can go out (Fri 18:00). Add it in the app, or approve it without one. Instagram needs a photo or video, so this post goes to Facebook only, as a text post.",
    );
    expect(askText({ title: "Reel", need: { kind: "video", count: 1, have: 0 }, when: null, note: null })).toBe("“Reel” needs your video before it can go out. Upload it in the app.");
  });
});

describe("approving without media: a text post where the platforms take one", () => {
  it("Facebook takes text-only posts (manifest), Instagram doesn't: Instagram is skipped and said so", () => {
    expect(fb.text.textOnlyPosts).toBe(true);
    expect(ig.text.textOnlyPosts).toBe(false);
    const plan = textPostPlan(["facebook", "instagram"], m);
    expect(plan).toEqual({ keep: ["facebook"], skip: ["instagram"] });
    expect(textPostNote(plan, name)).toBe("Instagram needs a photo or video, so this post goes to Facebook only, as a text post.");
  });
  it("no platform takes text: it can't be approved without media, and the note says why", () => {
    const plan = textPostPlan(["instagram"], m);
    expect(plan.keep).toEqual([]);
    expect(textPostNote(plan, name)).toBe("None of this post's platforms takes a text-only post (Instagram needs a photo or video), so it can't be approved without one.");
    expect(textPostNote(textPostPlan(["facebook"], m), name)).toBe("It goes out as a text post on Facebook.");
  });
  it("the caption for text loses the sentences that point at a picture (registry words, any language)", () => {
    expect(textPostCaption("Our linen dress is back. Swipe to see every colour! Order by message.")).toBe("Our linen dress is back. Order by message.");
    expect(textPostCaption("Nuevo vestido de lino. Mira la foto y escríbenos.\n\nEnvío gratis.")).toBe("Nuevo vestido de lino.\n\nEnvío gratis.");
    expect(textPostCaption("See the photo!")).toBe("See the photo!");
    expect(mediaWordIn("Pictured: the blue one")).not.toBeNull();
    expect(mediaWordIn("A label on every bottle")).toBeNull();
  });
  it("(fix round 1) a text post never mentions photos or their absence: the AI's version that brings a picture word in falls back to code's", () => {
    const original = "Our linen dress is back. Swipe to see every colour! Message us to order.";
    // the live run's opening line (Claude Haiku, 2026-12-24)
    const live = "Ready for a wardrobe upgrade that needs no photo to win you over? Our linen dress is back. Message us to order.";
    expect(pictureWordsIn(live)).toEqual(["photo"]);
    expect(textPostFits(original, live)).toBe(false);
    expect(textPostText(original, live)).toEqual({ text: "Our linen dress is back. Message us to order.", by: "code" });
    for (const bad of ["No pictures needed: our linen dress is back.", "Our linen dress is back, image or not.", "Even without a pic, you'll love it.", "Sin foto, pero con estilo.", "ছবি ছাড়াই আমাদের লিনেন পোশাক ফিরে এসেছে।", "Pictured: our linen dress."]) {
      expect(textPostFits(original, bad), bad).toBe(false);
      expect(textPostText(original, bad).by).toBe("code");
    }
    const good = "Our linen dress is back, light and breezy for warm days. Message us to order.";
    expect(textPostText(original, good)).toEqual({ text: good, by: "ai" });
    // a picture word the business itself writes about may stay; one from a sentence pointing at the picture may not
    expect(textPostFits("Book your family photo session. Swipe to see more.", "Book your family photo session today.")).toBe(true);
    expect(textPostFits("Linen dress. See the photo!", "No photo, just a great linen dress.")).toBe(false);
    // no AI (off, failed): code's version, which only removes sentences
    expect(textPostText(original, null)).toEqual({ text: "Our linen dress is back. Message us to order.", by: "code" });
    expect(pictureWordsIn(textPostCaption(original))).toEqual([]);
    // (LI1 live test) a caption that points at no picture goes out exactly as approved, whatever the AI wrote
    const plain = "Not sure when to post? PostPilot now suggests the best time for each channel.\n\nSign up to get started.";
    expect(textPostNeedsEdit(plain)).toBe(false);
    expect(textPostNeedsEdit(original)).toBe(true);
    expect(textPostText(plain, "Struggling to decide when your next post should go live?")).toEqual({ text: plain, by: "kept" });
    expect(textPostText(plain, null)).toEqual({ text: plain, by: "kept" });
  });
});

describe("the gate with the owner's photos (image engine off)", () => {
  const base = { captions: { en: "Linen dress, made here." }, hashtags: [], ratio: "", product: null, region: { currency: "USD", locale: "en-US" }, banned: [], tone: "", ownImages: true };
  it("no photo: 'Your photo is added' fails with fix media, which never stops Send for approval", () => {
    const checks = qualityChecks({ ...base, manifest: ig, format: "image", photos: [] });
    const miss = checks.find((c) => c.label === "Your photo is added")!;
    expect(miss).toMatchObject({ status: "fail", fix: "media" });
    expect(miss.note).toMatch(/Instagram needs a photo or video/);
    const fbMiss = qualityChecks({ ...base, manifest: fb, format: "image", photos: [] }).find((c) => c.label === "Your photo is added")!;
    expect(fbMiss.note).toMatch(/approve the post without one: it then goes to Facebook as a text post/);
    expect(submitProblem([{ platform: "instagram", checks }], base.captions, name)).toBeNull();
  });
  it("a 9:16 photo: Instagram's line fails with its sentence; the ratio line of the engine is gone; a text post has no photo lines", () => {
    const checks = qualityChecks({ ...base, manifest: ig, format: "image", photos: [tall] });
    expect(checks.find((c) => c.status === "fail")?.note).toBe("Instagram feed photos must be between 4:5 and 1.91:1; this one is 9:16.");
    expect(checks.some((c) => c.fix === "ratio")).toBe(false);
    const text = qualityChecks({ ...base, manifest: fb, format: "text", photos: [] });
    expect(text.some((c) => /photo/i.test(c.label))).toBe(false);
  });
  it("a carousel with one photo asks for more", () => {
    const checks = qualityChecks({ ...base, manifest: ig, format: "carousel", photos: [square] });
    expect(checks.find((c) => /Carousel has/.test(c.label))).toMatchObject({ status: "fail", fix: "media" });
  });
});

describe("planning picks the owner's photos that fit", () => {
  it("the first photo that fits every platform; a carousel up to the maximum; none without photos", () => {
    const photos = [{ id: "t", ...tall }, { id: "s", ...square }, { id: "s2", ...square }];
    expect(pickPhotos(photos, "image", [fb, ig]).map((p) => p.id)).toEqual(["s"]);
    expect(pickPhotos(photos, "image", [fb]).map((p) => p.id)).toEqual(["t"]);
    expect(pickPhotos(photos, "carousel", [fb, ig]).map((p) => p.id)).toEqual(["s", "s2", "t"]);
    expect(pickPhotos([], "image", [fb])).toEqual([]);
    expect(pickPhotos(photos, "reel", [fb])).toEqual([]);
  });
});

describe("Telegram buttons", () => {
  it("engine off: no New image; a post that needs a photo offers Approve as text post (or no approve at all)", () => {
    const off = approveButtonsFor({ format: "image", imageEngine: false });
    expect(off.map((b) => b.action)).not.toContain("new_image");
    expect(approveButtonsFor({ format: "image" }).map((b) => b.action)).toContain("new_image");
    const need = approveButtonsFor({ format: "image", imageEngine: false, needsMedia: true, textOk: true }).map((b) => b.action);
    expect(need).toContain("approve_text");
    expect(need).not.toContain("approve");
    expect(approveButtonsFor({ format: "image", imageEngine: false, needsMedia: true, textOk: false }).map((b) => b.action)).not.toContain("approve");
  });
});
