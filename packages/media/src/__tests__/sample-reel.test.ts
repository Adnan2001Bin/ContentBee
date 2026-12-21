/* (V1 fix round 1) The demo's sample Reel (shared fixture, made by scripts/make-sample-reel.ts): a few KB, read by the
   same FFmpeg code as an upload, its stated facts and cover match the bytes, and it passes every enabled platform's
   Reel checks (rules from the registry), so the demo's Reels never fail at publish time. Every demo post that is a
   video post and not yet out carries it. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as F from "@contentbee/shared/fixtures";
import { registry } from "@contentbee/shared/platforms/registry";
import { isVideoFormat, ownVideoChecks, ownVideoOf } from "@contentbee/shared/rules/own-video";
import { validateAgainstManifest } from "@contentbee/shared/platforms/validate";
import { readOwnVideo } from "../index";

describe("the demo's sample Reel", () => {
  const body = Buffer.from(F.SAMPLE_REEL.base64, "base64");

  it("is a few KB and its stated facts are the file's", async () => {
    expect(body.length).toBe(F.SAMPLE_REEL.bytes);
    expect(body.length).toBeLessThan(10_000);
    expect(createHash("sha256").update(body).digest("hex")).toBe(F.SAMPLE_REEL.sha256);
    const { info, cover } = await readOwnVideo(body);
    expect(info).toMatchObject({ width: F.SAMPLE_REEL.width, height: F.SAMPLE_REEL.height, videoCodec: F.SAMPLE_REEL.codec });
    expect(info.seconds).toBeCloseTo(F.SAMPLE_REEL.seconds, 0);
    expect(cover).toMatchObject({ mime: F.SAMPLE_REEL.cover.mime, width: F.SAMPLE_REEL.cover.width, height: F.SAMPLE_REEL.cover.height });
  }, 60_000);

  it("passes every enabled platform's Reel checks and the publish-time validation", () => {
    const facts = ownVideoOf([F.sampleReelMedia()])!;
    for (const m of registry.enabled().filter((x) => x.formats.includes("reel"))) {
      expect(ownVideoChecks(m, "reel", facts).filter((c) => c.status === "fail"), m.id).toEqual([]);
      const media = [{ kind: "video" as const, ratio: `${F.SAMPLE_REEL.width}:${F.SAMPLE_REEL.height}`, sizeMB: F.SAMPLE_REEL.bytes / 1024 / 1024, type: "mp4", durationSec: F.SAMPLE_REEL.seconds }];
      expect(validateAgainstManifest(m, { id: "p", platform: m.id, format: "reel", caption: "Hi", media }).ok, m.id).toBe(true);
    }
  });

  it("every demo video post that is not out yet has it (no seeded Reel without a video)", () => {
    const waiting = F.posts.filter((p) => isVideoFormat(p.format) && !["published"].includes(p.status));
    expect(waiting.length).toBeGreaterThan(0);
    for (const p of waiting) expect(p.media?.some((m) => m.id === F.SAMPLE_REEL_ID && m.kind === "video"), p.id).toBe(true);
  });
});
