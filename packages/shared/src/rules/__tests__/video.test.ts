/* The video engine's pure rules (A8): the storyboard plan and timing, the timeline, the camera (the product never
   leaves its zone and no text zone ever meets it), the music envelope, track picking, platform checks from the
   registry, the gate's video lines, subtitles and the honest label. */
import { describe, expect, it } from "vitest";
import { gateFor } from "../posts";
import { registry } from "../../platforms/registry";
import {
  backMove, cameraMove, checkMoment, clockText, curveOf, DEFAULT_SAFE, lengthLimits, MAX_GROW, MIN_GROW, motionFor, MOTIONS, safeArea, templateOf, videoZones, musicGain, MUSIC_LEVEL, pickTrack, planScenes, plateProduct, REST, restingProduct, sceneSlots, sceneTimes, SCENE_SEC, timeline, toFrame, toVtt,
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
    // (A8 fix) faster cuts: Showcase 6 scenes of about 2.5 s, Lookbook 7 of about 2 s (looks in turn)
    expect(sceneSlots("Showcase", items).map((s) => s.kind)).toEqual(["open", "product", "detail", "product", "detail", "close"]);
    expect(sceneSlots("Tips", items).map((s) => s.tip ?? s.kind)).toEqual(["open", 1, 2, 3, "close"]);
    expect(sceneSlots("Lookbook", items).map((s) => s.productId)).toEqual(["p1", "p1", "p2", "p3", "p1", "p2", "p1"]);
    expect(sceneSlots("Lookbook", items).map((s) => s.look ?? 0)).toEqual([0, 1, 2, 3, 4, 5, 0]);
    expect(sceneSlots("Lookbook", [])).toEqual([]);
    for (const t of VIDEO_TEMPLATES) {
      const s = planScenes(t.key, items, "New in", 15);
      expect(s.filter((x) => x.price).map((x) => x.n)).toEqual([s.length]);
      expect(s.at(-1)!.text).toBe("Scarf · $24");
      expect(s.every((x) => x.motion && MOTIONS.includes(x.motion))).toBe(true);
      // Showcase and Lookbook never hold still; the hook pushes in
      if (!t.stills) {
        expect(s.some((x) => x.motion === "still")).toBe(false);
        expect(s[0].motion).toBe("push_in");
        for (const x of s.slice(1, -1)) expect(x.to - x.from).toBeLessThanOrEqual(3);
      }
    }
    expect(templateOf("Showcase").backgrounds).toBe(1);
    expect(templateOf("Lookbook").backgrounds).toBeGreaterThan(1);
    expect(templateOf("Showcase").transition).not.toBe(templateOf("Lookbook").transition);
    expect(templateOf("Showcase").words).not.toBe(templateOf("Lookbook").words);
    // a still the AI asks for in Showcase becomes the template's move; Slideshow keeps it
    expect(motionFor("Showcase", 2, "still")).not.toBe("still");
    expect(motionFor("Slideshow", 1, "still")).toBe("still");
    expect(motionFor("Lookbook", 0, "zoom_out")).toBe("push_in");
    // no known price: no price scene
    expect(planScenes("Showcase", [{ ...items[0], price: null }], "New").some((x) => x.price)).toBe(false);
  });

  it("scene times add up to the length in half seconds, each inside the limits", () => {
    for (const [w, len] of [[[1, 1, 1, 1, 1, 1], 15], [[1.2, 1, 1, 1, 1.2], 15], [[9, 0.1, 1], 8], [[1, 1], 20]] as [number[], number][]) {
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
    expect(sceneTimes([1, 1, 1, 1, 1, 1], 15).at(-1)!.to).toBe(15);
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

  it("(A8 fix) the product is big and roughly centred: 50–60 % of the height at rest, up to its zone in a zoom; zooms move 15–25 %", () => {
    const r = restingProduct();
    expect(r.h).toBeGreaterThanOrEqual(0.5);
    expect(r.h * MAX_GROW).toBeLessThanOrEqual(0.62);
    expect(Math.abs(r.x + r.w / 2 - 0.5)).toBeLessThan(0.07);
    for (const m of ["push_in", "zoom_in", "zoom_out"] as const) {
      const [a, b] = cameraMove(m);
      const change = Math.max(a.s, b.s) / Math.min(a.s, b.s) - 1;
      expect(change, m).toBeGreaterThanOrEqual(0.15);
      expect(change, m).toBeLessThanOrEqual(0.26);
    }
    expect(MIN_GROW).toBeLessThan(1);
    expect(curveOf("push_in")).toBe("out");
    expect(curveOf("pan_left")).toBe("inout");
  });

  it("(A8 fix) words stay out of each platform's buttons and captions (safe areas from the registry)", () => {
    const platforms = registry.enabled().filter((m) => m.media.video?.safe).map((m) => m.id);
    expect(platforms.length).toBeGreaterThan(0);
    const safe = safeArea(platforms);
    const z = videoZones(safe);
    for (const k of ["logo", "headline", "price", "subtitle", "product"] as const) {
      expect(z[k].y, k).toBeGreaterThanOrEqual(safe.top - 1e-9);
      expect(z[k].y + z[k].h, k).toBeLessThanOrEqual(1 - safe.bottom + 1e-9);
      // (A8 re-test 2) above where the right-hand buttons begin, the right edge is free
      const below = safe.rightFrom == null || z[k].y + z[k].h > safe.rightFrom;
      expect(z[k].x + z[k].w, k).toBeLessThanOrEqual((below ? 1 - safe.right : 1 - z.logo.x) + 1e-9);
    }
    // the headline spans the top in one line; the logo sits in the price row's left, clear of the price and subtitle
    expect(z.headline.w).toBeGreaterThanOrEqual(0.89);
    expect(z.logo.y).toBeGreaterThanOrEqual(z.price.y - 1e-9);
    expect(z.logo.x + z.logo.w).toBeLessThan(z.price.x);
    expect(videoZones({ top: 0.09, bottom: 0.15, right: 0.12 }).headline.x + videoZones({ top: 0.09, bottom: 0.15, right: 0.12 }).headline.w).toBeCloseTo(0.88, 5);
    // a platform that says nothing keeps the default; the largest margin of several wins
    expect(safeArea([])).toEqual(DEFAULT_SAFE);
  });

  it("(A8 fix) parallax: in a zoom the wall moves less than the product, in a pan it sweeps past; every window stays on the plate", () => {
    for (const m of MOTIONS) {
      const front = cameraMove(m);
      const back = backMove(front, m);
      for (const w of back) {
        expect(w.x).toBeGreaterThanOrEqual(-1e-9);
        expect(w.y).toBeGreaterThanOrEqual(-1e-9);
        expect(w.x + w.s).toBeLessThanOrEqual(1 + 1e-9);
        expect(w.y + w.s).toBeLessThanOrEqual(1 + 1e-9);
      }
      if (m === "zoom_in" || m === "push_in") expect(back[0].s / back[1].s).toBeLessThan(front[0].s / front[1].s);
      if (m === "pan_left" || m === "pan_right") expect(Math.abs(back[1].x - back[0].x)).toBeGreaterThan(Math.abs(front[1].x - front[0].x));
    }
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
    // real ducking: 8–10 dB under the words
    const db = 20 * Math.log10(MUSIC_LEVEL.ducked / MUSIC_LEVEL.base);
    expect(db).toBeLessThanOrEqual(-8);
    expect(db).toBeGreaterThanOrEqual(-10);
    expect(musicGain(5.05, total, [0, 5])).toBeGreaterThan(MUSIC_LEVEL.ducked);
    expect(musicGain(14, total, [0])).toBeLessThan(MUSIC_LEVEL.base);
    expect(musicGain(-1, total, [])).toBe(0);
  });
  it("picks a track of the mood, turned by the seed, not the last one", () => {
    const t = [{ id: "calm-01", mood: "calm" }, { id: "calm-02", mood: "calm" }, { id: "upbeat-01", mood: "upbeat" }];
    expect(pickTrack(t, "calm", 0)!.id).toBe("calm-01");
    expect(pickTrack(t, "calm", 1)!.id).toBe("calm-02");
    expect(pickTrack(t, "calm", 0, "calm-01")!.id).toBe("calm-02");
    // (A8 fix) the workspace's last tracks too: never the same in a row, another mood's before a repeat
    expect(pickTrack(t, "calm", 0, ["calm-01", "calm-02"])!.id).toBe("upbeat-01");
    expect(pickTrack([t[0]], "calm", 0, ["calm-01"])!.id).toBe("calm-01");
    expect(pickTrack(t, "playful", 0)).toBeTruthy();
    expect(pickTrack([], "calm", 0)).toBeNull();
  });
});

describe("platform checks, gate lines, subtitles, labels", () => {
  // (LI1) the platforms the video engine draws tall videos for (another one may take wide ones too)
  const platforms = registry.enabled().filter((m) => m.media.video && !m.media.video.ratios.includes("16:9")).map((m) => m.id);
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
    expect(videoLabel({ kind: "scene", fallback: null, track: "Calm 1" })).toBe("Your product photos, cut out and placed on backgrounds, with camera moves. Music: “Calm 1”.");
    expect(videoLabel({ kind: "scene", fallback: null, track: null, madeFloor: true })).toMatch(/floor under the product is made from the background's own texture/);
    expect(videoLabel({ kind: "card", fallback: null, track: null, words: true })).toMatch(/post's own words \(the post has no product\)/);
    expect(videoLabel({ kind: "framed", fallback: "remotion_failed", track: null, storyboard: { by: "simple", mood: "calm", fallback: "cap", capScope: "month" } })).toMatch(/whole and framed.*Simple scene text: .*main one failed.*No music/);
    expect(videoLabel({ kind: "card", fallback: "check_failed", track: null, check: { status: "fail" } })).toMatch(/Brand-colour cards.*changed the product's look.*check failed/);
  });
});

describe("the quality gate never passes a platform version without words (live 2026-12-22)", () => {
  const ws = { region: { currency: "USD", locale: "en-US" }, brand: { banned: [], tone: "Friendly", hashtags: [] } } as never;
  const ctx = { manifest: (p: Parameters<typeof registry.manifest>[0]) => registry.manifest(p), product: null, workspace: ws };
  it("a saved Instagram version with only hashtags fails its gate; the Facebook version with words passes", () => {
    const post = {
      platforms: ["facebook", "instagram"] as never,
      format: "text" as never,
      captions: { en: "Linen season is here." },
      versions: <Record<string, unknown>>{
        facebook: { captions: { en: "Linen season is here." }, hashtags: [], ratio: "1:1" },
        instagram: { captions: { en: "#FashionStore #SummerCollection #LinenSeason #OOTD" }, hashtags: [], ratio: "1:1" },
      },
      media: [],
    };
    const [fb, ig] = gateFor(post as never, ctx);
    expect(fb.checks.find((c) => /Caption has words/.test(c.label))).toBeUndefined();
    expect(ig.checks.find((c) => /Caption has words/.test(c.label))).toMatchObject({ status: "fail", note: "The Instagram caption has only hashtags" });
    const empty = gateFor({ ...post, versions: { ...post.versions, instagram: { captions: { en: "" }, hashtags: ["OOTD"], ratio: "1:1" } } as never }, ctx)[1];
    expect(empty.checks.find((c) => /Caption has words/.test(c.label))).toMatchObject({ status: "fail", note: "The Instagram caption is empty" });
  });
  it("an Instagram version nobody changed follows the main caption, so it has words", () => {
    const [, ig] = gateFor({ platforms: ["facebook", "instagram"] as never, captions: { en: "Linen season is here." }, media: [] }, ctx);
    expect(ig.checks.some((c) => /Caption has words/.test(c.label))).toBe(false);
  });
});
