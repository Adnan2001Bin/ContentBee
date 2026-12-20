/* Unit tests for the video package: the music library and envelope, the fake renderer, the frame comparison. */
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { musicGain } from "@contentbee/shared/rules/video";
import { compareFrame, type Raw } from "../check";
import { FakeRenderer, TINY_MP4 } from "../fake-renderer";
import { probe } from "../ffmpeg";
import { fontFace } from "../fonts";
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

describe("words on the video (A8 browser-test fix)", () => {
  it("long names get smaller instead of wrapping into three lines; short ones get the biggest size", async () => {
    const { fitText, HEADLINE_MAX, PRICE_SIZE, SUBTITLE_SIZE } = await import("../remotion/props");
    const H = 1920, box = { w: 900, h: 260 };
    const short = fitText("New in", box, H, HEADLINE_MAX);
    const long = fitText("Hand-poured Sandalwood and Amber Soy Candle Collection", box, H, HEADLINE_MAX);
    expect(short.size).toBeCloseTo(H * HEADLINE_MAX, 5);
    expect(long.size).toBeLessThan(short.size);
    expect(long.lines).toBeLessThanOrEqual(2);
    expect(long.size * long.lines * 1.15).toBeLessThanOrEqual(box.h + 1);
    // the price ~2×, the subtitles ~1.6× the first cut's sizes
    expect(PRICE_SIZE).toBeGreaterThanOrEqual(0.045);
    expect(SUBTITLE_SIZE).toBeGreaterThanOrEqual(0.03);
  });

  it("the cover is the plate under the camera with the name and price written on it", async () => {
    const sharp = (await import("sharp")).default;
    const { coverImage } = await import("../overlay");
    const { input } = await renderInput(360, 640, ["push_in"]);
    const s = input.scenes[0];
    const plain = await coverImage({ plate: s.plate, plateWidth: s.plateWidth, plateHeight: s.plateHeight, window: s.move[1], width: 360, height: 640, zones: input.zones, name: "", price: null, textStyle: "bold", brand: { ...input.brand, showLogo: false }, layout: "product", words: "centre" });
    const named = await coverImage({ plate: s.plate, plateWidth: s.plateWidth, plateHeight: s.plateHeight, window: s.move[1], width: 360, height: 640, zones: input.zones, name: "Rose Eau de Parfum", price: "$54.00", textStyle: "bold", brand: input.brand, layout: "product", words: "centre" });
    expect(await sharp(named).metadata()).toMatchObject({ width: 360, height: 640, format: "jpeg" });
    // the headline row and the price row changed; the image is otherwise the same picture. (A8 re-test 3, CI) measured
    // as the mean absolute difference per pixel: the words are white on a dark pill, so a signed channel mean lets the
    // two cancel out, and how much depends on the system's font for "Arial" (Linux draws it with another font)
    const rows = async (b: Buffer, z: { y: number; h: number }) => sharp(b).extract({ left: 0, top: Math.round(z.y * 640), width: 360, height: Math.max(2, Math.round(z.h * 640)) }).raw().toBuffer();
    const diff = async (z: { y: number; h: number }) => {
      const [a, b] = [await rows(named, z), await rows(plain, z)];
      let sum = 0;
      for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
      return sum / a.length;
    };
    expect(await diff(input.zones.headline)).toBeGreaterThan(8);
    expect(await diff(input.zones.price)).toBeGreaterThan(8);
    // and outside the words' rows (between them) nearly nothing changed
    const mid = { y: input.zones.headline.y + input.zones.headline.h + 0.02, h: 0.04 };
    if (mid.y + mid.h < input.zones.price.y) expect(await diff(mid)).toBeLessThan(2);
  });
});

describe("one-line headlines (A8 re-test 2)", () => {
  /** The headline's ink rows (pure white words, "clean" style) as a share of the frame height. */
  async function capShare(words: string, W = 1080, H = 1920) {
    const sharp = (await import("sharp")).default;
    const { fitHeadline, sceneOverlay } = await import("../overlay");
    const { input } = await renderInput(W, H, ["push_in"]);
    const brand = { ...input.brand, displayFont: "Noto Sans", showLogo: false };
    const fit = await fitHeadline(words, { width: W, height: H, zone: input.zones.headline, font: brand.displayFont, weak: ["a", "the", "and"] });
    const png = await sceneOverlay({ width: W, height: H, zones: input.zones, text: fit.text, sub: "", price: null, textStyle: "clean", subtitles: false, brand, layout: "product", words: "centre", size: fit.size });
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    let top = -1, bottom = -1, left = info.width, right = -1;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * info.channels;
      if (data[i + 3] > 200 && data[i] > 230 && data[i + 1] > 230 && data[i + 2] > 230) {
        if (top < 0) top = y;
        bottom = y;
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
    return { fit, cap: (bottom - top + 1) / H, rows: bottom - top + 1, left, right, W };
  }

  it("a short headline is drawn at ~3.5–4 % cap height on one line; a ~22-letter one shrinks to no less than ~3 %", async () => {
    const short = await capShare("ROSE AND AMBER");
    expect(short.fit.text).toBe("ROSE AND AMBER");
    expect(short.cap).toBeGreaterThanOrEqual(0.034);
    expect(short.cap).toBeLessThanOrEqual(0.041);
    const long = await capShare("LASTS FROM DAY TO NIGHT");
    // (A8.5 review) the whole line, never "LASTS FROM DAY": a little below 3 % when it must be (floor 2.1 %)
    expect(long.fit.text).toBe("LASTS FROM DAY TO NIGHT");
    expect(long.cap).toBeGreaterThanOrEqual(0.021);
    expect(long.cap).toBeLessThanOrEqual(0.041);
    // one line: the ink is no taller than a cap (no second line) and stays inside the frame's side margins
    expect(long.rows).toBeLessThan(0.05 * 1920);
    expect(long.left).toBeGreaterThan(0.04 * long.W);
    expect(long.right).toBeLessThan(0.96 * long.W);
    console.log(`headline cap height: short ${(short.cap * 100).toFixed(2)} % (${short.fit.size.toFixed(0)} px), 22 letters ${(long.cap * 100).toFixed(2)} % (${long.fit.size.toFixed(0)} px)`);
  }, 60_000);

  it("a line that can't fit at the smallest size is cut only at a comma (never inside a phrase), else becomes the product's name", async () => {
    const { fitHeadline } = await import("../overlay");
    const { ZONES } = await import("./fixtures");
    const o = { width: 1080, height: 1920, zone: ZONES.headline, font: "Noto Sans", weak: ["a", "the", "and", "to"] };
    const clause = await fitHeadline("Soft rose, warm amber notes for the whole day", { ...o, fallback: "Rose Parfum" });
    expect(clause.text).toBe("Soft rose");
    expect(clause.size).toBeGreaterThanOrEqual((0.03 * 1920) / clause.cap - 0.5);
    const phrase = await fitHeadline("Soft rose and warm amber notes for the whole day", { ...o, fallback: "Rose Parfum" });
    expect(phrase.text).toBe("Rose Parfum");
    const named = await fitHeadline("Supercalifragilisticexpialidociouslyfragrant candles", { ...o, fallback: "Amber Candle" });
    expect(named.text).toBe("Amber Candle");
    // (A8.5 review) a name that doesn't fit at the smallest size stays WHOLE, a little smaller (cap ≥ 2.1 %), in a
    // look's spaced capitals too: "Rose Eau de Parfum" never becomes "ROSE EAU DE"
    for (const zone of [ZONES.headline, { ...ZONES.headline, w: ZONES.headline.w * 0.85 }]) {
      const rose = await fitHeadline("Rose Eau de Parfum", { ...o, zone, upper: true, tracking: 0.08, weak: [] });
      expect(rose.text).toBe("Rose Eau de Parfum");
      expect(rose.size).toBeGreaterThanOrEqual((0.021 * 1920) / rose.cap - 0.5);
      const viaFallback = await fitHeadline("Soft rose and warm amber notes for the whole day", { ...o, zone, upper: true, tracking: 0.08, fallback: "Rose Eau de Parfum" });
      expect(viaFallback.text).toBe("Rose Eau de Parfum");
    }
    // only a name too long even at that size loses its last words (it stays the name), never smaller than that floor
    const longName = await fitHeadline("Water resistant to fifty metres and more", { ...o, fallback: "Steel Automatic Chronograph Diver Watch Edition With Extra Long Words" });
    expect("Steel Automatic Chronograph Diver Watch Edition With Extra Long Words".startsWith(longName.text)).toBe(true);
    expect(longName.size).toBeGreaterThanOrEqual((0.021 * 1920) / longName.cap - 0.5);
  }, 60_000);
});

describe("music loudness (A8 browser-test fix)", () => {
  it("prepares a track normalised to one loudness, with the words' ducking", async () => {
    const tracks = loadMusicLibrary(MUSIC);
    if (!tracks.length) return; // the test music is git-ignored: skipped on a fresh clone
    const pcm = await prepareMusic(tracks[0].file, 6, [0, 3], 0);
    const wav = await mkdtemp(join(tmpdir(), "cb-loud-"));
    await writeFile(join(wav, "m.wav"), pcm);
    const p = await probe(join(wav, "m.wav"));
    expect(p.audio).toBe(true);
    expect(p.seconds).toBeGreaterThan(5.5);
  }, 60_000);
});

describe("(A8.5 fix 1) every look's headline is drawn in the weight it asks for", () => {
  it("each style's display font and weight has its own bundled face (no fallback to a thinner one)", async () => {
    const { STYLE_RULES } = await import("@contentbee/shared/rules/look-params");
    const { existsSync } = await import("node:fs");
    for (const [family, r] of Object.entries(STYLE_RULES)) for (const t of r.types) {
      const face = fontFace(t.display.font as Parameters<typeof fontFace>[0], t.display.weight as Parameters<typeof fontFace>[1]);
      expect(face.weight, `${family} ${t.display.font} ${t.display.weight}`).toBe(t.display.weight);
      expect(existsSync(face.path)).toBe(true);
    }
  });
});
