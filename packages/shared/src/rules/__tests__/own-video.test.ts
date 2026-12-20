/* (V1, own videos; DECISIONS 2026-12-20) The owner's own video: the platform checks per placement (from the registry),
   the format a video post takes, the gate lines, Autopilot waiting for the video, the publish-time validation and the
   Telegram buttons (no "New video" while the video maker is off). */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import { validateAgainstManifest } from "../../platforms/validate";
import type { PlatformManifest } from "../../platforms/types";
import { autopilotDecision, RECOMMENDED_RULES } from "../automation";
import { durationText, formatForMedia, NO_VIDEO_CHECK, ownVideoChecks, ownVideoOf, videoFormatChoices, videoFormatFor, videoRuleFor, WAITING_FOR_VIDEO } from "../own-video";
import { qualityChecks } from "../quality";
import { approveButtonsFor } from "../telegram";
import { MB } from "../media";

const fb = registry.manifest("facebook");
const ig = registry.manifest("instagram");
const enabled = registry.enabled();
const tall = { seconds: 20, width: 1080, height: 1920, bytes: 12 * MB, mime: "video/mp4", codec: "h264" };

describe("platform rules per placement come from each manifest", () => {
  it("every enabled platform that posts Reels has a Reel rule with containers and codecs", () => {
    for (const m of enabled.filter((x) => x.formats.includes("reel"))) {
      const r = videoRuleFor(m, "reel")!;
      expect(r.minSec).toBeGreaterThan(0);
      expect(r.maxSec).toBeGreaterThan(r.minSec);
      expect(r.containers).toContain("mp4");
      expect(r.codecs).toContain("h264");
    }
  });
  it("a placement a platform doesn't have has no rule; a format without its own rule falls back to the general video rule", () => {
    expect(videoRuleFor(ig, "video")).toBeNull();
    expect(videoRuleFor(fb, "video")?.maxSec).toBeGreaterThan(videoRuleFor(fb, "reel")!.maxSec);
    const plain: PlatformManifest = { ...fb, media: { ...fb.media, videoFormats: undefined } };
    expect(videoRuleFor(plain, "reel")).toMatchObject({ ratios: fb.media.video!.ratios, minSec: fb.media.video!.minSec });
  });
});

describe("ownVideoChecks", () => {
  it("passes a tall 20-second H.264 MP4 on every enabled platform's Reels", () => {
    for (const m of enabled.filter((x) => x.formats.includes("reel"))) {
      const lines = ownVideoChecks(m, "reel", tall);
      expect(lines.length).toBeGreaterThanOrEqual(4);
      expect(lines.every((l) => l.status === "pass")).toBe(true);
    }
  });

  it("says a too-long video fails with a friendly fix", () => {
    const long = { ...tall, seconds: 120 };
    const [len] = ownVideoChecks(fb, "reel", long);
    expect(len.status).toBe("fail");
    expect(len.note).toBe("Facebook Reels need 3–90 seconds; yours is 2 minutes. Trim it and upload it again.");
    // the same video fits a feed video and Instagram Reels (longer limits)
    expect(ownVideoChecks(fb, "video", long).every((l) => l.status === "pass")).toBe(true);
    expect(ownVideoChecks(ig, "reel", long)[0].status).toBe("pass");
  });

  it("too short, wrong shape, too big, wrong type and codec each say what to do", () => {
    expect(ownVideoChecks(ig, "reel", { ...tall, seconds: 1.5 })[0].note).toMatch(/Instagram Reels need 3 seconds to 15 minutes; yours is 2 seconds\. Use a longer clip/);
    const wide = ownVideoChecks(fb, "reel", { ...tall, width: 1920, height: 1080 }).find((l) => l.label.startsWith("Shape"))!;
    expect(wide).toMatchObject({ status: "fail" });
    expect(wide.note).toMatch(/Facebook Reels need 9:16; yours is 16:9 \(wide\)\. Crop it to 9:16/);
    // Instagram takes any shape but 9:16 fills the screen: a tip, not a failure
    expect(ownVideoChecks(ig, "reel", { ...tall, width: 1080, height: 1080 }).find((l) => l.label.startsWith("Shape"))!).toMatchObject({ status: "warn" });
    expect(ownVideoChecks(ig, "reel", { ...tall, bytes: 400 * MB }).find((l) => l.label.startsWith("File size"))!.note).toMatch(/up to 300 MB; yours is 400 MB/);
    expect(ownVideoChecks(ig, "reel", { ...tall, mime: "video/webm", codec: "vp9" }).filter((l) => l.status === "fail").map((l) => l.note)).toEqual([
      "Instagram Reels need MP4 or MOV; yours is WEBM. Save it as MP4 and upload it again.",
      "Instagram Reels need H.264 or HEVC (H.265) video; yours is VP9. Export it as H.264 and upload it again.",
    ]);
  });

  it("skips what isn't known (the demo can't read the codec) instead of guessing", () => {
    const lines = ownVideoChecks(ig, "reel", { seconds: null, width: null, height: null, bytes: 5 * MB, mime: "video/mp4", codec: null });
    expect(lines.map((l) => l.label.split(" ")[0])).toEqual(["File", "File"]);
  });

  it("a platform without the placement says so", () => {
    expect(ownVideoChecks(ig, "video", tall)).toEqual([expect.objectContaining({ status: "fail", label: "Instagram takes this video" })]);
  });

  it("durations read naturally", () => {
    expect([durationText(1), durationText(45), durationText(60), durationText(90), durationText(900)]).toEqual(["1 second", "45 seconds", "1 minute", "1 min 30 s", "15 minutes"]);
  });
});

describe("the format of a post with the owner's video", () => {
  it("is a Reel when every platform takes Reels; a feed video only when asked and every platform takes it", () => {
    expect(videoFormatFor([fb, ig])).toBe("reel");
    expect(videoFormatFor([fb, ig], "video")).toBe("reel");
    expect(videoFormatFor([fb], "video")).toBe("video");
    expect(videoFormatChoices([fb])).toEqual(["reel", "video"]);
    expect(videoFormatChoices([ig])).toEqual(["reel"]);
  });
  it("formatForMedia: a video makes a video post; photos make a video idea a photo post; no media keeps the idea", () => {
    expect(formatForMedia("image", [{ kind: "video" }], [fb, ig])).toBe("reel");
    expect(formatForMedia("reel", [{ kind: "image" }], [fb, ig])).toBe("image");
    expect(formatForMedia("reel", [{ kind: "image" }, { kind: "image" }], [fb, ig])).toBe("carousel");
    expect(formatForMedia("reel", [], [fb, ig])).toBe("reel");
    expect(formatForMedia("carousel", [{ kind: "image" }], [fb, ig])).toBe("carousel");
  });
  it("ownVideoOf reads the first video in the media", () => {
    expect(ownVideoOf([{ kind: "image" }])).toBeNull();
    expect(ownVideoOf([{ kind: "video", seconds: 12, width: 720, height: 1280, bytes: 9, mime: "video/quicktime", codec: "hevc" }])).toEqual({ seconds: 12, width: 720, height: 1280, bytes: 9, mime: "video/quicktime", codec: "hevc" });
  });
});

describe("the quality gate", () => {
  const base = { captions: { en: "Hello" }, hashtags: ["#a", "#b", "#c"], ratio: "9:16", product: null, region: { currency: "EUR", locale: "de-DE" }, banned: [], tone: "Warm" };
  it("the owner's video replaces the image lines with the placement's checks", () => {
    const checks = qualityChecks({ ...base, manifest: ig, format: "reel", ownVideo: tall, photo: { width: 1080, height: 1920 } });
    expect(checks.some((c) => c.label.startsWith("Image ratio"))).toBe(false);
    expect(checks.filter((c) => /Instagram Reels/.test(c.label)).every((c) => c.status === "pass")).toBe(true);
  });
  it("a failing video fails the gate with the fix", () => {
    const checks = qualityChecks({ ...base, manifest: fb, format: "reel", ownVideo: { ...tall, seconds: 120 } });
    expect(checks.find((c) => c.status === "fail")?.note).toMatch(/Facebook Reels need 3–90 seconds; yours is 2 minutes/);
  });
  it("a Reel or video post without a video fails 'Your video is uploaded'; an image post doesn't", () => {
    expect(qualityChecks({ ...base, manifest: ig, format: "reel" })).toContainEqual(NO_VIDEO_CHECK);
    expect(qualityChecks({ ...base, manifest: fb, format: "video" })).toContainEqual(NO_VIDEO_CHECK);
    expect(qualityChecks({ ...base, manifest: ig, format: "image", ratio: "4:5" })).not.toContainEqual(NO_VIDEO_CHECK);
  });
});

describe("Autopilot and publishing never send an empty video post", () => {
  const rules = { ...RECOMMENDED_RULES, formats: { ...RECOMMENDED_RULES.formats, reel: true, video: true } };
  const post = { format: "reel" as const, score: 95, title: "Linen dress", captions: { en: "Soft linen for warm days." }, step: null };
  it("a Reel without the owner's video waits for it", () => {
    expect(autopilotDecision({ ...post, hasOwnVideo: false }, { id: ig.id, name: ig.name }, "autopilot", rules)).toEqual({ auto: false, reason: WAITING_FOR_VIDEO });
    expect(autopilotDecision({ ...post, hasOwnVideo: true }, { id: ig.id, name: ig.name }, "autopilot", rules).auto).toBe(true);
  });
  it("the adapters' check refuses a video post with no video, and checks the placement's length and type", () => {
    const pp = { id: "p", platform: fb.id, format: "reel" as const, caption: "Hi", media: [] };
    expect(validateAgainstManifest(fb, pp).issues[0]).toMatchObject({ code: "media_missing", message: expect.stringMatching(/no video yet/) });
    const long = { ...pp, media: [{ kind: "video" as const, ratio: "1080:1920", sizeMB: 20, type: "mp4", durationSec: 120 }] };
    expect(validateAgainstManifest(fb, long).issues.map((i) => i.code)).toEqual(["video_length"]);
    expect(validateAgainstManifest(fb, { ...long, format: "video" }).ok).toBe(true);
    expect(validateAgainstManifest(ig, { ...long, platform: ig.id, media: [{ ...long.media[0], type: "webm", durationSec: 30 }] }).issues.map((i) => i.code)).toEqual(["media_type"]);
    expect(validateAgainstManifest(ig, { ...long, platform: ig.id, media: [{ ...long.media[0], type: "quicktime", durationSec: 30 }] }).ok).toBe(true);
  });
});

describe("Telegram buttons", () => {
  it("a video post gets Approve, Edit, Reject and Change time: no New image and no New video", () => {
    const actions = approveButtonsFor({ format: "reel" }).map((b) => b.action);
    expect(actions).toEqual(["approve", "edit", "reject", "change_time"]);
    expect(approveButtonsFor({ format: "image", hasVideo: true }).map((b) => b.action)).not.toContain("new_video");
    // only with the video maker switched on (VIDEO_MAKER_ENABLED)
    expect(approveButtonsFor({ format: "reel", videoMaker: true }).map((b) => b.action)).toContain("new_video");
    expect(approveButtonsFor({ format: "image" }).map((b) => b.action)).toContain("new_image");
  });
});
