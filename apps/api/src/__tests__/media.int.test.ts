/* B5 media against real S3-compatible storage (RustFS from infra/docker-compose.test.yml, port 9100): presigned uploads,
   the checks after them, file redirects, public links, product photos, the onboarding logo and photos, platform
   variants and cleanup. Needs TEST_INFRA=1. */
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeClock } from "@contentbee/config";
import { eq, or } from "drizzle-orm";
import { mediaRepo, settingsReader, withWorkspace } from "@contentbee/db";
import { mediaAssets } from "@contentbee/db/schema";
import { cleanupMedia, makeTestVideo, noScanner, S3ObjectStore, type Scanner } from "@contentbee/media";
import { MediaAssetSchema, ProductSchema, StartUploadOutSchema, WorkspaceSchema } from "@contentbee/shared/contract";
import { MB } from "@contentbee/shared/rules/media";
import * as media from "../services/media";
import type { ServiceDeps } from "../services/common";
import { Agent, makeHarness, onboardingDraft, ORIGIN, signUp, type Harness } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";

const store = new S3ObjectStore({
  endpoint: process.env.TEST_S3_ENDPOINT ?? "http://localhost:9100",
  region: "us-east-1",
  bucket: "contentbee-media-int",
  accessKeyId: "devaccess",
  secretAccessKey: "devsecret-change-me", // the local test store's own password (infra/docker-compose.test.yml)
  forcePathStyle: true,
});

/** The test scanner: anything containing this text is "infected" (like the EICAR test string). */
const MARK = "CB-TEST-VIRUS";
const scanner: Scanner = { enabled: true, scan: async (b) => (b.includes(Buffer.from(MARK)) ? { clean: false, signature: "Test.Virus" } : { clean: true }) };

const jpeg = (w = 640, h = 480, color = "#C2477A") =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } })
    .jpeg()
    .withExif({ IFD0: { Make: "SecretPhone", ImageDescription: "home 51.5007,-0.1246" } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
const mp4 = (extra = "") => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(64, 1), Buffer.from(extra)]);

describe.skipIf(!run)("media (B5)", () => {
  let h: Harness<S3ObjectStore>;
  let deps: ServiceDeps;
  let me: Awaited<ReturnType<typeof signUp>>;

  beforeAll(async () => {
    await store.ensureBucket([ORIGIN]);
    h = await makeHarness({ store, scanner });
    deps = { db: h.db.db, clock: h.clock, email: h.email, appOrigin: ORIGIN, store, scanner: noScanner, settings: settingsReader(h.db.db), switchBounds: {} };
    me = await signUp(h.app);
  });
  afterAll(async () => {
    await h?.close();
  });

  /** start → PUT the bytes (as a browser would) → complete. */
  async function upload(agent: Agent, body: Buffer, o: { kind?: "image" | "logo" | "video"; mime?: string; putMime?: string; name?: string; declared?: number } = {}) {
    const mime = o.mime ?? "image/jpeg";
    const s = await agent.post("/v1/media/uploads", { kind: o.kind ?? "image", name: o.name ?? "photo.jpg", mime, bytes: o.declared ?? body.length });
    expect(s.statusCode, s.body).toBe(200);
    const started = StartUploadOutSchema.parse(s.json());
    const put = await fetch(started.upload.url, { method: "PUT", headers: { ...started.upload.headers, "content-type": o.putMime ?? mime }, body: new Uint8Array(body) });
    const done = await agent.post(`/v1/media/${started.media.id}/complete`);
    return { started, put, done };
  }

  const follow = async (agent: Agent, url: string, o: { workspace?: string | null } = {}) => {
    const res = await agent.get(url, o);
    expect(res.statusCode, res.body).toBe(302);
    expect(res.headers["cache-control"]).toBe("private, max-age=600");
    return Buffer.from(await (await fetch(String(res.headers.location))).arrayBuffer());
  };

  it("uploads a photo straight to storage; the stored copy has no EXIF, is upright and has a thumbnail", async () => {
    const { started, put, done } = await upload(me.agent, await jpeg(640, 480));
    expect(started.media.status).toBe("pending");
    expect(started.upload.url).toContain("X-Amz-Signature");
    expect(started.upload.url).toContain(`ws%2F${me.ownWorkspace}%2Fupload`.replace(/%2F/g, "/"));
    expect(put.status).toBe(200);
    expect(done.statusCode, done.body).toBe(200);
    const asset = MediaAssetSchema.parse(done.json());
    expect(asset).toMatchObject({ status: "ready", kind: "image", mime: "image/jpeg", width: 480, height: 640, name: "photo.jpg" });
    expect(asset.src).toBe(`/v1/media/${asset.id}/file?w=${me.ownWorkspace}`);

    // <img> can't send X-Workspace: the workspace comes from ?w=
    const file = await follow(me.agent, asset.src, { workspace: null });
    const meta = await sharp(file).metadata();
    expect(meta.exif).toBeUndefined();
    expect(file.includes(Buffer.from("SecretPhone"))).toBe(false);
    expect([meta.width, meta.height]).toEqual([480, 640]);
    expect((await sharp(await follow(me.agent, asset.thumb, { workspace: null })).metadata()).format).toBe("webp");

    // the raw upload is gone; complete again is harmless
    expect(await store.head(`ws/${me.ownWorkspace}/upload/${asset.id}`)).toBeNull();
    expect((await me.agent.post(`/v1/media/${asset.id}/complete`)).json().status).toBe("ready");
    expect(MediaAssetSchema.parse((await me.agent.get(`/v1/media/${asset.id}`)).json()).status).toBe("ready");
  });

  it("refuses a bad type or a file that is too big before any upload", async () => {
    const gif = await me.agent.post("/v1/media/uploads", { kind: "image", name: "a.gif", mime: "image/gif", bytes: 100 });
    expect(gif.statusCode).toBe(422);
    expect(gif.json().error.message).toMatch(/JPG, PNG or WebP/);
    const big = await me.agent.post("/v1/media/uploads", { kind: "image", name: "a.jpg", mime: "image/jpeg", bytes: 11 * MB });
    expect(big.statusCode).toBe(422);
    expect(big.json().error.message).toMatch(/over 10 MB/);
    const logo = await me.agent.post("/v1/media/uploads", { kind: "logo", name: "a.png", mime: "image/png", bytes: 3 * MB });
    expect(logo.json().error.message).toMatch(/over 2 MB/);
    expect((await me.agent.post("/v1/media/uploads", { kind: "image", name: "a.jpg", mime: "image/jpeg", bytes: 10, extra: 1 })).statusCode).toBe(422);
  });

  it("the signed Content-Type can't be changed, and an expired upload link is refused by storage", async () => {
    const { put, done } = await upload(me.agent, await jpeg(), { putMime: "text/html" });
    expect(put.status).toBe(403);
    expect(done.statusCode).toBe(422);
    expect(done.json().error.message).toMatch(/didn't receive/);

    const old = await store.presignPut(`ws/${me.ownWorkspace}/upload/expired-test`, { mime: "image/jpeg", expiresIn: 600, signingDate: new Date(Date.now() - 3600_000) });
    const late = await fetch(old.url, { method: "PUT", headers: old.headers, body: new Uint8Array(await jpeg()) });
    expect(late.status).toBe(403);
    expect(await store.head(`ws/${me.ownWorkspace}/upload/expired-test`)).toBeNull();
  });

  it("completing before the file arrived keeps it pending; it works once the PUT is done", async () => {
    const s = StartUploadOutSchema.parse((await me.agent.post("/v1/media/uploads", { kind: "image", name: "late.jpg", mime: "image/jpeg", bytes: 1000 })).json());
    const early = await me.agent.post(`/v1/media/${s.media.id}/complete`);
    expect(early.statusCode).toBe(422);
    expect((await me.agent.get(`/v1/media/${s.media.id}`)).json().status).toBe("pending");
    await fetch(s.upload.url, { method: "PUT", headers: s.upload.headers, body: new Uint8Array(await jpeg(100, 100, "#123456")) });
    expect((await me.agent.post(`/v1/media/${s.media.id}/complete`)).json().status).toBe("ready");
  });

  it("reads the type from the bytes: a text file called .jpg is rejected and deleted", async () => {
    const { started, put, done } = await upload(me.agent, Buffer.from("<html><script>alert(1)</script></html>".repeat(20)));
    expect(put.status).toBe(200);
    expect(done.statusCode).toBe(422);
    expect(done.json().error.message).toMatch(/isn't a JPG, PNG or WebP/);
    const after = (await me.agent.get(`/v1/media/${started.media.id}`)).json();
    expect(after).toMatchObject({ status: "rejected", rejectReason: expect.stringMatching(/isn't/) });
    expect(await store.head(`ws/${me.ownWorkspace}/upload/${started.media.id}`)).toBeNull();
    // rejected for good: complete answers the same, and the file can't be read
    expect((await me.agent.post(`/v1/media/${started.media.id}/complete`)).statusCode).toBe(422);
    expect((await me.agent.get(`/v1/media/${started.media.id}/file`)).statusCode).toBe(404);
  });

  it("refuses a decompression bomb and a file bigger than the limit that was declared small", async () => {
    const side = 50_000;
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(side, 0);
    ihdr.writeUInt32BE(side, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    const small = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).png().toBuffer();
    // replace the real IHDR (bytes 16..29) with the huge one, keeping the chunk layout; a bad CRC is fine for the header check
    const bomb = Buffer.concat([small.subarray(0, 16), ihdr, small.subarray(29)]);
    const b = await upload(me.agent, bomb, { mime: "image/png", name: "bomb.png" });
    expect(b.done.statusCode).toBe(422);
    expect(b.done.json().error.message).toMatch(/too many pixels|couldn't open/);

    const huge = Buffer.concat([await jpeg(), Buffer.alloc(10 * MB)]);
    const big = await upload(me.agent, huge, { declared: 1000 });
    expect(big.done.statusCode).toBe(422);
    expect(big.done.json().error.message).toMatch(/over 10 MB/);
  });

  it("videos are scanned when a scanner is on: an infected file is rejected", async () => {
    const bad = await upload(me.agent, mp4(MARK), { kind: "video", mime: "video/mp4", name: "clip.mp4" });
    expect(bad.done.statusCode).toBe(422);
    expect(bad.done.json().error.message).toMatch(/virus check/);
    // (V1) a real (tiny, made here) video: FFmpeg reads its length, size and codec and takes a cover as its thumbnail
    const good = await upload(me.agent, await makeTestVideo({ seconds: 4, width: 108, height: 192 }), { kind: "video", mime: "video/mp4", name: "clip.mp4" });
    expect(good.done.statusCode, good.done.body).toBe(200);
    const asset = MediaAssetSchema.parse(good.done.json());
    expect(asset).toMatchObject({ status: "ready", kind: "video", mime: "video/mp4", width: 108, height: 192, codec: "h264" });
    expect(asset.seconds).toBeGreaterThan(3.5);
    const cover = await sharp(await follow(me.agent, asset.thumb)).metadata();
    expect([cover.format, cover.width, cover.height]).toEqual(["webp", 108, 192]);
    // the video itself is kept exactly as uploaded
    expect((await follow(me.agent, asset.src)).subarray(4, 8).toString()).toBe("ftyp");
  }, 60_000);

  it("(V1) a file that claims to be a video but FFmpeg can't read is refused, with what to do", async () => {
    const bad = await upload(me.agent, mp4("not really a video"), { kind: "video", mime: "video/mp4", name: "broken.mp4" });
    expect(bad.done.statusCode).toBe(422);
    expect(bad.done.json().error.message).toBe("We couldn't read this video. Save it as an MP4 and upload it again.");
  }, 60_000);

  it("the same photo twice is stored once", async () => {
    const body = await jpeg(300, 300, "#00AA00");
    const a = (await upload(me.agent, body)).done.json();
    const b = (await upload(me.agent, body)).done.json();
    expect(b.id).toBe(a.id);
  });

  it("another workspace's file doesn't exist for you", async () => {
    const mine = (await upload(me.agent, await jpeg(200, 200, "#AA0000"))).done.json();
    const other = await signUp(h.app);
    expect((await other.agent.get(`/v1/media/${mine.id}`)).statusCode).toBe(404);
    expect((await other.agent.get(`/v1/media/${mine.id}/file?w=${other.ownWorkspace}`, { workspace: null })).statusCode).toBe(404);
    // naming the owner's workspace in ?w= doesn't help: not a member
    expect((await other.agent.get(`/v1/media/${mine.id}/file?w=${me.ownWorkspace}`, { workspace: null })).statusCode).toBe(403);
    expect((await new Agent(h.app).get(mine.src, { workspace: null })).statusCode).toBe(401);
    expect((await other.agent.del(`/v1/media/${mine.id}`)).statusCode).toBe(404);
    // and can't be used as a product photo there
    const p = await other.agent.post("/v1/products", { name: "Mug", category: "Home", price: 5, sizes: "", stock: 3, color: "#000000", shape: "box", tags: [], images: [mine.id] });
    expect(p.statusCode).toBe(422);
  });

  it("the library lists ready files newest first; remove hides a file", async () => {
    const one = await signUp(h.app);
    const a = (await upload(one.agent, await jpeg(120, 120, "#111111"), { name: "a.jpg" })).done.json();
    const b = (await upload(one.agent, await jpeg(120, 120, "#222222"), { name: "b.jpg" })).done.json();
    await upload(one.agent, Buffer.from("nope nope nope nope"), { name: "bad.jpg" });
    const list = (await one.agent.get("/v1/media?kind=image")).json();
    expect(list.map((m: { name: string }) => m.name)).toEqual(["b.jpg", "a.jpg"]);
    expect((await one.agent.del(`/v1/media/${a.id}`)).json()).toEqual({ id: a.id });
    expect((await one.agent.get("/v1/media")).json().map((m: { id: string }) => m.id)).toEqual([b.id]);
    expect((await one.agent.get(`/v1/media/${a.id}`)).statusCode).toBe(404);
  });

  it("products keep several photos in order; only ready photos of this workspace", async () => {
    const one = await signUp(h.app);
    const front = (await upload(one.agent, await jpeg(200, 200, "#AA00AA"), { name: "front.jpg" })).done.json();
    const back = (await upload(one.agent, await jpeg(200, 200, "#00AAAA"), { name: "back.jpg" })).done.json();
    const created = await one.agent.post("/v1/products", { name: "Linen Shirt", category: "Shirts", price: 20, sizes: "S–L", stock: 4, color: "#EEEEEE", shape: "tunic", tags: [], images: [front.id, back.id] });
    expect(created.statusCode, created.body).toBe(200);
    const p = ProductSchema.parse(created.json());
    expect(p.images?.map((i) => i.name)).toEqual(["front.jpg", "back.jpg"]);
    expect(p.images?.[0]).toMatchObject({ id: front.id, src: front.src, thumb: front.thumb });

    const swapped = ProductSchema.parse((await one.agent.patch(`/v1/products/${p.id}`, { images: [back.id, front.id] })).json());
    expect(swapped.images?.map((i) => i.id)).toEqual([back.id, front.id]);
    const listed = (await one.agent.get("/v1/products")).json().find((x: { id: string }) => x.id === p.id);
    expect(listed.images.map((i: { id: string }) => i.id)).toEqual([back.id, front.id]);

    const pending = StartUploadOutSchema.parse((await one.agent.post("/v1/media/uploads", { kind: "image", name: "x.jpg", mime: "image/jpeg", bytes: 10 })).json());
    const refused = await one.agent.patch(`/v1/products/${p.id}`, { images: [pending.media.id] });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.message).toMatch(/isn't ready/);

    // the photo stand-in takes a ready photo of this workspace (Phase 4 reads it), and still never a price
    const read = await one.agent.post("/v1/products/analyse-photo", { n: 0, mediaId: front.id });
    expect(read.statusCode).toBe(200);
    expect(read.json().price).toBeUndefined();
    expect((await one.agent.post("/v1/products/analyse-photo", { n: 0, mediaId: pending.media.id })).statusCode).toBe(422);
  });

  it("onboarding: the uploaded logo becomes the brand kit's logo and the photos stay with the products", async () => {
    const one = await signUp(h.app);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#C2477A"/></svg>');
    const logo = (await upload(one.agent, svg, { kind: "logo", mime: "image/svg+xml", name: "logo.svg" })).done.json();
    expect(logo).toMatchObject({ status: "ready", kind: "logo", mime: "image/png" });
    const photo = (await upload(one.agent, await jpeg(300, 400, "#334455"), { name: "dress.jpg" })).done.json();
    const product = {
      key: "k1", name: "Blue Dress", category: "Dresses", price: 30, detail: "", color: "#334455", shape: "dress", tags: [], confirmed: [],
      images: [{ id: photo.id, src: photo.src, name: "dress.jpg" }, { id: "ph-example", src: null, name: "example" }],
      source: "ai", description: "", sizes: "", colors: "", availability: "in", url: "", sku: "",
    };
    const draft = onboardingDraft({ logo: { name: "logo.svg", type: "SVG", width: 64, height: 64, bytes: svg.length, src: logo.src, transparent: true, mediaId: logo.id }, products: [product] });
    const fin = await one.agent.post("/v1/onboarding/finish", draft);
    expect(fin.statusCode, fin.body).toBe(200);
    const ws = WorkspaceSchema.parse((await one.agent.get("/v1/workspace")).json());
    expect(ws.brand.logo).toMatchObject({ id: logo.id, src: logo.src });
    const dress = (await one.agent.get("/v1/products")).json().find((p: { name: string }) => p.name === "Blue Dress");
    expect(dress.images.map((i: { id: string }) => i.id)).toEqual([photo.id]);

    // the logo in use can't be removed; the brand kit can change it
    expect((await one.agent.del(`/v1/media/${logo.id}`)).statusCode).toBe(409);
    const other = (await upload(one.agent, await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer(), { kind: "logo", mime: "image/png", name: "new.png" })).done.json();
    const changed = WorkspaceSchema.parse((await one.agent.patch("/v1/workspace", { brand: { logo: { id: other.id, src: other.src, name: "new.png" } } })).json());
    expect(changed.brand.logo?.id).toBe(other.id);
    expect((await one.agent.patch("/v1/workspace", { brand: { logo: { id: "00000000-0000-7000-8000-000000000000", src: null, name: "x" } } })).statusCode).toBe(422);
    const cleared = WorkspaceSchema.parse((await one.agent.patch("/v1/workspace", { brand: { logo: null } })).json());
    expect(cleared.brand.logo).toBeUndefined();
  });

  it("public links for platforms work while they last, then they are not found", async () => {
    const a = (await upload(me.agent, await jpeg(500, 500, "#ABCDEF"))).done.json();
    const link = await media.createPublicLink(deps, me.ownWorkspace, a.id);
    expect(link.url.startsWith(`${ORIGIN}/v1/public/media/`)).toBe(true);
    const path = link.url.slice(ORIGIN.length);
    const ok = await new Agent(h.app).get(path, { workspace: null });
    expect(ok.statusCode).toBe(302);
    expect((await fetch(String(ok.headers.location))).status).toBe(200);
    h.clock.tick(31 * 60_000);
    const expired = await new Agent(h.app).get(path, { workspace: null });
    expect(expired.statusCode).toBe(404);
    expect(expired.json().error.message).toMatch(/expired/);
    expect((await new Agent(h.app).get("/v1/public/media/not-a-token", { workspace: null })).statusCode).toBe(404);
  });

  it("makes a platform copy once: the ratio closest to the photo, the platform's type, under its size limit", async () => {
    const a = (await upload(me.agent, await jpeg(1200, 1500, "#FEDCBA"))).done.json(); // stored upright: 1500 × 1200
    expect([a.width, a.height]).toEqual([1500, 1200]);
    const v = await media.variantFor(deps, me.ownWorkspace, a.id, "instagram");
    // Instagram takes 4:5, 1:1 and 1.91:1; 5:4 is closest to 1:1 (cropped to 1200 × 1200, JPEG)
    expect(v).toMatchObject({ mime: "image/jpeg", status: "ready", width: 1200, height: 1200 });
    const again = await media.variantFor(deps, me.ownWorkspace, a.id, "instagram");
    expect(again.id).toBe(v.id);
    // derived copies are not files of their own
    expect((await me.agent.get(`/v1/media/${v.id}`)).statusCode).toBe(404);
  });

  it("cleanup deletes unfinished uploads and removed files (objects and rows), and keeps the rest", async () => {
    const one = await signUp(h.app);
    const keep = (await upload(one.agent, await jpeg(150, 150, "#0F0F0F"), { name: "keep.jpg" })).done.json();
    const gone = (await upload(one.agent, await jpeg(150, 150, "#F0F0F0"), { name: "gone.jpg" })).done.json();
    const abandoned = StartUploadOutSchema.parse((await one.agent.post("/v1/media/uploads", { kind: "image", name: "never.jpg", mime: "image/jpeg", bytes: 10 })).json());
    await fetch(abandoned.upload.url, { method: "PUT", headers: abandoned.upload.headers, body: new Uint8Array(await jpeg(50, 50)) });
    await one.agent.del(`/v1/media/${gone.id}`);
    // the removed file's own object and its thumbnail's
    const goneKeys = await withWorkspace(h.db.db, one.ownWorkspace, async (s) =>
      (await s.tx.select().from(mediaAssets).where(or(eq(mediaAssets.id, gone.id), eq(mediaAssets.parentId, gone.id)))).map((m) => m.storageKey),
    );
    expect(goneKeys).toHaveLength(2);
    for (const k of goneKeys) expect(await store.head(k)).not.toBeNull();

    // a day and a bit later (rows were made at the real time; the removal used the app clock, which is earlier)
    const later = new FakeClock(new Date(Date.now() + 25 * 3600_000).toISOString());
    const res = await cleanupMedia({ db: h.db.db, store, clock: later });
    expect(res.files).toBeGreaterThanOrEqual(2);
    for (const k of goneKeys) expect(await store.head(k)).toBeNull();
    expect(await store.head(`ws/${one.ownWorkspace}/upload/${abandoned.media.id}`)).toBeNull();
    const left = await withWorkspace(h.db.db, one.ownWorkspace, async (s) => (await mediaRepo.listReady(s)).map((m) => m.id));
    expect(left).toEqual([keep.id]);
    expect(await withWorkspace(h.db.db, one.ownWorkspace, (s) => mediaRepo.get(s, abandoned.media.id))).toBeNull();
    expect((await one.agent.get(keep.src, { workspace: null })).statusCode).toBe(302);
  });
});
