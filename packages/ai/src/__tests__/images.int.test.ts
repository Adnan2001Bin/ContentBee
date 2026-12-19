/* The image engine on a real database (A7, TEST_INFRA=1): a product post gets its photo cut out once (metered, cached
   next to the photo) and placed on a library scene in every ratio its platforms take, with the pixel check passing;
   "Another image" reuses the cut-out, picks another scene and removes the old renders; every fallback is honest (no
   cut-out service, its limit, a failure, the workspace's cap, a failed or capped AI scene, no photo); text and
   published posts are refused; a new post's captions queue its first image. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { FakeClock } from "@contentbee/config";
import { aiRepo, auditRepo, mediaRepo, postsRepo, withWorkspace } from "@contentbee/db";
import { createTestDatabase, makeMember, makePost, makeProduct, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { drawScene, MemoryObjectStore, photoForCutout } from "@contentbee/media";
import type { PostImage } from "@contentbee/shared/rules/images";
import { storageKeys } from "@contentbee/shared/rules/media";
import { uuidv7 } from "@contentbee/config";
import { ensurePhotoCutout, fakeImageEngine, ImageError, makePostImage } from "../images";
import { runQueued, startJob } from "../jobs";
import { FakeCutout } from "../providers/cutout";
import { FakeScenes } from "../providers/scenes";
import { fakeAi, TEST_CAPS } from "../testing";

const run = process.env.TEST_INFRA === "1";
const NOW = "2026-07-06T10:00:00Z";

/** (A7 browser test) A photo whose product leaves the frame at the bottom (legs, a rail, a chain cut by the edge). */
async function edgePhoto(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="100%" height="100%" fill="#f1f0ee"/><rect x="220" y="200" width="160" height="600" fill="#2050a0"/></svg>`;
  return (await photoForCutout(Buffer.from(svg))).jpeg;
}

/** A studio product photo made by code: a red bottle on a light background. */
async function photo(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="100%" height="100%" fill="#f1f0ee"/><rect x="200" y="220" width="200" height="460" rx="30" fill="#b02838"/><rect x="255" y="140" width="90" height="85" fill="#222"/></svg>`;
  // the media package reads SVG too: its JPEG is the "uploaded" photo
  return (await photoForCutout(Buffer.from(svg))).jpeg;
}

describe.skipIf(!run)("image engine on the database (A7)", () => {
  let db: TestDb;
  let jpeg: Buffer;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
    jpeg = await photo();
  });
  afterAll(async () => db?.drop());

  async function world(o: { cutout?: FakeCutout | null; scenes?: FakeScenes; caps?: typeof TEST_CAPS; withPhoto?: boolean; product?: boolean; format?: "image" | "text" | "story"; status?: "draft" | "published"; photo?: Buffer; choice?: "cutout" | "framed" } = {}) {
    const ws = await makeWorkspace(db.db, { category: "beauty", color: "#c0392b", captionLanguages: ["en"], defaultLanguage: "en" });
    const owner = await makeMember(db.db, ws.id, "owner");
    const store = new MemoryObjectStore();
    const product = o.product === false ? null : await makeProduct(db.db, ws.id, { name: "Rose Eau de Parfum", price: 54, priceKnown: true });
    let photoId: string | null = null;
    if (product && o.withPhoto !== false) {
      const id = uuidv7();
      photoId = id;
      const key = storageKeys.media(ws.id, id, "jpg");
      const bytes = o.photo ?? jpeg;
      await store.put(key, bytes, "image/jpeg");
      await withWorkspace(db.db, ws.id, async (s) => {
        await mediaRepo.create(s, { id, kind: "image", source: "upload", storageKey: key, name: "rose.jpg", mime: "image/jpeg", bytes: bytes.length, width: 600, height: 800, status: "ready", createdBy: owner.id, ...(o.choice ? { cutoutChoice: o.choice } : {}) });
        await mediaRepo.setProductPhotos(s, product.id, [id]);
      });
    }
    const post = await makePost(db.db, ws.id, o.status ?? "draft", { format: o.format ?? "image", platforms: ["facebook", "instagram"], scheduledAt: new Date("2026-07-08T15:00:00Z"), ...(product ? { productId: product.id } : {}) });
    const images = fakeImageEngine(store, { ...(o.cutout !== undefined ? { cutout: o.cutout } : {}), ...(o.scenes ? { scenes: o.scenes } : {}) });
    const ai = fakeAi({ db: db.db, clock: new FakeClock(NOW), caps: o.caps ?? TEST_CAPS, images });
    const ref = { workspaceId: ws.id, memberId: owner.id };
    const rt = { meter: ai.meter, images, db: db.db, clock: ai.clock };
    const read = () => withWorkspace(db.db, ws.id, (s) => postsRepo.get(s, post.id));
    const usage = () => withWorkspace(db.db, ws.id, (s) => aiRepo.usageRows(s));
    return { ws, owner, store, product, post, images, ai, ref, rt, read, usage, photoId };
  }

  it("cuts the photo out once, places it on a library scene in every ratio, checks it and meters the cut-out", async () => {
    const w = await world();
    const img = await makePostImage(w.rt, w.ref, w.post.id);
    expect(img).toMatchObject({ kind: "scene", fallback: null, cutout: { provider: "fake", cached: false }, scene: { provider: "library" }, attempt: 0, costMicros: 20_000 });
    expect(img.check.status).toBe("pass");
    // facebook + instagram take 4:5, 1:1, 1.91:1 (both) and 9:16 (one): a render each
    expect(img.renders.map((r) => r.ratio).sort()).toEqual(["1.91:1", "1:1", "4:5", "9:16"]);
    const saved = (await w.read())!;
    expect(saved.image).toMatchObject({ kind: "scene", renders: img.renders });
    expect(saved.version).toBe(w.post.version);
    await withWorkspace(db.db, w.ws.id, async (s) => {
      for (const r of img.renders) {
        const m = (await mediaRepo.get(s, r.mediaId))!;
        expect(m).toMatchObject({ source: "ai", purpose: "ai_image", status: "ready", mime: "image/jpeg", parentId: null });
        expect(await w.store.get(m.storageKey)).toBeTruthy();
      }
      // the cut-out is kept with the photo; the library doesn't list the engine's images
      const photoId = (await mediaRepo.productPhotos(s, [w.product!.id])).get(w.product!.id)![0].id;
      expect(await mediaRepo.derived(s, photoId, "cutout")).toMatchObject({ source: "derived", mime: "image/png" });
      expect((await mediaRepo.listReady(s, {})).every((m) => m.source !== "ai")).toBe(true);
      const audit = await auditRepo.list(s, 5);
      expect(audit.some((a) => a.action === "post.image")).toBe(true);
    });
    const usage = await w.usage();
    expect(usage.filter((u) => u.task === "image.cutout")).toHaveLength(1);
    expect(usage.find((u) => u.task === "image.cutout")).toMatchObject({ provider: "fake", model: "fake-segment", costMicros: 20_000, images: 1 });
  }, 90_000);

  it("'Another image' reuses the cut-out, takes another direction, keeps the image it replaced one level back", async () => {
    const w = await world();
    const first = await makePostImage(w.rt, w.ref, w.post.id);
    const second = await makePostImage(w.rt, w.ref, w.post.id);
    expect(second).toMatchObject({ kind: "scene", attempt: 1, cutout: { cached: true }, costMicros: 0 });
    expect(second.scene.id).not.toBe(first.scene.id);
    // (A7.5) a new direction: another look than the image it replaces
    expect(second.look!.id).not.toBe(first.look!.id);
    expect(second.previous).toMatchObject({ look: first.look!.id, renders: first.renders });
    expect(w.images.fakeCutout!.calls).toHaveLength(1);
    await withWorkspace(db.db, w.ws.id, async (s) => {
      for (const r of first.renders) expect((await mediaRepo.get(s, r.mediaId))?.deletedAt).toBeNull();
      for (const r of second.renders) expect((await mediaRepo.get(s, r.mediaId))?.deletedAt).toBeNull();
    });
    // a third: the first image's renders go (one level back only)
    const third = await makePostImage(w.rt, w.ref, w.post.id);
    expect(third.previous?.renders).toEqual(second.renders);
    await withWorkspace(db.db, w.ws.id, async (s) => {
      for (const r of first.renders) expect((await mediaRepo.get(s, r.mediaId))?.deletedAt ?? "gone").toBeTruthy();
    });
    expect((await w.usage()).filter((u) => u.task === "image.cutout")).toHaveLength(1);
  }, 150_000);

  it.each([
    ["no cut-out service", null, "no_cutout"],
    ["the service's own limit", "limit", "cutout_limit"],
    ["the service failing", "unavailable", "cutout_failed"],
  ] as const)("%s → the photo framed, said honestly", async (_n, fail, fallback) => {
    const cutout = fail === null ? null : new FakeCutout().failNext(fail);
    const w = await world({ cutout });
    const img = await makePostImage(w.rt, w.ref, w.post.id);
    expect(img).toMatchObject({ kind: "framed", fallback, cutout: null, costMicros: 0 });
    expect(img.check.status).toBe("pass");
    // nothing is charged for a call that failed
    expect((await w.usage()).filter((u) => u.task === "image.cutout" && u.costMicros > 0)).toHaveLength(0);
  });

  it("the workspace's cap → framed, with the cap named", async () => {
    const w = await world({ caps: { monthlyUsd: 15, dailyUsd: 0.000001, globalMonthlyUsd: 30 } });
    const img = await makePostImage(w.rt, w.ref, w.post.id);
    expect(img).toMatchObject({ kind: "framed", fallback: "cap", capScope: "day" });
    expect(w.images.fakeCutout!.calls).toHaveLength(0);
  });

  it("an AI scene that fails or hits the cap → a library scene, said honestly; a working one is metered once", async () => {
    const paid = await world({ scenes: new FakeScenes(true, 40_000) });
    const ok = await makePostImage(paid.rt, paid.ref, paid.post.id);
    expect(ok).toMatchObject({ kind: "scene", fallback: null, scene: { provider: "fake" }, costMicros: 60_000 });
    expect((await paid.usage()).filter((u) => u.task === "image.scene")).toHaveLength(1);

    const failing = await world({ scenes: new FakeScenes(true, 40_000).failNext("unavailable") });
    expect(await makePostImage(failing.rt, failing.ref, failing.post.id)).toMatchObject({ kind: "scene", fallback: "scene_failed", scene: { provider: "library" } });

    // room for the cut-out (0.02) but not the scene (0.04)
    const capped = await world({ scenes: new FakeScenes(true, 40_000), caps: { monthlyUsd: 15, dailyUsd: 0.05, globalMonthlyUsd: 30 } });
    expect(await makePostImage(capped.rt, capped.ref, capped.post.id)).toMatchObject({ kind: "scene", fallback: "scene_cap", scene: { provider: "library" } });
  }, 90_000);

  it("no product → a template card; a product without a photo → a card that says so", async () => {
    const tip = await world({ product: false });
    expect(await makePostImage(tip.rt, tip.ref, tip.post.id)).toMatchObject({ kind: "card", fallback: null, scene: { provider: "none" }, cutout: null, costMicros: 0 });
    const bare = await world({ withPhoto: false });
    expect(await makePostImage(bare.rt, bare.ref, bare.post.id)).toMatchObject({ kind: "card", fallback: "no_photo" });
  });

  it("a story is one tall image; text and published posts are refused", async () => {
    const story = await world({ format: "story" });
    expect((await makePostImage(story.rt, story.ref, story.post.id)).renders.map((r) => r.ratio)).toEqual(["9:16"]);
    const text = await world({ format: "text" });
    await expect(makePostImage(text.rt, text.ref, text.post.id)).rejects.toBeInstanceOf(ImageError);
    const out = await world({ status: "published" });
    await expect(makePostImage(out.rt, out.ref, out.post.id)).rejects.toMatchObject({ code: "locked" });
  });

  it("as a job: image.generate runs through the queue; a new post's captions queue its first image once", async () => {
    const w = await world();
    const job = await startJob(w.ai, w.ref, "image.generate", { postId: w.post.id, via: "web" }, w.post.id);
    expect(await runQueued(w.ai, w.ai.memQueue.drain())).toEqual(["done"]);
    const r = (await w.read())!;
    expect((r.image as PostImage).runId).toBe(job.id);

    const fresh = await world();
    await withWorkspace(db.db, fresh.ws.id, (s) => postsRepo.update(s, fresh.post.id, { status: "idea" }));
    await startJob(fresh.ai, fresh.ref, "post.generate", { postId: fresh.post.id }, fresh.post.id);
    expect(await runQueued(fresh.ai, fresh.ai.memQueue.drain())).toEqual(["done"]);
    // the captions' job queued the image job
    expect(await runQueued(fresh.ai, fresh.ai.memQueue.drain())).toEqual(["done"]);
    expect(((await fresh.read())!.image as PostImage).kind).toBe("scene");
    expect(fresh.ai.memQueue.drain()).toHaveLength(0);
  }, 90_000);

  it("a cut-out from an earlier run is used even with the service gone (cached once per photo)", async () => {
    const w = await world();
    await makePostImage(w.rt, w.ref, w.post.id);
    const offline = { ...w.rt, images: { ...w.images, cutout: null } };
    expect(await makePostImage(offline, w.ref, w.post.id)).toMatchObject({ kind: "scene", fallback: null, cutout: { cached: true } });
    // drawScene is the library's own: a smoke check that the export works outside the engine
    expect((await drawScene({ kind: "gradient", wall: ["#fff", "#eee"], floor: ["#eee", "#ddd"], light: { x: 0.5, y: 0.1, strength: 0.2 }, horizon: 0.6, grain: 0 }, 8, 8)).length).toBeGreaterThan(0);
  }, 90_000);

  /* ---------- A7 browser-test fixes ---------- */

  it("a cut-out that leaves the photo's edge → the photo framed, said honestly; its edges are kept with the cut-out", async () => {
    const w = await world({ photo: await edgePhoto() });
    const img = await makePostImage(w.rt, w.ref, w.post.id);
    expect(img).toMatchObject({ kind: "framed", fallback: "edge_cut", cutout: null });
    expect(img.edges!.bottom).toBeGreaterThan(0.1);
    expect(img.check.status).toBe("pass");
    await withWorkspace(db.db, w.ws.id, async (s) => {
      const cut = (await mediaRepo.derived(s, w.photoId!, "cutout"))!;
      expect((cut.info as { edges: { bottom: number } }).edges.bottom).toBeGreaterThan(0.1);
    });
    // the next image doesn't ask the service again
    await makePostImage(w.rt, w.ref, w.post.id);
    expect(w.images.fakeCutout!.calls).toHaveLength(1);
  }, 90_000);

  it("the owner's choice wins: 'framed' makes no cut-out at all; 'cut-out' overrides the edge check", async () => {
    const framed = await world({ choice: "framed" });
    expect(await makePostImage(framed.rt, framed.ref, framed.post.id)).toMatchObject({ kind: "framed", fallback: "owner_framed", cutout: null, costMicros: 0 });
    expect(framed.images.fakeCutout!.calls).toHaveLength(0);

    const forced = await world({ photo: await edgePhoto(), choice: "cutout" });
    const img = await makePostImage(forced.rt, forced.ref, forced.post.id);
    expect(img).toMatchObject({ kind: "scene", fallback: null });
    expect(img.check.status).toBe("pass");

    // a choice saved later is followed by the next image (Autopilot and Telegram run this same function)
    const later = await world();
    expect((await makePostImage(later.rt, later.ref, later.post.id)).kind).toBe("scene");
    await withWorkspace(db.db, later.ws.id, (s) => mediaRepo.setCutoutChoice(s, later.photoId!, "framed"));
    expect(await makePostImage(later.rt, later.ref, later.post.id)).toMatchObject({ kind: "framed", fallback: "owner_framed" });
    // (A7.5) four designed images in every ratio: slower than A7's library scenes
  }, 150_000);

  it("a test-key cut-out is marked (the label names the watermark), a paid one is not", async () => {
    const sandbox = Object.assign(new FakeCutout(0), { sandbox: true });
    const w = await world({ cutout: sandbox });
    const img = await makePostImage(w.rt, w.ref, w.post.id);
    expect(img.cutout).toMatchObject({ sandbox: true });
    // kept with the cut-out: a cached use says it too
    expect((await makePostImage(w.rt, w.ref, w.post.id)).cutout).toMatchObject({ cached: true, sandbox: true });
    const paid = await world();
    expect((await makePostImage(paid.rt, paid.ref, paid.post.id)).cutout?.sandbox).toBeUndefined();
  }, 90_000);

  it("'Another image' doesn't repeat the product's recent scenes", async () => {
    const w = await world();
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) seen.push((await makePostImage(w.rt, w.ref, w.post.id)).scene.id);
    expect(new Set(seen).size).toBe(5);
    // (A8) five full image sets: slow next to the video tests' real render on a laptop
  }, 150_000);

  it("the product sheet's cut-out: none until asked, then made once (metered) and kept; refused for a gone photo", async () => {
    const w = await world();
    expect(await ensurePhotoCutout(w.rt, w.ref, w.photoId!, { make: false })).toMatchObject({ cutout: null, fallback: null, choice: null });
    const made = await ensurePhotoCutout(w.rt, w.ref, w.photoId!, { make: true });
    expect(made.cutout).toMatchObject({ edges: { top: 0, right: 0, bottom: 0, left: 0 } });
    expect((await ensurePhotoCutout(w.rt, w.ref, w.photoId!, { make: true })).cutout?.mediaId).toBe(made.cutout!.mediaId);
    expect(w.images.fakeCutout!.calls).toHaveLength(1);
    expect((await w.usage()).filter((u) => u.task === "image.cutout")).toHaveLength(1);
    // the post's image then uses the kept cut-out
    expect((await makePostImage(w.rt, w.ref, w.post.id)).cutout).toMatchObject({ cached: true });
    const off = await world({ cutout: null });
    expect(await ensurePhotoCutout(off.rt, off.ref, off.photoId!, { make: true })).toMatchObject({ cutout: null, fallback: "no_cutout" });
    await expect(ensurePhotoCutout(w.rt, w.ref, uuidv7(), { make: true })).rejects.toMatchObject({ code: "gone" });
  }, 90_000);

  it("(A7.5) the saved design: a re-render keeps it exactly; every render passes QA; tips and look are on the image", async () => {
    const w = await world();
    const first = await makePostImage(w.rt, w.ref, w.post.id);
    expect(first.design).toBeTruthy();
    expect(first.design!.formats.map((f) => f.ratio).sort()).toEqual(["1.91:1", "1:1", "4:5", "9:16"]);
    expect(first.qa).toMatchObject({ ok: true });
    expect(first.look?.name).toBeTruthy();
    expect(first.design!.background.source).toMatch(/drawn|library/);
    const again = await makePostImage(w.rt, w.ref, w.post.id, { keep: true });
    expect(again.attempt).toBe(first.attempt);
    expect(again.design!.look).toEqual(first.design!.look);
    expect(again.design!.set).toBe(first.design!.set);
    expect(again.design!.params).toEqual(first.design!.params);
    expect(again.design!.formats).toEqual(first.design!.formats);
    // (A7.5 browser test) a re-render keeps the image it replaces as the previous one (like New image)
    expect(again.previous?.renders.map((r) => r.mediaId).sort()).toEqual(first.renders.map((r) => r.mediaId).sort());
  }, 90_000);
});
