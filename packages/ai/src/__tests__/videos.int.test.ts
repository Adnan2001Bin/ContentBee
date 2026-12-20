/* The video engine on a real database (A8, TEST_INFRA=1): "Make video" writes the storyboard (the fake AI, checked by
   code) and renders from the real product photo's cut-out (metered once, cached); the render is metered (task
   video.render) and saved as an AI video with its cover; Remotion failing or changing the product falls back to FFmpeg
   with an honest label; a video that still fails the frame check fails the gate; the AI off or capped writes the
   simple storyboard; the render cap refuses; published posts are refused; renders never overlap; the job route
   reports progress and tells the person who asked on Telegram. One real low-res FFmpeg render runs the real frame
   check end to end. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { FakeClock, uuidv7 } from "@contentbee/config";
import { aiRepo, automationRepo, mediaRepo, postsRepo, withWorkspace } from "@contentbee/db";
import { createTestDatabase, makeMember, makePost, makeProduct, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { MemoryObjectStore, photoForCutout } from "@contentbee/media";
import { storageKeys } from "@contentbee/shared/rules/media";
import type { VideoCheck } from "@contentbee/shared/rules/video";
import type { VideoScene } from "@contentbee/shared/types";
import { checkVideo, FakeRenderer, FfmpegRenderer, probe, type FrameProbe } from "@contentbee/video";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeImageEngine } from "../images";
import { runQueued, startJob } from "../jobs";
import { fakeAi, TEST_CAPS } from "../testing";
import { fakeVideoEngine, infoOf, makePostVideo, planVideo, underRenderLock, VideoError, type FrameChecker, type VideoEngine } from "../videos";

const run = process.env.TEST_INFRA === "1";
const NOW = "2026-07-06T10:00:00Z";

async function photo(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="100%" height="100%" fill="#f1f0ee"/><rect x="200" y="220" width="200" height="460" rx="30" fill="#b02838"/><rect x="230" y="300" width="140" height="40" fill="#f4d03f"/><rect x="255" y="140" width="90" height="85" fill="#222"/></svg>`;
  return (await photoForCutout(Buffer.from(svg))).jpeg;
}

const pass: VideoCheck = { status: "pass", mean: 3, p99: 10, pixels: 1000, frames: 3, note: "ok" };
const fail: VideoCheck = { status: "fail", mean: 40, p99: 120, pixels: 1000, frames: 3, note: "The product in the video doesn't match your photo." };

describe.skipIf(!run)("video engine on the database (A8)", () => {
  let db: TestDb;
  let jpeg: Buffer;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
    jpeg = await photo();
  });
  afterAll(async () => db?.drop());

  async function world(o: { videos?: (store: MemoryObjectStore) => VideoEngine; caps?: typeof TEST_CAPS; status?: "draft" | "published"; llm?: boolean; notifier?: { notify: (ws: string, n: unknown) => Promise<void> } } = {}) {
    const ws = await makeWorkspace(db.db, { category: "beauty", color: "#c0392b", captionLanguages: ["en"], defaultLanguage: "en" });
    const owner = await makeMember(db.db, ws.id, "owner");
    const store = new MemoryObjectStore();
    const product = await makeProduct(db.db, ws.id, { name: "Rose Eau de Parfum", price: 54, priceKnown: true, description: "A soft rose scent." });
    const id = uuidv7();
    const key = storageKeys.media(ws.id, id, "jpg");
    await store.put(key, jpeg, "image/jpeg");
    await withWorkspace(db.db, ws.id, async (s) => {
      await mediaRepo.create(s, { id, kind: "image", source: "upload", storageKey: key, name: "rose.jpg", mime: "image/jpeg", bytes: jpeg.length, width: 600, height: 800, status: "ready", createdBy: owner.id });
      await mediaRepo.setProductPhotos(s, product.id, [id]);
    });
    const post = await makePost(db.db, ws.id, o.status ?? "draft", { format: "reel", platforms: ["facebook", "instagram"], scheduledAt: new Date("2026-07-08T15:00:00Z"), productId: product.id });
    const images = fakeImageEngine(store);
    const videos = o.videos ? o.videos(store) : fakeVideoEngine(store);
    const ai = fakeAi({ db: db.db, clock: new FakeClock(NOW), caps: o.caps ?? TEST_CAPS, images, videos, ...(o.notifier ? { notifier: o.notifier as never } : {}) });
    const ref = { workspaceId: ws.id, memberId: owner.id };
    const rt = { meter: ai.meter, images, videos, db: db.db, clock: ai.clock, llm: o.llm === false ? null : ai };
    const project = () => withWorkspace(db.db, ws.id, (s) => automationRepo.video(s, post.id));
    const usage = () => withWorkspace(db.db, ws.id, (s) => aiRepo.usageRows(s));
    return { ws, owner, store, product, post, images, videos, ai, ref, rt, project, usage, photoId: id };
  }

  it("writes the storyboard with the AI (checked by code), renders from the cut-out, meters it and saves the video with its cover", async () => {
    const w = await world();
    const board = await planVideo(w.rt, w.ref, w.post.id, "Showcase");
    expect(board.info).toMatchObject({ by: "ai", mood: expect.any(String), model: "fake-fast" });
    expect(board.scenes).toHaveLength(6);
    expect(board.scenes.at(-1)!.price).toBe(true);
    expect(board.scenes.reduce((n, s) => n + (s.to - s.from), 0)).toBe(15);
    for (const s of board.scenes) expect(s.text).not.toMatch(/\$|\d+[.,]\d\d/);
    const out = await makePostVideo(w.rt, w.ref, w.post.id);
    expect(out).toMatchObject({ kind: "scene", renderer: "fake", fallback: null, width: 360, height: 640, seconds: 15, track: null });
    // (A8.5 fix 1) the shared still system: a presentation per plate, said on the label and saved with the look
    expect(out.designs?.length).toBeGreaterThan(0);
    expect(out.look!.presentation).toMatchObject({ type: expect.any(String), why: expect.any(Array) });
    expect(out.look!.qa).toMatchObject({ tries: expect.any(Number) });
    if (out.designs!.some((d) => d === "studio" || d === "lifestyle" || d === "flat_lay")) expect(out.label).toMatch(/cut out and (placed|laid)/);
    else expect(out.label).toMatch(/your own product photo|whole product photo/i);
    expect(out.label).toMatch(/No music/);
    expect(out.vtt).toMatch(/^WEBVTT/);
    expect(out.checks.map((c) => [c.platform, c.ok])).toEqual([["facebook", true], ["instagram", true]]);
    // the renderer got 6 plates (1.25× the frame) with the price on the last scene only, formatted by code
    const input = (w.videos as ReturnType<typeof fakeVideoEngine>).fake!.calls[0];
    expect(input.scenes.map((s) => [s.plateWidth, s.plateHeight])).toEqual(Array(6).fill([450, 800]));
    expect(input.scenes.map((s) => s.price)).toEqual([null, null, null, null, null, "$54"]);
    // (A8 fix) the hook pushes in, nothing holds still, the words sit inside the platforms' safe areas
    expect(input.scenes[0]).toMatchObject({ motion: "push_in", curve: "out", layout: "product" });
    expect(input.scenes.some((x) => x.motion === "still")).toBe(false);
    expect(input.words).toBe("centre");
    // (A8.5) a drawn look chosen by code from the product's own pixels and the business, said on the label
    expect(out.look).toMatchObject({ id: expect.stringMatching(/^[a-z_]+:\d$/), why: expect.any(Array), business: { category: expect.anything() } });
    expect(out.look!.family).not.toBe("photo_scene");
    expect(out.label).toMatch(/Background drawn by ContentBee/);
    expect(input.look).toMatchObject({ family: out.look!.family });
    expect(out.look!.minContrast!).toBeGreaterThanOrEqual(4.5);
    for (const x of input.scenes.filter((y) => y.text.trim() || y.price)) expect(x.ink).toBeTruthy();
    expect(out.look!.blocks).toEqual(["hero", "reveal", "detail", "reveal", "detail", "cta"]);
    const row = (await w.project())!;
    expect(row).toMatchObject({ renderState: "done", outputMediaId: out.mediaId });
    expect(infoOf(row)).toMatchObject({ progress: 100, error: null, storyboard: { by: "ai" }, output: { mediaId: out.mediaId } });
    await withWorkspace(db.db, w.ws.id, async (s) => {
      expect(await mediaRepo.get(s, out.mediaId)).toMatchObject({ kind: "video", source: "ai", purpose: "ai_video", mime: "video/mp4", status: "ready", width: 360, height: 640 });
      expect(await mediaRepo.derived(s, out.mediaId, "thumb")).toMatchObject({ id: out.coverMediaId, mime: "image/jpeg" });
      expect(await mediaRepo.derived(s, w.photoId, "cutout")).toBeTruthy();
    });
    const rows = await w.usage();
    expect(rows.filter((r) => r.task === "image.cutout")).toHaveLength(1);
    expect(rows.filter((r) => r.task === "video.storyboard")).toHaveLength(1);
    const render = rows.find((r) => r.task === "video.render")!;
    expect(render).toMatchObject({ renders: 1, model: "fake", status: "recorded" });

    // again: the cut-out is reused, the last video goes (it isn't on the post)
    const again = await makePostVideo(w.rt, w.ref, w.post.id);
    expect((await w.usage()).filter((r) => r.task === "image.cutout")).toHaveLength(1);
    await withWorkspace(db.db, w.ws.id, async (s) => {
      expect(await mediaRepo.get(s, out.mediaId)).toBeNull();
      expect(await mediaRepo.get(s, again.mediaId)).toBeTruthy();
    });
  });

  it("Remotion failing → the FFmpeg renderer, labelled honestly", async () => {
    const remotion = new FakeRenderer("remotion").failNext();
    const ffmpeg = new FakeRenderer("ffmpeg");
    const w = await world({ videos: (store) => fakeVideoEngine(store, { renderer: remotion, fallback: ffmpeg }) });
    await planVideo(w.rt, w.ref, w.post.id, "Lookbook");
    const out = await makePostVideo(w.rt, w.ref, w.post.id);
    expect(out).toMatchObject({ renderer: "ffmpeg", fallback: "remotion_failed" });
    expect(out.label).toMatch(/simple video maker because the main one failed/);
    expect([remotion.calls.length, ffmpeg.calls.length]).toEqual([1, 1]);
    expect((await w.usage()).filter((r) => r.task === "video.render" && r.status === "recorded")).toHaveLength(1);
  });

  it("Remotion changing the product's look → made again with FFmpeg; still failing → the gate fails it", async () => {
    let n = 0;
    const flaky: FrameChecker = async () => (n++ === 0 ? fail : pass);
    const w = await world({ videos: (store) => fakeVideoEngine(store, { renderer: new FakeRenderer("remotion"), fallback: new FakeRenderer("ffmpeg"), check: flaky }) });
    await planVideo(w.rt, w.ref, w.post.id, "Showcase");
    const out = await makePostVideo(w.rt, w.ref, w.post.id);
    expect(out).toMatchObject({ renderer: "ffmpeg", fallback: "check_failed", check: { status: "pass" } });

    const bad = await world({ videos: (store) => fakeVideoEngine(store, { renderer: new FakeRenderer("remotion"), fallback: new FakeRenderer("ffmpeg"), check: async () => fail }) });
    await planVideo(bad.rt, bad.ref, bad.post.id, "Showcase");
    const worse = await makePostVideo(bad.rt, bad.ref, bad.post.id);
    expect(worse.check.status).toBe("fail");
    expect(worse.label).toMatch(/product check failed/);
    const { gateFor } = await import("@contentbee/shared/rules/posts");
    const { registry } = await import("@contentbee/shared/platforms/registry");
    const gate = gateFor({ platforms: ["instagram"], captions: { en: "Rose" }, media: [{ id: worse.mediaId, src: "", name: "v" }], video: worse }, { manifest: (p) => registry.manifest(p), product: { price: 54 } as never, workspace: { region: { currency: "USD", locale: "en-US" }, brand: { banned: [], tone: "", hashtags: [] } } as never });
    expect(gate[0].checks.find((c) => c.label === "Same product as your photo" || c.label === "Your own photo")).toMatchObject({ status: "fail" });
    expect(gate[0].checks.some((c) => c.label.startsWith("Fits Instagram") && c.status === "pass")).toBe(true);
  });

  it("the AI off or its budget used up: the simple storyboard, said so; the render's own cap refuses", async () => {
    const off = await world({ llm: false });
    const b = await planVideo(off.rt, off.ref, off.post.id, "Slideshow");
    expect(b.info).toMatchObject({ by: "simple", fallback: "off" });
    const out = await makePostVideo(off.rt, off.ref, off.post.id);
    expect(out.label).toMatch(/Simple scene text: .*AI is off/i);

    const broke = await world({ caps: { monthlyUsd: 0.000001, dailyUsd: 0.000001, globalMonthlyUsd: 30 } });
    const b2 = await planVideo(broke.rt, broke.ref, broke.post.id, "Slideshow");
    expect(b2.info).toMatchObject({ by: "simple", fallback: "cap" });
    await expect(makePostVideo(broke.rt, broke.ref, broke.post.id)).rejects.toMatchObject({ kind: "cap" });
    expect(((await broke.project())!.renderState)).not.toBe("done");
  });

  it("refuses published posts and a video without scenes", async () => {
    const w = await world({ status: "published" });
    await expect(planVideo(w.rt, w.ref, w.post.id, "Showcase")).rejects.toBeInstanceOf(VideoError);
    const fresh = await world();
    await expect(makePostVideo(fresh.rt, fresh.ref, fresh.post.id)).rejects.toThrow(/Make the video first/);
  });

  it("renders one at a time per process", async () => {
    let busy = 0, most = 0;
    const slow = async () => {
      busy++;
      most = Math.max(most, busy);
      await new Promise((r) => setTimeout(r, 30));
      busy--;
    };
    await Promise.all([underRenderLock(slow), underRenderLock(slow), underRenderLock(slow)]);
    expect(most).toBe(1);
    // (A8 re-test 2) a render that has to wait hears so (the studio says "Waiting for another video to finish"), then
    // hears it holds the render step; the first one never waits
    const heard: string[] = [];
    const key = {};
    await Promise.all([0, 1].map((i) => underRenderLock(slow, key, (w) => void heard.push(`${i}:${w}`))));
    expect(heard).toEqual(["1:true", "1:false"]);
  });

  it("the job: storyboard + render with progress on the project, and the Telegram notice for the person who asked", async () => {
    const notices: unknown[] = [];
    const w = await world({ notifier: { notify: async (_ws, n) => void notices.push(n) } });
    const job = await startJob(w.ai, w.ref, "video.render", { postId: w.post.id, plan: true, template: "Tips", via: "telegram", notifyMemberId: w.owner.id }, w.post.id);
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["done"]);
    const row = (await w.project())!;
    expect(row).toMatchObject({ renderState: "done", template: "Tips" });
    expect((row.scenes as VideoScene[])[1].text).toBeTruthy();
    expect(infoOf(row)).toMatchObject({ jobId: null, progress: 100 });
    expect(notices).toEqual([{ kind: "video_ready", postId: w.post.id, memberId: w.owner.id, ok: true }]);
    const r = await withWorkspace(db.db, w.ws.id, (s) => aiRepo.getRun(s, job.id));
    expect(r).toMatchObject({ status: "done", provider: "fake", promptVersion: "storyboard-6" });

    // a published post: the job fails with the sentence and the project says so
    await withWorkspace(db.db, w.ws.id, (s) => postsRepo.update(s, w.post.id, { status: "published" }));
    const j2 = await startJob(w.ai, w.ref, "video.render", { postId: w.post.id, plan: false, via: "telegram", notifyMemberId: w.owner.id }, w.post.id);
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["failed"]);
    expect((await w.project())!.renderState).toBe("failed");
    expect(infoOf(await w.project())!.error).toMatch(/already out|published/i);
    expect(notices.at(-1)).toMatchObject({ kind: "video_ready", ok: false });
    expect((await withWorkspace(db.db, w.ws.id, (s) => aiRepo.getRun(s, j2.id)))!.status).toBe("failed");
  });

  it("a real low-res FFmpeg render from the cut-out passes the real frame check (and a swapped plate fails it)", async () => {
    let probes: FrameProbe[] = [];
    let mp4: Buffer | null = null;
    const spy: FrameChecker = async (video, p, frame) => {
      probes = p;
      mp4 = video;
      return checkVideo(video, p, frame);
    };
    const w = await world({ videos: (store) => ({ ...fakeVideoEngine(store, { renderer: new FfmpegRenderer(), check: spy, long: 480 }), off: true }) });
    await planVideo(w.rt, w.ref, w.post.id, "Showcase");
    const t0 = Date.now();
    const out = await makePostVideo(w.rt, w.ref, w.post.id);
    const ms = Date.now() - t0;
    console.log(`low-res FFmpeg video: ${out.width}x${out.height}, ${out.seconds}s, ${out.bytes} bytes, render ${out.renderMs} ms, whole ${ms} ms, check`, out.check);
    expect(out).toMatchObject({ renderer: "ffmpeg", fallback: "remotion_off", width: 270, height: 480, kind: "scene" });
    expect(out.seconds).toBeGreaterThan(14.8);
    expect(out.check).toMatchObject({ status: "pass", frames: 6 });
    const dir = await mkdtemp(join(tmpdir(), "cb-vint-"));
    await writeFile(join(dir, "v.mp4"), mp4!);
    expect(await probe(join(dir, "v.mp4"))).toMatchObject({ width: 270, height: 480, audio: true });
    // the same frames against the reference turned upside down: far off
    const flipped = probes.map((p) => {
      const r = p.reference;
      const data = Buffer.alloc(r.data.length);
      for (let y = 0; y < r.height; y++) r.data.copy(data, (r.height - 1 - y) * r.width * 4, y * r.width * 4, (y + 1) * r.width * 4);
      return { ...p, reference: { ...r, data } };
    });
    expect((await checkVideo(mp4!, flipped, { width: 270, height: 480 })).status).toBe("fail");
  }, 120_000);

  it("(A8 fix) a post with no product: a words-only video from its own text, never another product", async () => {
    const w = await world();
    // the workspace has a product in stock, but this post has none
    const post = await makePost(db.db, w.ws.id, "draft", { format: "reel", platforms: ["instagram"], scheduledAt: new Date("2026-07-08T15:00:00Z"), productId: null, title: "Our week in the studio" });
    await withWorkspace(db.db, w.ws.id, (s) => postsRepo.setVersions(s, post.id, [{ platform: "instagram", captions: { en: "We packed every order by hand this week. Thank you for being here! #studio" }, hashtags: [], ratio: "9:16" }]));
    const board = await planVideo(w.rt, w.ref, post.id, "Showcase");
    expect(board.scenes.length).toBeGreaterThanOrEqual(2);
    expect(board.scenes.every((x) => x.productId === "")).toBe(true);
    expect(board.scenes[0].text).toBe("Our week in the studio");
    expect(board.scenes.map((x) => x.text).join(" ")).not.toMatch(/Rose|#studio/);
    const out = await makePostVideo(w.rt, w.ref, post.id);
    expect(out).toMatchObject({ kind: "card", words: true });
    expect(out.label).toMatch(/post's own words/);
    const input = (w.videos as ReturnType<typeof fakeVideoEngine>).fake!.calls.at(-1)!;
    expect(input.scenes.every((x) => x.layout === "card" && x.price === null)).toBe(true);
    // no words at all: refused with a sentence a person can act on
    const empty = await makePost(db.db, w.ws.id, "draft", { format: "reel", platforms: ["instagram"], productId: null, title: "" });
    await expect(planVideo(w.rt, w.ref, empty.id, "Showcase")).rejects.toThrow(/Write the post's text first/);
  });

  it("(A8 fix) Lookbook puts looks on their own scenes, the next video takes other scenes and another track, and Remotion gets parallax layers", async () => {
    const tracks = ["calm-01", "calm-02", "upbeat-01", "upbeat-02"].map((id) => ({ id, file: join(tmpdir(), `${id}-missing.mp3`), mood: id.split("-")[0] as "calm" | "upbeat", title: id, seconds: 30 }));
    const w = await world({ videos: (store) => fakeVideoEngine(store, { renderer: new FakeRenderer("remotion"), music: tracks }) });
    await planVideo(w.rt, w.ref, w.post.id, "Lookbook");
    const a = await makePostVideo(w.rt, w.ref, w.post.id);
    expect(a.look?.id).toBeTruthy();
    const input = (w.videos as ReturnType<typeof fakeVideoEngine>).fake!.calls.at(-1)!;
    expect(input.words).toBe("side");
    // (A8 re-test 2) one product is not "looks 1–5" of the same item: no look numbers, still several scenes
    expect(input.scenes.filter((x) => x.look)).toEqual([]);
    // every product scene's words are one line at a measured size (cap height 3–4 % of the frame)
    for (const x of input.scenes.filter((y) => y.layout === "product" && y.text.trim())) {
      expect(x.size, x.text).toBeGreaterThan(0);
      expect(x.size!).toBeLessThanOrEqual((0.04 * input.height) / 0.6);
    }
    // product scenes come in two layers (the wall, and the floor + product) with the wall's own camera
    const layered = input.scenes.filter((x) => x.layers);
    expect(layered.length).toBe(input.scenes.length);
    for (const x of layered) expect(x.layers!.backMove).toHaveLength(2);
    // a second post's Showcase: none of the last video's scenes, and not its track
    const post2 = await makePost(db.db, w.ws.id, "draft", { format: "reel", platforms: ["instagram"], scheduledAt: new Date("2026-07-09T15:00:00Z"), productId: w.product.id });
    await planVideo(w.rt, w.ref, post2.id, "Showcase");
    const b = await makePostVideo(w.rt, w.ref, post2.id);
    // (A8.5) the workspace's next video takes another look family (no same look back to back)
    expect(b.look!.family).not.toBe(a.look!.family);
    expect(b.trackId).toBeTruthy();
    expect(b.trackId).not.toBe(a.trackId);
    // a re-render keeps the look and its parameters; "New video" rotates to another family
    const again = await makePostVideo(w.rt, w.ref, post2.id);
    expect(again.look).toMatchObject({ id: b.look!.id, params: b.look!.params });
    const fresh = await makePostVideo(w.rt, w.ref, post2.id, { fresh: true });
    expect(fresh.look!.family).not.toBe(b.look!.family);
  });

  it("(A8 fix) the cover is the hook scene with the product's name and price, made by code", async () => {
    const w = await world();
    await planVideo(w.rt, w.ref, w.post.id, "Showcase");
    const out = await makePostVideo(w.rt, w.ref, w.post.id);
    const cover = await withWorkspace(db.db, w.ws.id, (s) => mediaRepo.get(s, out.coverMediaId));
    const jpg = await w.store.get(cover!.storageKey);
    expect(cover).toMatchObject({ mime: "image/jpeg" });
    expect(jpg!.subarray(0, 2).toString("hex")).toBe("ffd8");
    // the price row (under the product) has the brand colour's pill on it: the cover isn't the bare plate
    const plate = (w.videos as ReturnType<typeof fakeVideoEngine>).fake!.calls.at(-1)!.scenes[0].plate;
    expect(Buffer.compare(jpg!, plate)).not.toBe(0);
  });
});
