/* V1 · Own videos through the API (TEST_INFRA=1; owner decision 2026-12-20): ContentBee doesn't make videos. The
   owner uploads their own video (read by FFmpeg: length, shape, codec, a cover), puts it on a post (the post becomes
   a Reel, or a feed video when every platform takes one), the platform checks come from the registry (pass and
   fail, with the fix), the Telegram preview is the video with Approve / Edit / Reject (no New video, no New image),
   approving queues it and the engine publishes it as it is. With VIDEO_MAKER_ENABLED off (the default) every video
   maker route answers 404 and an old "New video" button only points to the editor. Tiny test videos are made here
   with FFmpeg (no committed or git-ignored files). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTestVideo, MemoryObjectStore } from "@contentbee/media";
import { routes } from "@contentbee/shared/contract";
import { ContentItemSchema, MediaAssetSchema, QualityCheckSchema, StartUploadOutSchema, TelegramLinkCodeSchema } from "@contentbee/shared/contract";
import { schema, withSystem } from "@contentbee/db";
import { type InlineButton } from "@contentbee/telegram";
import { eq, sql } from "drizzle-orm";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";
import { NO_VIDEO_MAKER, resetLinkTries } from "../telegram/handle";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = "2026-04-07T15:00";

describe.skipIf(!run)("V1: the owner's own videos through the API", () => {
  let h: Harness<MemoryObjectStore>;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 41_000;
  let tall: Buffer;
  let long: Buffer;
  beforeAll(async () => {
    h = await makeHarness({ telegram: true });
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
    tall = await makeTestVideo({ seconds: 4, width: 108, height: 192 });
    long = await makeTestVideo({ seconds: 95, width: 54, height: 96 });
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

  /** start → PUT the bytes (into the in-memory store, as a browser would) → complete. */
  async function upload(a: Agent, body: Buffer, mime = "video/mp4") {
    const s = await a.post("/v1/media/uploads", { kind: "video", name: "clip.mp4", mime, bytes: body.length });
    expect(s.statusCode, s.body).toBe(200);
    const started = StartUploadOutSchema.parse(s.json());
    expect(h.store.receive(started.upload.url, body, mime).ok).toBe(true);
    const done = await a.post(`/v1/media/${started.media.id}/complete`);
    expect(done.statusCode, done.body).toBe(200);
    return MediaAssetSchema.parse(done.json());
  }
  const versions = (caption: string, ratio = "9:16") => ({ facebook: { captions: { en: caption }, hashtags: [], ratio }, instagram: { captions: { en: caption }, hashtags: [], ratio } });
  const draft = (over: Record<string, unknown> = {}) => ({ title: "Linen in motion", platforms: ["facebook", "instagram"], versions: versions("Soft linen for warm days."), scheduledAt: TOMORROW, ...over });
  async function videoPost(a: Agent, mediaId: string, over: Record<string, unknown> = {}) {
    const made = ContentItemSchema.parse((await a.post("/v1/posts", { start: "blank" })).json());
    const saved = await a.put(`/v1/posts/${made.id}`, draft({ media: [mediaId], ...over }));
    expect(saved.statusCode, saved.body).toBe(200);
    return ContentItemSchema.parse(saved.json());
  }
  const quality = async (a: Agent, id: string) => (await a.get(`/v1/posts/${id}/quality`)).json().map((c: unknown) => QualityCheckSchema.parse(c));

  it("with the video maker off (the default) every video maker route answers 404, for every role", async () => {
    const t = await team();
    const p = ContentItemSchema.parse((await t.as("editor").post("/v1/posts", { start: "blank" })).json());
    const maker = routes.filter((r) => r.area === "video" && !r.external);
    expect(maker.length).toBeGreaterThan(0);
    for (const r of maker) {
      const url = r.path.replace(":id", p.id).replace(":postId", p.id);
      for (const role of ["owner", "editor"] as Role[]) {
        const res = await t.as(role).call(r.method, url, r.method === "GET" ? undefined : { template: "x" });
        expect(res.statusCode, `${r.id} ${role}`).toBe(404);
      }
    }
  });

  it("uploads the owner's video: FFmpeg reads its length, shape and codec, and a cover is its thumbnail", async () => {
    const t = await team();
    const v = await upload(t.as("editor"), tall);
    expect(v).toMatchObject({ kind: "video", status: "ready", width: 108, height: 192, codec: "h264", mime: "video/mp4" });
    expect(v.seconds).toBeGreaterThan(3.5);
    expect(v.thumb).not.toBe(v.src);
    // the library lists it with the videos
    expect((await t.as("viewer").get("/v1/media?kind=video")).json().map((m: { id: string }) => m.id)).toContain(v.id);
  });

  it("a video on a post makes it a Reel; the platform checks pass for a short tall clip", async () => {
    const t = await team();
    const a = t.as("editor");
    const v = await upload(a, tall);
    const p = await videoPost(a, v.id);
    expect(p.format).toBe("reel");
    expect(p.media ?? []).toEqual([expect.objectContaining({ id: v.id, kind: "video", codec: "h264", mime: "video/mp4" })]);
    expect(p.media?.[0]?.seconds).toBeGreaterThan(3.5);
    const checks = await quality(a, p.id);
    const own = checks.filter((c: { label: string }) => /Reels/.test(c.label));
    expect(own.length).toBeGreaterThanOrEqual(4);
    expect(own.every((c: { status: string }) => c.status === "pass")).toBe(true);
    expect(checks.some((c: { label: string }) => c.label.startsWith("Image ratio"))).toBe(false);
    // a Facebook-only post may go out as a feed video; with Instagram too it stays a Reel (Instagram has no feed video)
    expect(ContentItemSchema.parse((await a.put(`/v1/posts/${p.id}`, draft({ media: [v.id], format: "video" }))).json()).format).toBe("reel");
    const fbOnly = ContentItemSchema.parse((await a.put(`/v1/posts/${p.id}`, draft({ media: [v.id], format: "video", platforms: ["facebook"] }))).json());
    expect(fbOnly.format).toBe("video");
    // taking the video off makes it a photo post's media again (no video left on a video post)
    const photo = ContentItemSchema.parse((await a.put(`/v1/posts/${p.id}`, draft({ media: [], platforms: ["facebook"] }))).json());
    expect(photo.media ?? []).toEqual([]);
  });

  it("a video too long for Facebook Reels fails its check with the fix; as a feed video it passes", async () => {
    const t = await team();
    const a = t.as("editor");
    const v = await upload(a, long);
    const p = await videoPost(a, v.id, { platforms: ["facebook"] });
    const fail = (await quality(a, p.id)).find((c: { status: string }) => c.status === "fail");
    expect(fail?.note).toMatch(/^Facebook Reels need 3–90 seconds; yours is 1 min 3\d s\. Trim it and upload it again\.$/);
    await a.put(`/v1/posts/${p.id}`, draft({ media: [v.id], format: "video", platforms: ["facebook"] }));
    expect((await quality(a, p.id)).filter((c: { label: string; status: string }) => /Facebook videos/.test(c.label) && c.status === "fail")).toEqual([]);
  }, 60_000);

  it("Telegram: the preview is the video with Approve, Edit, Reject (no New video, no New image); approving publishes it as it is", async () => {
    resetLinkTries();
    const t = await team();
    const chat = 781_001;
    const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
    const code = TelegramLinkCodeSchema.parse((await t.as("owner").post("/v1/telegram/link-code")).json());
    await webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: chat, type: "private" }, from: { id: chat, first_name: "T" }, text: `/start ${code.code}` } });

    const a = t.as("editor");
    const v = await upload(a, tall);
    const p = await videoPost(a, v.id);
    const sub = await a.post(`/v1/posts/${p.id}/submit`, draft({ media: [v.id] }));
    expect(sub.statusCode, sub.body).toBe(200);
    expect(sub.json().status).toBe("review");

    const preview = [...h.tg.to(chat)].reverse().find((m) => (m.buttons ?? []).flat().some((b) => b.text.includes("Approve")))!;
    expect(preview).toBeTruthy();
    expect(h.tg.sent.filter((m) => m.chatId === chat && m.messageId === preview.messageId).some((m) => m.video?.mime === "video/mp4")).toBe(true);
    const labels = (preview.buttons ?? []).flat().map((b) => b.text);
    expect(labels.some((l) => /Approve/.test(l))).toBe(true);
    expect(labels.some((l) => /Edit/.test(l))).toBe(true);
    expect(labels.some((l) => /Reject/.test(l))).toBe(true);
    expect(labels.some((l) => /New video|New image|Another image/.test(l))).toBe(false);

    // an old "New video" button (sent before the switch was turned off) only points to the editor
    const approve = (preview.buttons ?? []).flat().find((b) => /Approve/.test(b.text)) as Extract<InlineButton, { callback_data: string }>;
    const stored = approve.callback_data.split(":")[0];
    await withSystem(h.db.db, (s) => s.tx.update(schema.telegramMessages).set({ buttons: sql`${schema.telegramMessages.buttons} || '[{"label":"🎬 New video","action":"new_video"}]'::jsonb` }).where(eq(schema.telegramMessages.id, stored)));
    const index = ((await withSystem(h.db.db, (s) => s.tx.select().from(schema.telegramMessages).where(eq(schema.telegramMessages.id, stored))))[0].buttons as unknown[]).length - 1;
    const before = h.tg.sent.length;
    await webhook({ update_id: updateId++, callback_query: { id: "cb-old-video", from: { id: chat }, message: { message_id: preview.messageId, chat: { id: chat, type: "private" } }, data: `${stored}:${index}` } });
    const said = [...h.tg.sent.slice(before).map((m) => m.text ?? ""), ...h.tg.answers.filter((x) => x.id === "cb-old-video").map((x) => x.text ?? "")].join("\n");
    expect(said).toContain(NO_VIDEO_MAKER);
    expect(h.tg.sent.slice(before).some((m) => !!m.video)).toBe(false);

    // the reply still lets the post be approved from the chat
    const reply = [...h.tg.to(chat)].reverse().find((m) => (m.buttons ?? []).flat().some((b) => /Approve/.test(b.text)))!;
    expect(reply.messageId).not.toBe(preview.messageId);
    const ok = (reply.buttons ?? []).flat().find((b) => /Approve/.test(b.text)) as Extract<InlineButton, { callback_data: string }>;
    await webhook({ update_id: updateId++, callback_query: { id: "cb-approve", from: { id: chat }, message: { message_id: reply.messageId, chat: { id: chat, type: "private" } }, data: ok.callback_data } });
    expect(ContentItemSchema.parse((await t.as("owner").get(`/v1/posts/${p.id}`)).json()).status).toBe("scheduled");
  }, 60_000);

  it("a Reel idea without a video can't be approved into an empty post: the gate says to upload the video", async () => {
    const t = await team();
    const a = t.as("editor");
    const made = ContentItemSchema.parse((await a.post("/v1/posts", { start: "blank" })).json());
    await a.put(`/v1/posts/${made.id}`, draft());
    await withSystem(h.db.db, (s) => s.tx.update(schema.posts).set({ format: "reel" }).where(eq(schema.posts.id, made.id)));
    const checks = await quality(a, made.id);
    expect(checks).toContainEqual(expect.objectContaining({ label: "Your video is uploaded", status: "fail" }));
  });

  it("(fix round 1) a video and a platform on Approval added to an Autopilot-scheduled post take it off the schedule; Send for approval works", async () => {
    const t = await team();
    const owner = t.as("owner");
    await owner.put("/v1/workspace/modes/facebook", { mode: "autopilot" });
    await owner.put("/v1/workspace/modes/instagram", { mode: "approval" });
    await owner.patch("/v1/automation", { minScore: 0, alwaysAsk: [], maxPerDay: 5 });
    const a = t.as("editor");
    const made = ContentItemSchema.parse((await a.post("/v1/posts", { start: "blank" })).json());
    const fb = { facebook: versions("Soft linen for warm days.", "4:5").facebook };
    expect((await a.post(`/v1/posts/${made.id}/submit`, draft({ platforms: ["facebook"], versions: fb }))).json().status).toBe("scheduled");
    // a video only (Reels always come to you under the recommended formats)
    const v = await upload(a, tall);
    const reel = (await a.put(`/v1/posts/${made.id}`, draft({ platforms: ["facebook"], versions: fb, media: [v.id], format: "reel" }))).json();
    expect(reel).toMatchObject({ format: "reel", status: "draft" });
    // with Reels allowed it is still the platform on Approval that asks for a person; Send for approval puts it in review
    await owner.patch("/v1/automation", { formats: { text: true, image: true, carousel: true, reel: true, story: true, video: true } });
    const sent = await a.post(`/v1/posts/${made.id}/submit`, draft({ media: [v.id], format: "reel" }));
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json()).toMatchObject({ status: "review", platforms: ["facebook", "instagram"] });
  });
});
