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
import { LOOKS } from "@contentbee/shared/rules/looks";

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

describe("A8.5: a look on the FFmpeg fallback; the product's known uniform gain", () => {
  it("draws the look's type, passes with the composer's gain; a gain beyond the cap, a warp or a recolour fails", async () => {
    const gain = [0.93, 0.94, 0.95] as const;
    const { input, probes } = await renderInput(270, 480, ["zoom_in", "pan_left", "zoom_out"], { gain });
    const look = { family: "luxe_dark" as const, type: LOOKS.luxe_dark.type, accent: "#d4af37", light: "#fff2c8", priceFill: "#d4af37", priceInk: "#141414", ambient: { kind: "dust" as const, seed: 1, sweep: true, haze: false }, calm: true };
    const ink = { head: { colour: "#ffffff", scrim: { colour: "#000000", alpha: 0.4 }, contrast: 7 }, row: { colour: "#ffffff", scrim: null, contrast: 6 } };
    const r = await new FfmpegRenderer().render({ ...input, look, scenes: input.scenes.map((s) => ({ ...s, ink, latin: true })) });
    if (OUT) await writeFile(`${OUT}/ffmpeg-look.mp4`, r.mp4);
    const ok = await checkVideo(r.mp4, probes, { width: 270, height: 480 });
    console.log("look gain check", ok);
    expect(ok.status).toBe("pass");
    // the same frames without the known gain: the product's light differs a little (still near), and far with more
    expect((await checkVideo(r.mp4, probes.map((p) => ({ ...p, gain: [1.2, 1.2, 1.2] as const })), { width: 270, height: 480 })).status).toBe("fail");
    const recoloured = await Promise.all(probes.map(async (p) => ({ ...p, reference: await hueShift(p.reference, 35) })));
    expect((await checkVideo(r.mp4, recoloured, { width: 270, height: 480 })).status).toBe("fail");
    // a warp: the product squeezed to 65 % of its height, across its stripes (a redraw that "reshapes" it)
    const warped = await Promise.all(probes.map(async (p) => {
      // (one resize per sharp pipeline: squeeze, then pad back to the box)
      const squeezed = await sharp(p.reference.data, { raw: { width: p.reference.width, height: p.reference.height, channels: 4 } }).resize(p.reference.width, Math.round(p.reference.height * 0.65), { fit: "fill" }).png().toBuffer();
      const { data, info } = await sharp(squeezed).resize(p.reference.width, p.reference.height, { fit: "contain", position: "top", background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer({ resolveWithObject: true });
      return { ...p, reference: { data, width: info.width, height: info.height, channels: 4 } };
    }));
    expect((await checkVideo(r.mp4, warped, { width: 270, height: 480 })).status).toBe("fail");
  }, 180_000);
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
