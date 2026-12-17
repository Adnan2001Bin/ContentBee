/* Real low-res renders (A8): the FFmpeg renderer always (FFmpeg comes with the ffmpeg-static package); the Remotion
   renderer with VIDEO_REMOTION_TESTS=1 (it downloads Chrome Headless Shell once). Tolerant frame comparisons: the
   product in sampled frames matches the plate moved by the camera; a swapped product fails. */
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { checkVideo, type Raw } from "../check";
import { FfmpegRenderer } from "../ffmpeg-renderer";
import { probe } from "../ffmpeg";
import { RemotionRenderer } from "../remotion-renderer";
import { renderInput } from "./fixtures";

const OUT = process.env.VIDEO_TEST_OUT;

async function hueShift(r: Raw, deg: number): Promise<Raw> {
  const { data, info } = await sharp(r.data, { raw: { width: r.width, height: r.height, channels: 4 } }).modulate({ hue: deg }).raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: 4 };
}

async function tmpFile(buf: Buffer, name: string) {
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const f = join(await mkdtemp(join(tmpdir(), "cb-vt-")), name);
  await writeFile(f, buf);
  return f;
}

describe("FFmpeg renderer (low res)", () => {
  it("renders a 6 s 9:16 video whose product frames match the plates; a swapped product fails", async () => {
    const { input, probes } = await renderInput(270, 480);
    const progress: number[] = [];
    const r = await new FfmpegRenderer().render(input, (p) => progress.push(p));
    if (OUT) await writeFile(`${OUT}/ffmpeg-lowres.mp4`, r.mp4);
    const info = await probe(await tmpFile(r.mp4, "a.mp4"));
    expect(info.width).toBe(270);
    expect(info.height).toBe(480);
    expect(info.seconds).toBeGreaterThan(5.8);
    expect(info.seconds).toBeLessThan(6.3);
    expect(info.audio).toBe(true);
    expect(progress.at(-1)).toBe(1);
    const check = await checkVideo(r.mp4, probes, { width: 270, height: 480 });
    console.log("ffmpeg check", check);
    expect(check.status).toBe("pass");
    expect(check.frames).toBe(3);
    // the same frames against another product's pixels: far off
    const swapped = probes.map((p, i) => ({ ...p, reference: probes[(i + 1) % probes.length].reference }));
    const bad = await checkVideo(r.mp4, swapped, { width: 270, height: 480 });
    console.log("ffmpeg swapped", bad);
    expect(bad.status).toBe("fail");
    // the right product, recoloured (a redraw that "improves" it): also fails
    const recoloured = await Promise.all(probes.map(async (p) => ({ ...p, reference: await hueShift(p.reference, 35) })));
    const tinted = await checkVideo(r.mp4, recoloured, { width: 270, height: 480 });
    console.log("ffmpeg recoloured", tinted);
    expect(tinted.status).toBe("fail");
  }, 120_000);
});

describe.skipIf(process.env.VIDEO_REMOTION_TESTS !== "1")("Remotion renderer (low res)", () => {
  it("renders the template and passes the frame check", async () => {
    const { input, probes } = await renderInput(270, 480);
    const r = await new RemotionRenderer({ concurrency: 1 }).render(input);
    if (OUT) await writeFile(`${OUT}/remotion-lowres.mp4`, r.mp4);
    const info = await probe(await tmpFile(r.mp4, "b.mp4"));
    expect(info.width).toBe(270);
    expect(info.seconds).toBeGreaterThan(5.8);
    const check = await checkVideo(r.mp4, probes, { width: 270, height: 480 });
    console.log("remotion check", check);
    expect(check.status).toBe("pass");
    const swapped = probes.map((p, i) => ({ ...p, reference: probes[(i + 1) % probes.length].reference }));
    expect((await checkVideo(r.mp4, swapped, { width: 270, height: 480 })).status).toBe("fail");
  }, 600_000);
});
