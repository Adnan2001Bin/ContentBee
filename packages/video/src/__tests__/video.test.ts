/* Unit tests for the video package: the music library and envelope, the fake renderer, the frame comparison. */
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { musicGain } from "@contentbee/shared/rules/video";
import { compareFrame, type Raw } from "../check";
import { FakeRenderer, TINY_MP4 } from "../fake-renderer";
import { probe } from "../ffmpeg";
import { applyEnvelope, loadMusicLibrary, prepareMusic } from "../music";
import { renderInput } from "./fixtures";

const MUSIC = join(__dirname, "../../../../test-assets/music");

describe("music library", () => {
  it("reads tracks.json, skips unknown moods and files outside the folder", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cb-mus-"));
    await writeFile(join(dir, "a.mp3"), "x");
    await writeFile(join(dir, "b.mp3"), "x");
    await writeFile(join(dir, "c.mp3"), "x");
    await writeFile(join(dir, "tracks.json"), JSON.stringify([{ file: "a.mp3", mood: "calm", title: "A" }, { file: "b.mp3", mood: "loud" }, { file: "../x.mp3", mood: "calm" }, { file: "missing.mp3", mood: "calm" }, { file: "c.mp3", mood: "elegant", title: "A" }]));
    const t = loadMusicLibrary(dir);
    // the studio picks by title: a second "A" becomes "A (2)"
    expect(t.map((x) => [x.id, x.mood, x.title])).toEqual([["a", "calm", "A"], ["c", "elegant", "A (2)"]]);
  });

  it("falls back to <mood>-NN file names without an index", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cb-mus-"));
    for (const f of ["upbeat-01.mp3", "elegant-02.m4a", "noise-01.mp3", "readme.txt"]) await writeFile(join(dir, f), "x");
    expect(loadMusicLibrary(dir).map((t) => `${t.mood}:${t.title}`).sort()).toEqual(["elegant:Elegant 2", "upbeat:Upbeat 1"]);
    expect(loadMusicLibrary(join(dir, "nope"))).toEqual([]);
  });

  it("applies the shared envelope sample by sample", () => {
    const rate = 100;
    const s = new Float32Array(2 * rate * 4).fill(1);
    applyEnvelope(s, 4, [0, 2], rate);
    for (const t of [0, 0.3, 1, 2.2, 3.9]) {
      const i = Math.round(t * rate);
      expect(s[2 * i]).toBeCloseTo(musicGain(i / rate, 4, [0, 2]), 5);
      expect(s[2 * i + 1]).toBe(s[2 * i]);
    }
  });

  it.skipIf(!loadMusicLibrary(MUSIC).length)("prepares a real track: cut to length, AAC", async () => {
    const t = loadMusicLibrary(MUSIC);
    expect(t.length).toBe(16);
    const m4a = await prepareMusic(t[0].file, 6, [0, 2, 4]);
    const f = join(await mkdtemp(join(tmpdir(), "cb-mus-")), "m.m4a");
    await writeFile(f, m4a);
    const info = await probe(f);
    expect(info.audio).toBe(true);
    expect(info.seconds).toBeGreaterThan(5.9);
    expect(info.seconds).toBeLessThan(6.2);
  }, 60_000);
});

describe("fake renderer", () => {
  it("returns a tiny playable MP4 with the asked size, reports progress, fails on request", async () => {
    const { input } = await renderInput(90, 160);
    const r = new FakeRenderer();
    const seen: number[] = [];
    const out = await r.render(input, (p) => seen.push(p));
    expect(out.mp4.equals(TINY_MP4)).toBe(true);
    expect([out.width, out.height, out.seconds]).toEqual([90, 160, input.seconds]);
    expect(seen.at(-1)).toBe(1);
    r.failNext();
    await expect(r.render(input)).rejects.toThrow(/fail/);
    await expect(r.render(input)).resolves.toBeTruthy();
    expect(r.calls).toHaveLength(3);
  });

  it("the tiny MP4 is a real 9:16 video with sound", async () => {
    const f = join(await mkdtemp(join(tmpdir(), "cb-tiny-")), "t.mp4");
    await writeFile(f, TINY_MP4);
    const info = await probe(f);
    expect([info.width, info.height, info.audio]).toEqual([72, 128, true]);
  });
});

describe("frame comparison", () => {
  const solid = (w: number, h: number, rgb: [number, number, number], a = 255): Raw => {
    const d = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) d.set([...rgb, a], i * 4);
    return { data: d, width: w, height: h, channels: 4 };
  };
  const frameWith = (W: number, H: number, at: { x: number; y: number }, ref: Raw): Raw => {
    const d = Buffer.alloc(W * H * 3, 200);
    for (let y = 0; y < ref.height; y++) for (let x = 0; x < ref.width; x++) {
      const fi = ((at.y + y) * W + at.x + x) * 3, ri = (y * ref.width + x) * 4;
      d[fi] = ref.data[ri]; d[fi + 1] = ref.data[ri + 1]; d[fi + 2] = ref.data[ri + 2];
    }
    return { data: d, width: W, height: H, channels: 3 };
  };
  it("matches the same pixels even 2 px off, and not other colours", async () => {
    const ref = solid(40, 40, [30, 120, 220]);
    const frame = frameWith(120, 120, { x: 42, y: 41 }, ref);
    expect((await compareFrame(frame, { x: 40, y: 40, img: ref })).mean).toBeLessThan(1);
    const other = solid(40, 40, [220, 60, 30]);
    expect((await compareFrame(frame, { x: 40, y: 40, img: other })).mean).toBeGreaterThan(100);
  });
  it("ignores see-through pixels (only the solid product counts)", async () => {
    const clear = solid(40, 40, [0, 0, 0], 0);
    expect((await compareFrame(frameWith(120, 120, { x: 40, y: 40 }, solid(40, 40, [9, 9, 9])), { x: 40, y: 40, img: clear })).pixels).toBe(0);
  });
});
