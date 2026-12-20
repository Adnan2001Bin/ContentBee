/* A8 through the API (TEST_INFRA=1), with the video maker switched on (VIDEO_MAKER_ENABLED; off by default since V1), with the fake renderer, the fake AI and an in-memory `ai` queue: "Make video" is a
   job (the project says "rendering" with the job id), then the project carries the finished video (a file the browser
   can open, its cover, the label, the frame check and each platform's checks) and the storyboard's facts; "Use video"
   puts the MP4 on the post as a reel and the gate's lines come from the video; roles, published posts, a second render
   while one runs and the workspace's cap are refused; the AI off keeps the stand-in; Telegram's "New video" (edit
   role) starts the same job and sends the video to the chat when it is ready; nothing crosses workspaces. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uuidv7 } from "@contentbee/config";
import { aiRepo, automationRepo, mediaRepo, withWorkspace } from "@contentbee/db";
import { makePost, makeProduct } from "@contentbee/db/testing";
import { photoForCutout } from "@contentbee/media";
import { runQueued } from "@contentbee/ai";
import { ContentItemSchema, TelegramLinkCodeSchema, VideoProjectSchema } from "@contentbee/shared/contract";
import { storageKeys } from "@contentbee/shared/rules/media";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";
import { resetLinkTries } from "../telegram/handle";

const run = process.env.TEST_INFRA === "1";
const TOMORROW = new Date("2026-04-07T15:00:00Z");

describe.skipIf(!run)("A8: the video engine through the API", () => {
  let h: Harness;
  let off: Harness;
  let capped: Harness;
  let jpeg: Buffer;
  const people: Record<string, Record<Role, Awaited<ReturnType<typeof signUp>>>> = {};
  let updateId = 19_000;
  beforeAll(async () => {
    // (V1) the video maker is off by default (VIDEO_MAKER_ENABLED): these tests switch it on
    h = await makeHarness({ ai: true, telegram: true, videoMaker: true });
    off = await makeHarness({ videoMaker: true });
    capped = await makeHarness({ ai: { caps: { monthlyUsd: 15, dailyUsd: 0, globalMonthlyUsd: 30 } }, videoMaker: true });
    const four = async (hh: Harness) => ({ owner: await signUp(hh.app), editor: await signUp(hh.app), approver: await signUp(hh.app), viewer: await signUp(hh.app) });
    people.on = await four(h);
    people.off = await four(off);
    people.capped = await four(capped);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="100%" height="100%" fill="#f1f0ee"/><rect x="200" y="220" width="200" height="460" rx="30" fill="#b02838"/><rect x="255" y="140" width="90" height="85" fill="#222"/></svg>`;
    jpeg = (await photoForCutout(Buffer.from(svg))).jpeg;
  });
  afterAll(async () => {
    await h?.close();
    await off?.close();
    await capped?.close();
  });

  async function team(hh: Harness = h, who = people.on, o: { status?: "draft" | "published" } = {}) {
    const t = await teamWorkspace(hh.db.db, who, { planId: "growth", timezone: "UTC", category: "beauty", color: "#c0392b" });
    const as = (role: Role) => {
      const a = new Agent(hh.app);
      a.cookies = new Map(who[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    const product = await makeProduct(hh.db.db, t.ws.id, { name: "Rose Eau de Parfum", price: 54, priceKnown: true, stock: 4 });
    const id = uuidv7();
    const key = storageKeys.media(t.ws.id, id, "jpg");
    await hh.store.put(key, jpeg, "image/jpeg");
    await withWorkspace(hh.db.db, t.ws.id, async (s) => {
      await mediaRepo.create(s, { id, kind: "image", source: "upload", storageKey: key, name: "rose.jpg", mime: "image/jpeg", bytes: jpeg.length, width: 600, height: 800, status: "ready" });
      await mediaRepo.setProductPhotos(s, product.id, [id]);
    });
    const post = await makePost(hh.db.db, t.ws.id, o.status ?? "draft", { productId: product.id, format: "reel", platforms: ["facebook", "instagram"], scheduledAt: TOMORROW, title: "Rose for summer" });
    return { ...t, as, product, post, hh };
  }
  const project = async (a: Agent, id: string) => VideoProjectSchema.parse((await a.get(`/v1/posts/${id}/video`)).json());
  const make = async (a: Agent, id: string, hh: Harness = h, template = "Showcase") => {
    const res = await a.post(`/v1/posts/${id}/video/make`, { template });
    if (res.statusCode !== 200) return { status: res.statusCode, body: res.json() as { error?: { code?: string; message?: string } } };
    const started = VideoProjectSchema.parse(res.json());
    if (hh.ai) await runQueued(hh.ai, hh.ai.memQueue.drain());
    return { status: 200, started };
  };

  it("Make video: a job, then the finished video (file, cover, label, checks) and the storyboard; Use video makes it the reel", async () => {
    const t = await team();
    const r = await make(t.as("editor"), t.post.id);
    expect(r.status).toBe(200);
    expect(r.started!.render).toMatchObject({ state: "rendering", jobId: expect.any(String) });
    const v = await project(t.as("viewer"), t.post.id);
    expect(v.render.state).toBe("done");
    expect(v.storyboard).toMatchObject({ by: "ai" });
    expect(v.scenes).toHaveLength(6);
    const out = v.render.output!;
    expect(out).toMatchObject({ kind: "scene", renderer: "fake", check: { status: "skip" }, src: `/v1/media/${out.mediaId}/file?w=${t.ws.id}` });
    expect(out.coverSrc).toBe(`/v1/media/${out.mediaId}/file?w=${t.ws.id}&v=thumb`);
    expect(out.label).toMatch(/cut out and (placed|laid)|your own product photo|whole product photo/i);
    expect(out.designs?.length).toBeGreaterThan(0);
    expect(out.checks.every((c) => c.ok)).toBe(true);
    expect((await t.as("viewer").get(out.src!)).statusCode).toBe(302);
    expect((await t.as("viewer").get(out.coverSrc!)).statusCode).toBe(302);
    const job = (await t.as("editor").get(`/v1/ai/jobs/${r.started!.render.jobId}`)).json() as { status: string };
    expect(job.status).toBe("done");
    const usage = await withWorkspace(h.db.db, t.ws.id, (s) => aiRepo.usageRows(s));
    expect(usage.filter((u) => u.task === "video.render")).toMatchObject([{ status: "recorded", renders: 1 }]);

    const used = ContentItemSchema.parse((await t.as("editor").post(`/v1/posts/${t.post.id}/video/use`)).json());
    expect(used).toMatchObject({ format: "reel", hasVideo: true });
    expect(used.media!.map((m) => m.id)).toEqual([out.mediaId]);
    expect(used.video).toMatchObject({ mediaId: out.mediaId, src: out.src });
    // the engine's videos aren't in the media library
    const lib = (await t.as("editor").get("/v1/media")).json() as { items?: { id: string }[] } | { id: string }[];
    expect((Array.isArray(lib) ? lib : (lib.items ?? [])).map((m) => m.id)).not.toContain(out.mediaId);
    // another workspace can't read it
    const other = await team();
    expect((await other.as("owner").get(`/v1/posts/${t.post.id}/video`)).statusCode).toBe(404);
    expect((await other.as("owner").get(out.src!)).statusCode).toBe(404);
  });

  it("render again keeps the scenes; edits wait while it renders; a second render while one runs is refused", async () => {
    const t = await team();
    await make(t.as("editor"), t.post.id);
    const before = await project(t.as("editor"), t.post.id);
    const res = await t.as("editor").post(`/v1/posts/${t.post.id}/video/render`);
    expect(res.statusCode, res.body).toBe(200);
    expect(VideoProjectSchema.parse(res.json()).render.state).toBe("rendering");
    expect((await t.as("editor").patch(`/v1/posts/${t.post.id}/video`, { subtitles: true })).statusCode).toBe(409);
    expect((await t.as("editor").post(`/v1/posts/${t.post.id}/video/render`)).statusCode).toBe(409);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const after = await project(t.as("editor"), t.post.id);
    expect(after.render.state).toBe("done");
    expect(after.scenes).toEqual(before.scenes);
    expect(after.render.output!.mediaId).not.toBe(before.render.output!.mediaId);
    // the switch's state is always said (a missing value reads as "on" in the studio)
    expect(after.subtitles).toBe(false);
    const on = await t.as("editor").patch(`/v1/posts/${t.post.id}/video`, { subtitles: true });
    expect(VideoProjectSchema.parse(on.json()).subtitles).toBe(true);
    const off = await t.as("editor").patch(`/v1/posts/${t.post.id}/video`, { subtitles: false });
    expect(VideoProjectSchema.parse(off.json()).subtitles).toBe(false);
  });

  it("roles, a published post and the workspace's cap are refused", async () => {
    const t = await team();
    for (const role of ["viewer", "approver"] as Role[]) {
      expect((await make(t.as(role), t.post.id)).status, role).toBe(403);
      expect((await t.as(role).post(`/v1/posts/${t.post.id}/video/render`)).statusCode, role).toBe(403);
    }
    const out = await team(h, people.on, { status: "published" });
    expect((await make(out.as("owner"), out.post.id)).status).toBe(409);
    const c = await team(capped, people.capped);
    expect(await make(c.as("editor"), c.post.id, capped)).toMatchObject({ status: 402, body: { error: { code: "plan_limit" } } });
    expect((await project(c.as("editor"), c.post.id)).render.state).toBe("idle");
  });

  it("the AI off keeps the stand-in (scenes at once, no file)", async () => {
    const t = await team(off, people.off);
    const r = await make(t.as("editor"), t.post.id, off);
    expect(r.started!.render.state).toBe("done");
    expect(r.started!.scenes.length).toBeGreaterThan(0);
    expect(r.started!.render.output ?? null).toBeNull();
  });

  it("Telegram's New video (edit role) starts the job and sends the video to the chat when it's ready", async () => {
    resetLinkTries();
    const t = await team();
    const chat = 778_001;
    const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
    const code = TelegramLinkCodeSchema.parse((await t.as("owner").post("/v1/telegram/link-code")).json());
    await webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: chat, type: "private" }, from: { id: chat, first_name: "T" }, text: `/start ${code.code}` } });
    // the reel has its video (made and used in the app), then waits for approval
    await make(t.as("editor"), t.post.id);
    expect((await t.as("editor").post(`/v1/posts/${t.post.id}/video/use`)).statusCode).toBe(200);
    const versions = { facebook: { captions: { en: "Rose for warm evenings." }, hashtags: [], ratio: "9:16" }, instagram: { captions: { en: "Rose for warm evenings." }, hashtags: [], ratio: "9:16" } };
    const sub = await t.as("editor").post(`/v1/posts/${t.post.id}/submit`, { title: "Rose for summer", platforms: ["facebook", "instagram"], versions, scheduledAt: "2026-04-07T15:00" });
    expect(sub.statusCode, sub.body).toBe(200);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const preview = [...h.tg.to(chat)].reverse().find((m) => (m.buttons ?? []).flat().some((b) => b.text === "🎬 New video"))!;
    expect(preview).toBeTruthy();
    // the preview itself is the video
    expect(h.tg.sent.filter((m) => m.chatId === chat && m.messageId === preview.messageId).at(-1)?.video?.mime).toBe("video/mp4");
    const btn = (preview.buttons ?? []).flat().find((b) => b.text === "🎬 New video") as { callback_data: string };
    await webhook({ update_id: updateId++, callback_query: { id: "cb-vid", from: { id: chat }, message: { message_id: preview.messageId, chat: { id: chat, type: "private" } }, data: btn.callback_data } });
    const making = h.tg.sent.filter((m) => m.chatId === chat).at(-1)!;
    expect(making.text).toMatch(/Making a new video/);
    // (A8 re-test 3) the tap used up the preview's buttons: the post can still be approved or rejected meanwhile
    expect((making.buttons ?? []).flat().map((b) => b.text)).toEqual(expect.arrayContaining(["✅ Approve", "❌ Reject"]));
    expect((making.buttons ?? []).flat().map((b) => b.text)).not.toContain("🎬 New video");
    expect((await project(t.as("owner"), t.post.id)).render.state).toBe("rendering");
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const v = await project(t.as("owner"), t.post.id);
    expect(v.render.state).toBe("done");
    const sent = h.tg.sent.filter((m) => m.chatId === chat).at(-1)!;
    expect(sent.video?.mime).toBe("video/mp4");
    // (A8 re-test 2) the post has its reel: the new one is offered, never put on by itself
    expect(sent.text).toMatch(/New video ready for “Rose for summer”: use it\?/);
    expect((sent.buttons ?? []).flat().map((b) => b.text)).toEqual(["✅ Use the new video", "↩️ Keep the current one"]);
    // (A8 browser test) the message says what the video is (code-written)
    expect(sent.text).toMatch(/cut out and (placed|laid)|your own product photo|whole product photo/i);
    const first = ContentItemSchema.parse((await t.as("owner").get(`/v1/posts/${t.post.id}`)).json());
    expect(first.video!.mediaId).not.toBe(v.render.output!.mediaId);
    expect(first.newVideo!.mediaId).toBe(v.render.output!.mediaId);
    const tapOn = async (label: string) => {
      const m = [...h.tg.to(chat)].reverse().find((x) => (x.buttons ?? []).flat().some((b) => b.text === label))!;
      const b = (m.buttons ?? []).flat().find((x) => x.text === label) as { callback_data: string };
      await webhook({ update_id: updateId++, callback_query: { id: `cb-${updateId}`, from: { id: chat }, message: { message_id: m.messageId, chat: { id: chat, type: "private" } }, data: b.callback_data } });
    };
    // "Keep the current one": the post keeps its reel everywhere (the app, the gate, publishing's media), the new file goes
    await tapOn("↩️ Keep the current one");
    const keptMsg = h.tg.sent.filter((m) => m.chatId === chat).at(-1)!;
    expect(keptMsg.text).toMatch(/keeps its current video/);
    // (A8 re-test 3) Approve / Reject and another try come back with the reply
    expect((keptMsg.buttons ?? []).flat().map((b) => b.text)).toEqual(["✅ Approve", "❌ Reject", "🎬 New video"]);
    // the Use / Keep message is a video: its buttons go without an edit of its (caption) text
    expect(h.tg.edited.some((e) => e.chatId === chat && h.tg.sent.some((m) => m.messageId === e.messageId && !!m.video))).toBe(false);
    const kept = ContentItemSchema.parse((await t.as("owner").get(`/v1/posts/${t.post.id}`)).json());
    expect(kept.video!.mediaId).toBe(first.video!.mediaId);
    expect(kept.media!.map((m) => m.id)).toEqual([first.video!.mediaId]);
    expect(kept.newVideo ?? null).toBeNull();
    expect((await project(t.as("owner"), t.post.id)).render).toMatchObject({ state: "done", output: { mediaId: first.video!.mediaId }, usedMediaId: first.video!.mediaId });
    expect((await t.as("owner").get(v.render.output!.src!)).statusCode).toBe(404);
    // another New video, then "Use the new video": it is the reel now
    await tapOn("🎬 New video");
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const third = (await project(t.as("owner"), t.post.id)).render.output!;
    await tapOn("✅ Use the new video");
    const usedMsg = h.tg.sent.filter((m) => m.chatId === chat).at(-1)!;
    expect(usedMsg.text).toMatch(/The new video is on “Rose for summer” now/);
    expect((usedMsg.buttons ?? []).flat().map((b) => b.text)).toEqual(["✅ Approve", "❌ Reject", "🎬 New video"]);
    const swapped = ContentItemSchema.parse((await t.as("owner").get(`/v1/posts/${t.post.id}`)).json());
    expect(swapped.video!.mediaId).toBe(third.mediaId);
    expect(swapped.newVideo ?? null).toBeNull();
    // Approve from the reply: the post is approved with the new video
    await tapOn("✅ Approve");
    const approved = ContentItemSchema.parse((await t.as("owner").get(`/v1/posts/${t.post.id}`)).json());
    expect(approved.status).toBe("scheduled");
    expect(approved.video!.mediaId).toBe(third.mediaId);
  });

  it("(A8 browser test) a queued render says it waits; a render whose job stopped reads as failed and can be edited and made again", async () => {
    const t = await team();
    await make(t.as("editor"), t.post.id);
    const started = VideoProjectSchema.parse((await t.as("editor").post(`/v1/posts/${t.post.id}/video/render`)).json());
    // the in-memory queue holds the job: still queued, so the studio says it waits for another video
    expect((await project(t.as("editor"), t.post.id)).render).toMatchObject({ state: "rendering", waiting: true });
    // the worker died and the sweeper failed the job: the project is not stuck
    await withWorkspace(h.db.db, t.ws.id, (s) => aiRepo.failRun(s, started.render.jobId!, "The video stopped before it finished. Try again.", new Date()));
    h.ai!.memQueue.drain();
    const v = await project(t.as("editor"), t.post.id);
    expect(v.render).toMatchObject({ state: "failed", error: "The video stopped before it finished. Try again." });
    expect(v.render.jobId ?? null).toBeNull();
    const edited = await t.as("editor").patch(`/v1/posts/${t.post.id}/video`, { subtitles: true });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(VideoProjectSchema.parse(edited.json()).render.state).toBe("failed");
    const again = await t.as("editor").post(`/v1/posts/${t.post.id}/video/render`);
    expect(again.statusCode, again.body).toBe(200);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    expect((await project(t.as("editor"), t.post.id)).render.state).toBe("done");
  });

  it("(A8 browser test) Use video: the post's media is the video (kind video, its cover as thumb) and each version takes the video's ratio", async () => {
    const t = await team();
    await make(t.as("editor"), t.post.id);
    const used = ContentItemSchema.parse((await t.as("editor").post(`/v1/posts/${t.post.id}/video/use`)).json());
    expect(used.media![0]).toMatchObject({ kind: "video", thumb: expect.stringMatching(/v=thumb/) });
    expect(Object.values(used.versions ?? {}).map((x) => x.ratio)).toEqual(["9:16", "9:16"]);
    expect(used.platforms).toHaveLength(2);
  });

  /* ---------- (A8 re-test 2) ---------- */

  const postOf = async (a: Agent, id: string) => ContentItemSchema.parse((await a.get(`/v1/posts/${id}`)).json());

  it("(A8 re-test 2) an unused New video never hides the post's reel: the post, the gate and publishing keep the used render; Keep is a server action", async () => {
    const t = await team();
    await make(t.as("editor"), t.post.id);
    const a = (await project(t.as("editor"), t.post.id)).render.output!;
    expect((await t.as("editor").post(`/v1/posts/${t.post.id}/video/use`)).statusCode).toBe(200);
    expect((await project(t.as("editor"), t.post.id)).render.usedMediaId).toBe(a.mediaId);
    // a new video (as from Approvals): the newest render is not on the post
    expect((await t.as("editor").post(`/v1/posts/${t.post.id}/video/render`, { fresh: true })).statusCode).toBe(200);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const b = (await project(t.as("editor"), t.post.id)).render.output!;
    expect(b.mediaId).not.toBe(a.mediaId);
    const p = await postOf(t.as("viewer"), t.post.id);
    expect(p.video).toMatchObject({ mediaId: a.mediaId, src: a.src });
    expect(p.newVideo).toMatchObject({ mediaId: b.mediaId });
    expect(p.media!.map((m) => m.id)).toEqual([a.mediaId]);
    // the used file still opens; the gate reads the used render
    expect((await t.as("viewer").get(a.src!)).statusCode).toBe(302);
    // only editors can keep or use
    expect((await t.as("approver").post(`/v1/posts/${t.post.id}/video/keep`)).statusCode).toBe(403);
    const kept = ContentItemSchema.parse((await t.as("editor").post(`/v1/posts/${t.post.id}/video/keep`)).json());
    expect(kept.video!.mediaId).toBe(a.mediaId);
    expect(kept.newVideo ?? null).toBeNull();
    expect((await t.as("viewer").get(b.src!)).statusCode).toBe(404);
    // after a reload of every page the same: the studio's latest render is the used one again
    expect((await project(t.as("viewer"), t.post.id)).render).toMatchObject({ output: { mediaId: a.mediaId }, usedMediaId: a.mediaId });
    // a new render, then Use: the old reel's file goes
    await t.as("editor").post(`/v1/posts/${t.post.id}/video/render`, { fresh: true });
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const c = (await project(t.as("editor"), t.post.id)).render.output!;
    const used = ContentItemSchema.parse((await t.as("editor").post(`/v1/posts/${t.post.id}/video/use`)).json());
    expect(used.video!.mediaId).toBe(c.mediaId);
    expect((await t.as("viewer").get(a.src!)).statusCode).toBe(404);
    // nothing to keep on a post without a video
    const bare = await team();
    expect((await bare.as("editor").post(`/v1/posts/${bare.post.id}/video/keep`)).statusCode).toBe(422);
  });

  it("(A8 re-test 2) a re-render keeps the scenes, crops and track; only a new video rotates them; a track the person picks is theirs", async () => {
    const t = await team();
    await make(t.as("editor"), t.post.id);
    const info = async () => withWorkspace(h.db.db, t.ws.id, async (s) => (await automationRepo.video(s, t.post.id))!.info as { output: { sceneIds: string[]; trackId: string | null; look?: { id: string; family: string } | null }; musicBy?: string });
    const first = (await info()).output;
    expect((await info()).musicBy).toBe("auto");
    // subtitles on → a re-render: the same background(s) and track
    await t.as("editor").patch(`/v1/posts/${t.post.id}/video`, { subtitles: true });
    await t.as("editor").post(`/v1/posts/${t.post.id}/video/render`);
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const again = (await info()).output;
    expect(again.sceneIds).toEqual(first.sceneIds);
    expect(again.trackId).toBe(first.trackId);
    // (A8.5) the drawn look too
    expect(again.look?.id).toBe(first.look?.id);
    // a new video: another look (drawn looks have no library scenes; with photo scenes, other scenes)
    await t.as("editor").post(`/v1/posts/${t.post.id}/video/render`, { fresh: true });
    await runQueued(h.ai!, h.ai!.memQueue.drain());
    const fresh = (await info()).output;
    if (first.look?.family && first.look.family !== "photo_scene") expect(fresh.look?.family).not.toBe(first.look.family);
    else expect(fresh.sceneIds).not.toEqual(first.sceneIds);
    // a track picked in the studio is the person's choice
    const v = await project(t.as("editor"), t.post.id);
    const other = v.music.find((m) => !m.selected);
    if (other) {
      await t.as("editor").patch(`/v1/posts/${t.post.id}/video`, { music: other.title });
      expect((await info()).musicBy).toBe("owner");
    }
  });

  it("(A8 re-test 2) a blank new post (no product, no caption) is refused with a sentence", async () => {
    const t = await team();
    const blank = ContentItemSchema.parse((await t.as("editor").post("/v1/posts", { start: "blank" })).json());
    const r = await make(t.as("editor"), blank.id);
    expect(r).toMatchObject({ status: 422, body: { error: { message: expect.stringMatching(/Write the post's text first/) } } });
  });

  it("(A8 re-test 2) the engine off with a file made before: the file stays usable, a new render is refused", async () => {
    const t = await team(off, people.off);
    await make(t.as("editor"), t.post.id, off);
    // a file from when the engine was on
    const id = uuidv7(), cover = uuidv7();
    const key = storageKeys.media(t.ws.id, id, "mp4");
    await off.store.put(key, Buffer.from("x"), "video/mp4");
    const output = { mediaId: id, coverMediaId: cover, seconds: 15, width: 1080, height: 1920, bytes: 1, renderer: "remotion", fallback: null, check: { status: "pass", frames: 6, mean: 2, p99: 9, pixels: 100, note: "" }, checks: [], label: "Made earlier.", track: null, kind: "scene", renderMs: 1, at: new Date().toISOString(), vtt: "", sceneIds: [], trackId: null };
    await withWorkspace(off.db.db, t.ws.id, async (s) => {
      await mediaRepo.create(s, { id, kind: "video", source: "ai", purpose: "ai_video", storageKey: key, name: "v", mime: "video/mp4", bytes: 1, width: 1080, height: 1920, status: "ready" });
      const v = await automationRepo.video(s, t.post.id);
      await automationRepo.upsertVideo(s, t.post.id, { outputMediaId: id, renderState: "idle", info: { ...((v?.info ?? {}) as object), output } });
    });
    const v = await project(t.as("editor"), t.post.id);
    expect(v.engine).toBe("off");
    expect(v.render.output?.mediaId).toBe(id);
    const again = await t.as("editor").post(`/v1/posts/${t.post.id}/video/render`);
    expect(again.statusCode).toBe(422);
    expect(again.json().error.message).toMatch(/new render can't be made. The current video is fine/);
    const used = await t.as("editor").post(`/v1/posts/${t.post.id}/video/use`);
    expect(used.statusCode, used.body).toBe(200);
    expect(ContentItemSchema.parse(used.json()).video?.mediaId).toBe(id);
  });
});
