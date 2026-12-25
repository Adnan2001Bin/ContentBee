/* I1 · Own images through the API (TEST_INFRA=1; owner decision 2026-12-24). ContentBee doesn't make or change images:
   with IMAGE_ENGINE_ENABLED off (the default) the image engine's routes answer 404, no image job, Photoroom call or
   image analysis happens, the owner's photo is stored and published exactly as uploaded (only its metadata removed),
   each platform's photo rules from the manifests show as plain warnings (never a fix), a post without a photo asks the
   owner (in the bell and on Telegram, once per post and time), adding the photo lets it publish, and approving without
   one makes it a text post on the platforms that take one (Facebook), skipping the others (Instagram), audited.
   A Reel without the owner's video asks for it too. The fake Bot API only; FakeLlm (no paid AI). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertIdeas } from "@contentbee/ai";
import { auditRepo, mediaRepo, postsRepo, schema, withSystem, withWorkspace } from "@contentbee/db";
import { makeAccount } from "@contentbee/db/testing";
import { mediaAsks } from "@contentbee/engine";
import { makeTestPhoto, MemoryObjectStore, stripJpeg } from "@contentbee/media";
import { routes } from "@contentbee/shared/contract";
import { ContentItemSchema, MediaAssetSchema, NotificationSchema, ProductSchema, QualityCheckSchema, StartUploadOutSchema, TelegramLinkCodeSchema, WorkspaceSchema } from "@contentbee/shared/contract";
import type { PlatformPost } from "@contentbee/shared/platforms/types";
import { type InlineButton } from "@contentbee/telegram";
import { eq } from "drizzle-orm";
import { Agent, makeHarness, ORIGIN, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";
import { resetLinkTries } from "../telegram/handle";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = "2026-04-07T15:00";
const ENGINE_ROUTES = ["posts.newImage", "posts.rerenderImage", "products.photoCutout", "products.setCutoutChoice"];

describe.skipIf(!run)("I1: the owner's own photos through the API (image engine off)", () => {
  let h: Harness<MemoryObjectStore>;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 51_000;
  let chatN = 791_000;
  /** What each platform's publish call got (the engine's PlatformPost, media links included). */
  const sent: PlatformPost[] = [];
  beforeAll(async () => {
    h = await makeHarness({ telegram: true, imageEngine: false, ai: true, config: { publicMediaStream: true } });
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
    for (const p of ["facebook", "instagram"]) {
      const a = h.engine.adapters.get(p);
      const publish = a.publish.bind(a);
      a.publish = async (post, acc, key) => {
        sent.push(post);
        return publish(post, acc, key);
      };
    }
  }, 120_000);
  afterAll(async () => h?.close());

  const team = async () => {
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", timezone: "UTC" });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  };
  async function upload(a: Agent, body: Buffer, mime = "image/jpeg") {
    const s = await a.post("/v1/media/uploads", { kind: "image", name: "photo.jpg", mime, bytes: body.length });
    expect(s.statusCode, s.body).toBe(200);
    const started = StartUploadOutSchema.parse(s.json());
    expect(h.store.receive(started.upload.url, body, mime).ok).toBe(true);
    const done = await a.post(`/v1/media/${started.media.id}/complete`);
    expect(done.statusCode, done.body).toBe(200);
    return MediaAssetSchema.parse(done.json());
  }
  const versions = (caption: string, platforms = ["facebook", "instagram"]) => Object.fromEntries(platforms.map((p) => [p, { captions: { en: caption }, hashtags: [], ratio: "4:5" }]));
  const draft = (over: Record<string, unknown> = {}) => ({ title: "Linen dress", platforms: ["facebook", "instagram"], versions: versions("Our linen dress is back. Swipe to see every colour! Message us to order."), scheduledAt: TOMORROW, ...over });
  async function post(a: Agent, over: Record<string, unknown> = {}) {
    const made = ContentItemSchema.parse((await a.post("/v1/posts", { start: "blank" })).json());
    const saved = await a.put(`/v1/posts/${made.id}`, draft(over));
    expect(saved.statusCode, saved.body).toBe(200);
    return ContentItemSchema.parse(saved.json());
  }
  const quality = async (a: Agent, id: string) => (await a.get(`/v1/posts/${id}/quality`)).json().map((c: unknown) => QualityCheckSchema.parse(c));
  const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
  async function linkTelegram(a: Agent) {
    resetLinkTries();
    const chat = ++chatN;
    const code = TelegramLinkCodeSchema.parse((await a.post("/v1/telegram/link-code")).json());
    await webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: chat, type: "private" }, from: { id: chat, first_name: "T" }, text: `/start ${code.code}` } });
    return chat;
  }
  const tap = (chat: number, messageId: number, b: InlineButton, id: string) => webhook({ update_id: updateId++, callback_query: { id, from: { id: chat }, message: { message_id: messageId, chat: { id: chat, type: "private" } }, data: (b as Extract<InlineButton, { callback_data: string }>).callback_data } });
  const work = async (ws: string) => {
    const mine = h.engine.queue.published.filter((p) => p.ref.workspaceId === ws);
    h.engine.queue.published.length = 0;
    h.engine.queue.published.push(...mine);
    return h.engine.runAll(20, ws);
  };
  /** The file a platform pulled from the public link (the API streams it here: publicMediaStream). */
  async function pulled(url: string): Promise<Buffer> {
    const res = await h.app.inject({ method: "GET", url: url.replace(ORIGIN, "") });
    expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
    return res.rawPayload;
  }

  it("the image engine is off: its routes answer 404, the workspace says so, no image engine in the AI runtime", async () => {
    const t = await team();
    expect(h.ai!.images).toBeNull();
    expect(WorkspaceSchema.parse((await t.as("owner").get("/v1/workspace")).json()).imageEngine).toBe(false);
    const p = await post(t.as("editor"));
    for (const id of ENGINE_ROUTES) {
      const r = routes.find((x) => x.id === id)!;
      const url = r.path.replace(":id", p.id).replace(":mediaId", p.id);
      const res = await t.as("owner").call(r.method, url, r.method === "GET" ? undefined : { choice: "framed" });
      expect(res.statusCode, id).toBe(404);
    }
    // the post's page item has no engine image and says what it needs
    expect(p.image ?? null).toBeNull();
    expect(p.mediaNeed).toEqual({ kind: "photo", count: 1, have: 0 });
  });

  it("an uploaded photo is kept as uploaded: the camera's EXIF goes, the picture data is byte for byte the same", async () => {
    const t = await team();
    const raw = await makeTestPhoto(640, 800, { exif: true });
    const m = await upload(t.as("editor"), raw);
    expect(m).toMatchObject({ kind: "image", status: "ready", width: 640, height: 800, mime: "image/jpeg" });
    const row = await withWorkspace(h.db.db, t.ws.id, (s) => mediaRepo.get(s, m.id));
    const stored = (await h.store.get(row!.storageKey))!;
    expect(stored.includes(Buffer.from("SecretPhone"))).toBe(false);
    expect(stored.equals(stripJpeg(raw).body)).toBe(true);
    // a clean photo (no metadata) is stored exactly as it came
    const clean = await makeTestPhoto(400, 500);
    const c = await upload(t.as("editor"), clean);
    const cRow = await withWorkspace(h.db.db, t.ws.id, (s) => mediaRepo.get(s, c.id));
    expect((await h.store.get(cRow!.storageKey))!.equals(clean)).toBe(true);
  });

  it("a photo post with a photo that fits is published byte for byte as uploaded (no crop, resize or re-encode)", async () => {
    const t = await team();
    for (const p of ["facebook", "instagram"]) await makeAccount(h.db.db, t.ws.id, p, { tokenExpiresAt: new Date("2026-06-01T00:00:00Z") });
    const clean = await makeTestPhoto(1080, 1350, { quality: 90 });
    const m = await upload(t.as("editor"), clean);
    const p = await post(t.as("editor"), { media: [m.id] });
    expect(p.mediaNeed ?? null).toBeNull();
    expect((await quality(t.as("editor"), p.id)).filter((c: { status: string }) => c.status === "fail")).toEqual([]);
    const sub = await t.as("editor").post(`/v1/posts/${p.id}/submit`, draft({ media: [m.id] }));
    expect(sub.json().status).toBe("review");
    expect((await t.as("approver").post(`/v1/posts/${p.id}/approve`, { via: "web" })).statusCode).toBe(200);
    sent.length = 0;
    expect((await t.as("owner").post(`/v1/posts/${p.id}/publish-now`)).statusCode).toBe(200);
    await work(t.ws.id);
    expect(sent.map((x) => x.platform).sort()).toEqual(["facebook", "instagram"]);
    for (const x of sent) {
      expect(x.media).toHaveLength(1);
      expect(x.media[0].url).toBeTruthy();
      expect((await pulled(x.media[0].url!)).equals(clean)).toBe(true);
    }
    // no copy per platform was made (no derived "facebook_4x5" files)
    const derived = await withSystem(h.db.db, (s) => s.tx.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.parentId, m.id)));
    expect(derived.map((d) => d.purpose)).toEqual(["thumb"]);
  });

  it("a 9:16 photo: Instagram's warning says what it needs (the photo is never changed); the publish check stops Instagram only", async () => {
    const t = await team();
    for (const p of ["facebook", "instagram"]) await makeAccount(h.db.db, t.ws.id, p, { tokenExpiresAt: new Date("2026-06-01T00:00:00Z") });
    const tall = await makeTestPhoto(540, 960);
    const m = await upload(t.as("editor"), tall);
    const p = await post(t.as("editor"), { media: [m.id] });
    // a warning never stops Send for approval; the stored check (the worst platform's) says what Instagram needs
    const sub = await t.as("editor").post(`/v1/posts/${p.id}/submit`, draft({ media: [m.id] }));
    expect(sub.statusCode, sub.body).toBe(200);
    const fail = (await quality(t.as("editor"), p.id)).find((c: { status: string }) => c.status === "fail");
    expect(fail?.note).toBe("Instagram feed photos must be between 4:5 and 1.91:1; this one is 9:16.");
    // approving works (the approver saw it)
    expect((await t.as("approver").post(`/v1/posts/${p.id}/approve`, { via: "web" })).statusCode).toBe(200);
    sent.length = 0;
    await t.as("owner").post(`/v1/posts/${p.id}/publish-now`);
    await work(t.ws.id);
    // Facebook got the photo as uploaded; Instagram's job failed before posting with the same plain sentence
    expect(sent.map((x) => x.platform)).toEqual(["facebook"]);
    expect((await pulled(sent[0].media[0].url!)).equals(tall)).toBe(true);
    const jobs = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.publishJobs).where(eq(schema.publishJobs.postId, p.id)));
    const ig = jobs.find((j) => j.platform === "instagram")!;
    expect(ig.state).toBe("failed");
    expect(ig.note ?? "").toContain("Instagram feed photos must be between 4:5 and 1.91:1; this one is 9:16.");
  });

  it("no image job, no Photoroom call, no image analysis: writing a photo post with the AI on queues text only", async () => {
    const t = await team();
    const p = await post(t.as("editor"));
    const calls = h.ai!.fake.calls.length;
    h.ai!.memQueue.drain();
    const res = await t.as("editor").post(`/v1/posts/${p.id}/generate`, {});
    expect(res.statusCode, res.body).toBe(202);
    const queued = h.ai!.memQueue.drain();
    expect(queued).toHaveLength(1);
    const { runQueued } = await import("@contentbee/ai");
    expect((await runQueued(h.ai!, queued)).length).toBe(1);
    // the text job queued no image job after it (with the engine on it would: "image.generate")
    expect(h.ai!.memQueue.drain()).toEqual([]);
    const tasks = h.ai!.fake.calls.slice(calls).map((c) => c.task);
    expect(tasks).not.toContain("image.analyze");
    expect(tasks.some((x) => x.startsWith("image."))).toBe(false);
    const after = ContentItemSchema.parse((await t.as("editor").get(`/v1/posts/${p.id}`)).json());
    expect(after.image ?? null).toBeNull();
    expect(after.mediaNeed).toEqual({ kind: "photo", count: 1, have: 0 });
  });

  it("asks for the photo in good time, in the app's bell and on Telegram, once per post and time; adding the photo then publishes it", async () => {
    const t = await team();
    for (const p of ["facebook", "instagram"]) await makeAccount(h.db.db, t.ws.id, p, { tokenExpiresAt: new Date("2026-06-01T00:00:00Z") });
    const chat = await linkTelegram(t.as("owner"));
    const p = await post(t.as("editor"));
    const asked = async () => (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).filter((x) => x.action === "post.media_asked" && x.targetId === p.id).length;
    // far out (more than 48 hours): nothing yet (other tests' posts share the database: only this one is counted)
    await t.as("editor").put(`/v1/posts/${p.id}`, draft({ scheduledAt: "2026-04-10T15:00" }));
    await mediaAsks(h.engine.e);
    expect(await asked()).toBe(0);
    await t.as("editor").put(`/v1/posts/${p.id}`, draft());
    const before = h.tg.sent.length;
    expect(await mediaAsks(h.engine.e)).toBeGreaterThanOrEqual(1);
    expect(await asked()).toBe(1);
    // the bell: one notice for the people who approve, linking to the post
    const bell = (await t.as("owner").get("/v1/notifications")).json().map((n: unknown) => NotificationSchema.parse(n)).filter((n: { kind: string }) => n.kind === "media_needed");
    expect(bell).toHaveLength(1);
    expect(bell[0].text).toContain("“Linen dress” needs a photo before it can go out");
    expect(bell[0].text).toContain("Instagram needs a photo or video, so this post goes to Facebook only, as a text post.");
    // Telegram: the ask with a link to add it in the app
    const ask = h.tg.sent.slice(before).find((m) => m.chatId === chat)!;
    expect(ask.text).toContain("needs a photo before it can go out");
    expect(JSON.stringify(ask.buttons ?? []) + (ask.text ?? "")).toContain(`/app/studio/${p.id}`);
    // never twice for the same post and time; a new time asks again
    await mediaAsks(h.engine.e);
    expect(await asked()).toBe(1);
    await t.as("editor").put(`/v1/posts/${p.id}`, draft({ scheduledAt: "2026-04-07T18:00" }));
    await mediaAsks(h.engine.e);
    expect(await asked()).toBe(2);

    // without the photo it can't be approved (it says what to do); with it, it is approved and published
    await t.as("editor").post(`/v1/posts/${p.id}/submit`, draft({ scheduledAt: "2026-04-07T18:00" }));
    const refused = await t.as("approver").post(`/v1/posts/${p.id}/approve`, { via: "web" });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.message).toMatch(/This post needs a photo\. Add it, or use “Approve as text post”/);
    const m = await upload(t.as("editor"), await makeTestPhoto(1080, 1080));
    const withPhoto = ContentItemSchema.parse((await t.as("editor").put(`/v1/posts/${p.id}`, draft({ media: [m.id], scheduledAt: "2026-04-07T18:00" }))).json());
    expect(withPhoto.mediaNeed ?? null).toBeNull();
    await t.as("editor").post(`/v1/posts/${p.id}/submit`, draft({ media: [m.id], scheduledAt: "2026-04-07T18:00" }));
    expect((await t.as("approver").post(`/v1/posts/${p.id}/approve`, { via: "web" })).statusCode).toBe(200);
    sent.length = 0;
    await t.as("owner").post(`/v1/posts/${p.id}/publish-now`);
    await work(t.ws.id);
    expect(sent.map((x) => x.platform).sort()).toEqual(["facebook", "instagram"]);
  }, 60_000);

  it("approve without media (Telegram): a text post on Facebook only, Instagram skipped and said so, the caption made for text, audited", async () => {
    const t = await team();
    for (const p of ["facebook", "instagram"]) await makeAccount(h.db.db, t.ws.id, p, { tokenExpiresAt: new Date("2026-06-01T00:00:00Z") });
    const chat = await linkTelegram(t.as("owner"));
    const p = await post(t.as("editor"));
    const sub = await t.as("editor").post(`/v1/posts/${p.id}/submit`, draft());
    expect(sub.json().status).toBe("review");
    // the approval request carries the ask: the need, what approving without one does, a link to add it; no plain Approve
    const preview = [...h.tg.to(chat)].reverse().find((m) => (m.buttons ?? []).flat().some((b) => /Approve/.test(b.text)))!;
    expect(preview.text).toContain("This post needs a photo.");
    expect(preview.text).toContain("Instagram needs a photo or video, so this post goes to Facebook only, as a text post.");
    const labels = (preview.buttons ?? []).flat().map((b) => b.text);
    expect(labels).toContain("✅ Approve as text post");
    expect(labels.some((l) => l === "✅ Approve")).toBe(false);
    expect(labels.some((l) => /New image|Another image/.test(l))).toBe(false);
    // the ask sweep doesn't ask again for the same post and time (the approval request was the ask)
    await mediaAsks(h.engine.e);
    expect((await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).filter((x) => x.action === "post.media_asked" && x.targetId === p.id)).toHaveLength(1);

    // the app's copy of the chat lists the ask with its button (the response schema knows `approve_text`)
    const msgs = await t.as("owner").get("/v1/telegram/messages");
    expect(msgs.statusCode, msgs.body).toBe(200);
    expect(JSON.stringify(msgs.json())).toContain("approve_text");
    const btn = (preview.buttons ?? []).flat().find((b) => b.text === "✅ Approve as text post")!;
    await tap(chat, preview.messageId, btn, "cb-text");
    const after = ContentItemSchema.parse((await t.as("owner").get(`/v1/posts/${p.id}`)).json());
    expect(after).toMatchObject({ status: "scheduled", format: "text", platforms: ["facebook"] });
    expect(after.mediaNeed ?? null).toBeNull();
    // the caption lost the sentence that pointed at the picture (FakeLlm's text_post edit, checked by code)
    expect(after.captions.en).toBe("Our linen dress is back. Message us to order.");
    const said = h.tg.to(chat).map((m) => m.text ?? "").join("\n");
    expect(said).toContain("as a text post. It goes out");
    expect(said).toContain("on Facebook only");
    const audit = (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).find((x) => x.action === "post.text_only")!;
    expect((audit.detail as { what: string }).what).toBe("Approved “Linen dress” without a photo: Instagram needs a photo or video, so this post goes to Facebook only, as a text post.");
    expect(audit.detail).toMatchObject({ kept: ["facebook"], skipped: ["instagram"] });
    expect(audit.via).toBe("telegram");

    // it publishes on Facebook as a text post (no file); Instagram gets no job
    sent.length = 0;
    await t.as("owner").post(`/v1/posts/${p.id}/publish-now`);
    await work(t.ws.id);
    expect(sent.map((x) => [x.platform, x.format, x.media.length])).toEqual([["facebook", "text", 0]]);
  }, 60_000);

  it("approve without media (web): the same text post through the route, quickly; plain Approve is refused first", async () => {
    const t = await team();
    const p = await post(t.as("editor"));
    await t.as("editor").post(`/v1/posts/${p.id}/submit`, draft());
    const no = await t.as("approver").post(`/v1/posts/${p.id}/approve`, { via: "web" });
    expect(no.statusCode).toBe(422);
    expect(no.json().error.message).toContain("This post needs a photo. Add it, or use “Approve as text post”");
    const t0 = Date.now();
    const ok = await t.as("approver").post(`/v1/posts/${p.id}/approve-without-media`, { via: "web" });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(ContentItemSchema.parse(ok.json())).toMatchObject({ status: "scheduled", format: "text", platforms: ["facebook"] });
    const audit = (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).find((x) => x.action === "post.text_only" && x.targetId === p.id)!;
    expect(audit.via).toBe("web");
  });

  it("(LI1 live test) approve without media: a caption that points at no picture goes out exactly as approved", async () => {
    const t = await team();
    const words = "Our linen dress is back, light and breezy. Message us to order.";
    const p = await post(t.as("editor"), { platforms: ["facebook"], versions: versions(words, ["facebook"]) });
    await t.as("editor").post(`/v1/posts/${p.id}/submit`, draft({ platforms: ["facebook"], versions: versions(words, ["facebook"]) }));
    const ok = await t.as("approver").post(`/v1/posts/${p.id}/approve-without-media`, { via: "web" });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ContentItemSchema.parse(ok.json())).toMatchObject({ format: "text", captions: { en: words } });
    const audit = (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).find((x) => x.action === "post.text_only" && x.targetId === p.id)!;
    expect(audit.detail).toMatchObject({ caption: "kept" });
  });

  it("approve without media: refused when no platform of the post takes text; refused for a post that has its photo", async () => {
    const t = await team();
    const ig = await post(t.as("editor"), { platforms: ["instagram"], versions: versions("A new colour.", ["instagram"]) });
    await t.as("editor").post(`/v1/posts/${ig.id}/submit`, draft({ platforms: ["instagram"], versions: versions("A new colour.", ["instagram"]) }));
    const no = await t.as("approver").post(`/v1/posts/${ig.id}/approve-without-media`, { via: "web" });
    expect(no.statusCode).toBe(409);
    expect(no.json().error.message).toBe("None of this post's platforms takes a text-only post (Instagram needs a photo or video), so it can't be approved without one.");
    const m = await upload(t.as("editor"), await makeTestPhoto(800, 1000));
    const has = await post(t.as("editor"), { media: [m.id] });
    await t.as("editor").post(`/v1/posts/${has.id}/submit`, draft({ media: [m.id] }));
    expect((await t.as("approver").post(`/v1/posts/${has.id}/approve-without-media`, { via: "web" })).statusCode).toBe(422);
    // a viewer can't
    expect((await t.as("viewer").post(`/v1/posts/${has.id}/approve-without-media`, { via: "web" })).statusCode).toBe(403);
  });

  it("a Reel without the owner's video asks for a video (bell + Telegram), never offers a text post", async () => {
    const t = await team();
    const chat = await linkTelegram(t.as("owner"));
    const p = await post(t.as("editor"));
    await withSystem(h.db.db, (s) => s.tx.update(schema.posts).set({ format: "reel" }).where(eq(schema.posts.id, p.id)));
    expect(ContentItemSchema.parse((await t.as("editor").get(`/v1/posts/${p.id}`)).json()).mediaNeed).toEqual({ kind: "video", count: 1, have: 0 });
    const before = h.tg.sent.length;
    await mediaAsks(h.engine.e);
    const ask = h.tg.sent.slice(before).find((m) => m.chatId === chat && (m.text ?? "").includes("Linen dress"))!;
    expect(ask.text).toContain("“Linen dress” needs your video before it can go out");
    expect(JSON.stringify(ask.buttons ?? [])).not.toContain("text post");
    const bell = (await t.as("owner").get("/v1/notifications")).json().filter((n: { kind: string }) => n.kind === "media_needed");
    expect(bell[0].text).toContain("Upload it in the app.");
  });

  it("planning uses the owner's product photos (the first that fits every platform); a product without photos asks", async () => {
    const t = await team();
    const a = t.as("editor");
    const tall = await upload(a, await makeTestPhoto(540, 960, { color: "#335599" }));
    const fit = await upload(a, await makeTestPhoto(800, 1000, { color: "#993355" }));
    const made = await a.post("/v1/products", { name: "Linen dress", category: "Dresses", price: 49, sizes: "", stock: 4, color: "#ffffff", shape: "dress", tags: [], images: [tall.id, fit.id] });
    expect(made.statusCode, made.body).toBe(200);
    const product = ProductSchema.parse(made.json());
    const bare = ProductSchema.parse((await a.post("/v1/products", { name: "Wool scarf", category: "Scarves", price: 19, sizes: "", stock: 4, color: "#ffffff", shape: "scarf", tags: [] })).json());
    const rows = await withWorkspace(h.db.db, t.ws.id, (s) =>
      insertIdeas(s, { tz: "UTC", captionLanguages: ["en"] }, [
        { title: "Linen dress photo", at: "2026-04-08T10:00", productId: product.id, format: "image", platforms: ["facebook", "instagram"] },
        { title: "Linen dress carousel", at: "2026-04-08T12:00", productId: product.id, format: "carousel", platforms: ["facebook", "instagram"] },
        { title: "Scarf photo", at: "2026-04-09T10:00", productId: bare.id, format: "image", platforms: ["facebook"] },
      ], null),
    );
    const media = await withWorkspace(h.db.db, t.ws.id, (s) => postsRepo.media(s, rows.map((r) => r.id)));
    expect((media.get(rows[0].id) ?? []).map((m) => m.id)).toEqual([fit.id]);
    expect((media.get(rows[1].id) ?? []).map((m) => m.id)).toEqual([fit.id, tall.id]);
    expect(media.get(rows[2].id) ?? []).toEqual([]);
    expect(ContentItemSchema.parse((await a.get(`/v1/posts/${rows[2].id}`)).json()).mediaNeed).toEqual({ kind: "photo", count: 1, have: 0 });
  });
  it("(fix round 1) \"Start from a product\" attaches the product's own photo; a product without photos still asks", async () => {
    const t = await team();
    const a = t.as("editor");
    const photo = await upload(a, await makeTestPhoto(800, 1000, { color: "#559933" }));
    const product = ProductSchema.parse((await a.post("/v1/products", { name: "Silk shirt", category: "Shirts", price: 39, sizes: "", stock: 4, color: "#ffffff", shape: "shirt", tags: [], images: [photo.id] })).json());
    const bare = ProductSchema.parse((await a.post("/v1/products", { name: "Cotton cap", category: "Caps", price: 12, sizes: "", stock: 4, color: "#ffffff", shape: "cap", tags: [] })).json());
    const made = await a.post("/v1/posts", { start: "product", productId: product.id });
    expect(made.statusCode, made.body).toBe(200);
    const post = ContentItemSchema.parse(made.json());
    expect((post.media ?? []).map((m) => m.id)).toEqual([photo.id]);
    expect(post.mediaNeed ?? null).toBeNull();
    const reread = ContentItemSchema.parse((await a.get(`/v1/posts/${post.id}`)).json());
    expect((reread.media ?? []).map((m) => m.id)).toEqual([photo.id]);
    const without = ContentItemSchema.parse((await a.post("/v1/posts", { start: "product", productId: bare.id })).json());
    expect(without.media ?? []).toEqual([]);
    expect(without.mediaNeed).toEqual({ kind: "photo", count: 1, have: 0 });
  });
  it("(fix round 1) a stored quality run with the engine's rows (a template card, an image ratio) shows the owner's photo checks instead", async () => {
    const t = await team();
    const a = t.as("editor");
    const p = await post(a);
    const review = { checks: [{ label: "Reads naturally", status: "pass" }] };
    await withWorkspace(h.db.db, t.ws.id, (s) =>
      postsRepo.addQuality(s, { postId: p.id, ranAt: new Date(), score: 90, blocking: false, review, checks: [
        { label: "No product photo used", status: "pass", note: "A template card with your brand colours" },
        { label: "Image ratio fits Instagram (4:5)", status: "pass" },
        { label: "Reads naturally", status: "pass" },
      ] }),
    );
    const shown = (await quality(a, p.id)) as { label: string; status: string; note?: string }[];
    expect(shown.filter((c) => /Image ratio|No product photo used|template card/.test(`${c.label} ${c.note ?? ""}`))).toEqual([]);
    expect(shown.find((c) => c.label === "Your photo is added")).toMatchObject({ status: "fail" });
    expect(shown.at(-1)).toMatchObject({ label: "Reads naturally", status: "pass" });
  });
});
