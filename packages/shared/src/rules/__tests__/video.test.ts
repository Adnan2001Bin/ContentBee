/* The video engine's pure rules (A8): the storyboard plan and timing, the timeline, the camera (the product never
   leaves its zone and no text zone ever meets it), the music envelope, track picking, platform checks from the
   registry, the gate's video lines, subtitles and the honest label. */
import { describe, expect, it } from "vitest";
import { gateFor } from "../posts";
import { registry } from "../../platforms/registry";
import {
  cameraMove, checkMoment, clockText, lengthLimits, MOTIONS, musicGain, MUSIC_LEVEL, pickTrack, planScenes, plateProduct, REST, restingProduct, sceneSlots, sceneTimes, SCENE_SEC, timeline, toFrame, toVtt,
  transitionOf, VIDEO_ZONES, VIDEO_TEMPLATES, videoChecks, videoGateChecks, videoLabel, videoRatios, windowAt, type Frac, type VideoOutput,
} from "../video";

const items = [
  { productId: "p1", name: "Scarf", price: "$24" },
  { productId: "p2", name: "Tunic", price: null },
  { productId: "p3", name: "Bag", price: "$40" },
];
const overlaps = (a: Frac, b: Frac) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("storyboard plan", () => {
  it("each template has its own slots; the price only on the closing scene, from code", () => {
    expect(sceneSlots("Showcase", items).map((s) => s.kind)).toEqual(["open", "product", "detail", "close"]);
    expect(sceneSlots("Tips", items).map((s) => s.tip ?? s.kind)).toEqual(["open", 1, 2, 3, "close"]);
    expect(sceneSlots("Lookbook", items).map((s) => s.productId)).toEqual(["p1", "p1", "p2", "p3", "p1"]);
    expect(sceneSlots("Lookbook", [])).toEqual([]);
    for (const t of VIDEO_TEMPLATES) {
      const s = planScenes(t.key, items, "New in", 15);
      expect(s.filter((x) => x.price).map((x) => x.n)).toEqual([s.length]);
      expect(s.at(-1)!.text).toBe("Scarf · $24");
      expect(s.every((x) => x.motion && MOTIONS.includes(x.motion))).toBe(true);
    }
    // no known price: no price scene
    expect(planScenes("Showcase", [{ ...items[0], price: null }], "New").some((x) => x.price)).toBe(false);
  });

  it("scene times add up to the length in half seconds, each inside the limits", () => {
    for (const [w, len] of [[[1, 1, 1, 1], 15], [[1.2, 1, 1, 1, 1.2], 15], [[9, 0.1, 1], 8], [[1, 1], 20]] as [number[], number][]) {
      const t = sceneTimes(w, len);
      const durations = t.map((x) => x.to - x.from);
      for (const d of durations) {
        expect(d).toBeGreaterThanOrEqual(SCENE_SEC.min);
        expect(d).toBeLessThanOrEqual(SCENE_SEC.max);
        expect(d * 2).toBe(Math.round(d * 2));
      }
      for (let i = 1; i < t.length; i++) expect(t[i].from).toBe(t[i - 1].to);
      expect(t.at(-1)!.to).toBeLessThanOrEqual(15);
    }
    expect(sceneTimes([1, 1, 1, 1], 15).at(-1)!.to).toBe(15);
    expect(sceneTimes([], 15)).toEqual([]);
  });

  it("transitions: labels and ids both read; unknown → fade", () => {
    expect([transitionOf("Zoom in"), transitionOf("slide"), transitionOf("Cut"), transitionOf("??")]).toEqual(["zoom", "slide", "cut", "fade"]);
  });
});

describe("timeline and camera", () => {
  const scenes = planScenes("Lookbook", items, "New", 15);
  it("clips overlap only during transitions; the check reads a moment the scene is alone", () => {
    const { clips, total } = timeline(scenes);
    expect(total).toBe(15);
    expect(clips[0]).toMatchObject({ enter: 0, transition: "cut" });
    for (let i = 1; i < clips.length; i++) {
      expect(clips[i].start).toBe(clips[i - 1].end);
      expect(clips[i - 1].out).toBe(clips[i].enter);
      expect(clips[i].check).toBeGreaterThan(clips[i].start + clips[i].enter);
      expect(clips[i].check).toBeLessThan(clips[i].end);
    }
  });

  it("every move keeps the product inside its zone and the plate, and never under a text zone", () => {
    const text = [VIDEO_ZONES.logo, VIDEO_ZONES.headline, VIDEO_ZONES.price, VIDEO_ZONES.subtitle];
    for (const z of text) expect(overlaps(z, VIDEO_ZONES.product)).toBe(false);
    const product = plateProduct();
    for (const m of MOTIONS) {
      const move = cameraMove(m);
      for (let p = 0; p <= 1.0001; p += 0.05) {
        const w = windowAt(move, p);
        expect(w.x).toBeGreaterThanOrEqual(-1e-9);
        expect(w.y).toBeGreaterThanOrEqual(-1e-9);
        expect(w.x + w.s).toBeLessThanOrEqual(1 + 1e-9);
        expect(w.y + w.s).toBeLessThanOrEqual(1 + 1e-9);
        const f = toFrame(w, product);
        const z = VIDEO_ZONES.product;
        expect(f.x).toBeGreaterThanOrEqual(z.x - 1e-6);
        expect(f.y).toBeGreaterThanOrEqual(z.y - 1e-6);
        expect(f.x + f.w).toBeLessThanOrEqual(z.x + z.w + 1e-6);
        expect(f.y + f.h).toBeLessThanOrEqual(z.y + z.h + 1e-6);
        for (const t of text) expect(overlaps(t, f), `${m} at ${p.toFixed(2)}`).toBe(false);
      }
    }
    // at rest the product sits in the middle of its zone
    expect(toFrame(REST, product).w).toBeCloseTo(restingProduct().w, 9);
  });

  it("the check moment lands on a whole frame with the camera there", () => {
    const { clips } = timeline(scenes);
    const c = clips[2];
    const move = cameraMove(c.motion);
    const m = checkMoment(c, move, 30);
    expect(Math.round(m.time * 30 + 0.25)).toBe(Math.round(c.check * 30));
    expect(m.window.s).toBeGreaterThan(0);
  });
});

describe("music", () => {
  it("fades in and out and ducks while the words come on", () => {
    const total = 15;
    expect(musicGain(0, total, [0])).toBe(0);
    expect(musicGain(total, total, [0])).toBe(0);
    expect(musicGain(3, total, [0, 5])).toBeCloseTo(MUSIC_LEVEL.base, 5);
    expect(musicGain(5.5, total, [0, 5])).toBeCloseTo(MUSIC_LEVEL.ducked, 5);
    expect(musicGain(5.05, total, [0, 5])).toBeGreaterThan(MUSIC_LEVEL.ducked);
    expect(musicGain(14, total, [0])).toBeLessThan(MUSIC_LEVEL.base);
    expect(musicGain(-1, total, [])).toBe(0);
  });
  it("picks a track of the mood, turned by the seed, not the last one", () => {
    const t = [{ id: "calm-01", mood: "calm" }, { id: "calm-02", mood: "calm" }, { id: "upbeat-01", mood: "upbeat" }];
    expect(pickTrack(t, "calm", 0)!.id).toBe("calm-01");
    expect(pickTrack(t, "calm", 1)!.id).toBe("calm-02");
    expect(pickTrack(t, "calm", 0, "calm-01")!.id).toBe("calm-02");
    expect(pickTrack(t, "playful", 0)).toBeTruthy();
    expect(pickTrack([], "calm", 0)).toBeNull();
  });
});

describe("platform checks, gate lines, subtitles, labels", () => {
  const platforms = registry.enabled().filter((m) => m.media.video).map((m) => m.id);
  it("shape, length and size from each platform's manifest", () => {
    expect(videoRatios(platforms)).toEqual(["9:16"]);
    const lim = lengthLimits(platforms);
    expect(lim.min).toBeGreaterThan(0);
    expect(lim.max).toBeGreaterThanOrEqual(15);
    const ok = videoChecks(platforms, { seconds: 15, width: 1080, height: 1920, bytes: 5e6 });
    expect(ok.every((c) => c.ok)).toBe(true);
    const wide = videoChecks(platforms, { seconds: 15, width: 1920, height: 1080, bytes: 5e6 });
    expect(wide.every((c) => !c.ok && /shape 16:9/.test(c.note ?? ""))).toBe(true);
    const long = videoChecks(platforms, { seconds: 9999, width: 1080, height: 1920, bytes: 5e6 });
    expect(long.every((c) => !c.ok)).toBe(true);
  });

  const v = (o: Partial<VideoOutput> = {}) => ({ kind: "scene" as const, check: { status: "pass" as const, mean: 3, p99: 9, pixels: 100, frames: 4, note: "" }, seconds: 15, width: 1080, height: 1920, bytes: 4e6, ...o });
  it("the gate: the frame check is the 'unchanged' line, and the video's own fit lines replace the image ratio", () => {
    const lines = videoGateChecks(v(), platforms[0]);
    expect(lines[0]).toMatchObject({ label: "Product photo is unchanged", status: "pass", note: "Checked on 4 video frames" });
    expect(lines.slice(1).every((l) => l.status === "pass")).toBe(true);
    expect(videoGateChecks(v({ check: { status: "fail", mean: 40, p99: 120, pixels: 100, frames: 4, note: "" } }), platforms[0])[0].status).toBe("fail");
    expect(videoGateChecks(null, platforms[0])).toEqual([]);

    const ws = { region: { currency: "USD", locale: "en-US" }, brand: { banned: [], tone: "Friendly", hashtags: [] } } as never;
    const out = { ...v(), mediaId: "m1" } as VideoOutput;
    const used = gateFor({ platforms: [platforms[0]], captions: { en: "Hello $24" }, media: [{ id: "m1", src: "", name: "v", width: 1080, height: 1920 }], video: out }, { manifest: (p) => registry.manifest(p), product: { price: 24 } as never, workspace: ws });
    const labels = used[0].checks.map((c) => c.label);
    expect(labels.some((l) => l.startsWith("Fits "))).toBe(true);
    expect(labels.some((l) => /Image ratio|Your photo fits/.test(l))).toBe(false);
    // a video that isn't the post's media yet changes nothing
    const unused = gateFor({ platforms: [platforms[0]], captions: { en: "Hello $24" }, media: [], video: out }, { manifest: (p) => registry.manifest(p), product: { price: 24 } as never, workspace: ws });
    expect(unused[0].checks.some((c) => c.label.startsWith("Fits "))).toBe(false);
  });

  it("subtitles from the scene text (their own line first), in WebVTT", () => {
    const vtt = toVtt([{ from: 0, to: 3.5, text: "New in", sub: "" }, { from: 3.5, to: 75, text: "Scarf", sub: "Soft cotton --> warm" }]);
    expect(vtt).toBe("WEBVTT\n\n1\n00:00:00.000 --> 00:00:03.500\nNew in\n\n2\n00:00:03.500 --> 00:01:15.000\nSoft cotton → warm\n");
    expect(clockText(75)).toBe("1:15");
  });

  it("the label says what was made and why a simpler way was used", () => {
    expect(videoLabel({ kind: "scene", fallback: null, track: "Calm 1" })).toBe("Your product photos, cut out and placed on backgrounds, with gentle camera moves. Music: “Calm 1”.");
    expect(videoLabel({ kind: "framed", fallback: "remotion_failed", track: null, storyboard: { by: "simple", mood: "calm", fallback: "cap", capScope: "month" } })).toMatch(/whole and framed.*Simple scene text: .*main one failed.*No music/);
    expect(videoLabel({ kind: "card", fallback: "check_failed", track: null, check: { status: "fail" } })).toMatch(/Brand-colour cards.*changed the product's look.*check failed/);
  });
});
