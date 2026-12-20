/* (V1, own videos) The owner's video read by FFmpeg: length, upright size, codecs and a cover; unreadable files are
   refused. The test videos are made here with FFmpeg (a few KB, nothing committed or git-ignored is needed). */
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { makeTestVideo, MediaRejected, parseReport, readOwnVideo } from "../index";

describe("readOwnVideo", () => {
  it("reads a tall MP4's length, size and codecs and makes a small cover", async () => {
    const body = await makeTestVideo({ seconds: 4, width: 108, height: 192 });
    expect(body.length).toBeLessThan(200_000);
    const { info, cover } = await readOwnVideo(body);
    expect(info.seconds).toBeGreaterThan(3.5);
    expect(info.seconds).toBeLessThan(4.5);
    expect([info.width, info.height]).toEqual([108, 192]);
    expect(info.videoCodec).toBe("h264");
    expect(info.audioCodec).toBe("aac");
    expect(cover.mime).toBe("image/webp");
    const meta = await sharp(cover.body).metadata();
    expect([meta.width, meta.height]).toEqual([108, 192]);
  }, 60_000);

  it("reads a WebM (VP9) clip", async () => {
    const { info } = await readOwnVideo(await makeTestVideo({ seconds: 2, width: 160, height: 90, format: "webm" }));
    expect(info.videoCodec).toBe("vp9");
    expect([info.width, info.height]).toEqual([160, 90]);
  }, 60_000);

  it("refuses a file that isn't a video", async () => {
    await expect(readOwnVideo(Buffer.from("not a video at all, just some words"))).rejects.toBeInstanceOf(MediaRejected);
  }, 60_000);
});

describe("parseReport", () => {
  it("turns a phone video's stored rotation upright", () => {
    const report = [
      "  Duration: 00:01:02.50, start: 0.000000, bitrate: 9000 kb/s",
      "  Stream #0:0[0x1](und): Video: hevc (Main) (hvc1 / 0x31637668), yuv420p(tv), 1920x1080, 8000 kb/s, 30 fps",
      "      Side data:",
      "        displaymatrix: rotation of -90.00 degrees",
      "  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo",
    ].join("\n");
    expect(parseReport(report)).toEqual({ seconds: 62.5, width: 1080, height: 1920, videoCodec: "hevc", audioCodec: "aac", rotation: 270 });
  });

  it("is null without a video stream", () => {
    expect(parseReport("  Duration: 00:00:03.00\n  Stream #0:0: Audio: mp3, 44100 Hz")).toBeNull();
  });
});
