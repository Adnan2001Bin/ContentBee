/* (R4) The comment helper on the real API with a fake extension over a real WebSocket, the fake AI and the fake
   Telegram Bot API: the Settings switch (manage only, audited); read-only `readComments` jobs only for extensions
   ≥ 1.0.23 and only for the workspace's own recent posts; new comments stored once with a suggested reply (spam and
   questions it can't answer flagged, never a suggestion) in the app and on Telegram; Approve (app), Edit (Telegram)
   and Skip (Telegram); only an approval makes a `postReply` job with exactly the approved text; a failure after the
   button is checked before any second try; Autopilot never replies by itself; an old extension gets no new jobs;
   every decision audited. Never real Telegram, never a platform page. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runQueued } from "@contentbee/ai";
import { uuidv7 } from "@contentbee/config";
import { auditRepo, commentsRepo, postsRepo, schema, systemRepo, trendsRepo, withSystem, withWorkspace } from "@contentbee/db";
import { workspacePlatformModes } from "@contentbee/db/schema";
import { BrowserStatusSchema, CommentDecisionSchema, CommentListSchema, ContentItemSchema, PairCodeOutSchema, TelegramLinkCodeSchema, TrendStatusSchema } from "@contentbee/shared/contract";
import type { InlineButton } from "@contentbee/telegram";
import type { Job } from "@contentbee/shared/rules/browser-protocol";
import { and, eq } from "drizzle-orm";
import { commentsHousekeeping, rhythmFor, trendTick } from "@contentbee/engine";
import { FakeExtension } from "../testing/fake-extension";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const PAGE = { platform: "facebook", id: "1029384756", name: "Test Bakery", handle: "testbakery", assetId: "1572860000000001", avatarUrl: null };
const IG = { platform: "instagram", id: "17841400000000001", name: "testbakery", handle: "testbakery", avatarUrl: null };
const POST_URL = `https://www.facebook.com/${PAGE.id}/posts/pfbid0OWN1`;
const COMMENTS = [
  { id: "c-praise", author: "Jane Doe", text: "Love this cake, it looks amazing!", replied: false },
  { id: "c-spam", author: "Promo Bot", text: "Earn money fast from home, click my profile www.example.com", replied: false },
  { id: "c-question", author: "Sam Lee", text: "Do you deliver to the old town on Sundays?", replied: false },
  // the Page's own words and a comment it already answered: never suggested
  { id: "c-own", author: "Test Bakery", text: "Thanks for all the love!", replied: false },
  { id: "c-done", author: "Ann Old", text: "So pretty!", replied: true },
];

describe.skipIf(!run)("the comment helper (R4)", () => {
  let h: Harness;
  let api: string;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 1;
  let tgUser = 7000;
  const exts: FakeExtension[] = [];
  beforeAll(async () => {
    h = await makeHarness({ ai: true, telegram: true, browser: { minExtensionVersion: "1.0.0", pairLimitMax: 40, trends: { dailyPages: 10, fast: true } } });
    api = await h.app.listen({ port: 0, host: "127.0.0.1" });
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => {
    for (const x of exts) x.close();
    await h?.close();
  });

  const until = async <T,>(f: () => Promise<T | null | undefined | false>, ms = 10_000): Promise<T> => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v;
      if (Date.now() > end) throw new Error("until: timed out");
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const team = async () => {
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", timezone: "UTC" });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as, chat: (tgUser += 10) + 1 };
  };
  type Team = Awaited<ReturnType<typeof team>>;
  const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
  async function linkOwner(t: Team) {
    const c = TelegramLinkCodeSchema.parse((await t.as("owner").post("/v1/telegram/link-code")).json());
    await webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: t.chat, type: "private" }, from: { id: t.chat, first_name: "O" }, text: `/start ${c.code}` } });
  }
  async function tap(chatId: number, label: string, messageText: RegExp) {
    const m = [...h.tg.to(chatId)].reverse().find((x) => messageText.test(x.text));
    const b = (m?.buttons ?? []).flat().find((x): x is Extract<InlineButton, { callback_data: string }> => "callback_data" in x && x.text === label);
    if (!m || !b) throw new Error(`no button ${label}`);
    const res = await webhook({ update_id: updateId++, callback_query: { id: `cb${updateId}`, from: { id: chatId }, message: { message_id: m.messageId, chat: { id: chatId, type: "private" } }, data: b.callback_data } });
    expect(res.statusCode).toBe(200);
    return m;
  }
  /** A paired, online browser at `version` showing the Page (linked through the browser). */
  async function browser(t: Team, version = "1.0.24") {
    const owner = t.as("owner");
    expect((await owner.post("/v1/browser/route", { route: "browser", understood: true })).statusCode).toBe(200);
    const code = PairCodeOutSchema.parse((await owner.post("/v1/browser/pair-code")).json()).code;
    const x = new FakeExtension({ api, version, heartbeatMs: 500 });
    x.handlers.listAccounts = () => ({ data: { accounts: [PAGE, IG], loggedIn: { facebook: true, instagram: true } } });
    x.handlers.readComments = (j) => ({ data: { pages: 1, posts: [{ url: (j.body as { posts: { url: string }[] }).posts[0].url, comments: COMMENTS }] } });
    x.handlers.postReply = () => ({ data: { found: true } });
    exts.push(x);
    expect((await x.pair(code)).status).toBe(200);
    expect(await x.connect()).toBeTruthy();
    await until(async () => BrowserStatusSchema.parse((await owner.get("/v1/browser")).json()).candidates.length >= 2 || null);
    const r = await owner.post("/v1/browser/accounts", { platform: "facebook", externalId: PAGE.id });
    expect(r.statusCode, r.body).toBe(200);
    return x;
  }
  /** A post the workspace published on its Facebook Page (through the browser) a little while ago. */
  async function publishedPost(t: Team, url = POST_URL) {
    const made = ContentItemSchema.parse((await t.as("owner").post("/v1/posts", { start: "blank" })).json());
    const at = new Date(h.clock.now().getTime() - 3600_000);
    await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.insert(schema.publishJobs).values({ id: uuidv7(), workspaceId: t.ws.id, postId: made.id, platform: "facebook", idempotencyKey: `pub-${made.id}-facebook`, state: "published", step: 4, externalId: "pfbid0OWN1", externalUrl: url, startedAt: at, finishedAt: at }));
    return made.id;
  }
  type CJob = Job & { body: Extract<Job["body"], { kind: "readComments" }> };
  type RJob = Job & { body: Extract<Job["body"], { kind: "postReply" }> };
  const readJobs = (x: FakeExtension) => x.jobs.filter((j): j is CJob => j.body.kind === "readComments");
  const replyJobs = (x: FakeExtension) => x.jobs.filter((j): j is RJob => j.body.kind === "postReply");
  const list = async (t: Team, role: Role = "viewer") => CommentListSchema.parse((await t.as(role).get("/v1/comments")).json());
  const audits = async (ws: string) => await withWorkspace(h.db.db, ws, (a) => auditRepo.list(a));
  const tick = (ws: string) => until(async () => (await trendTick(h.engine.e, [ws]))[0], 10_000);
  /** Turns the helper on, reads once and waits for the suggestions (the AI job drained). */
  async function readOnce(t: Team, x: FakeExtension) {
    await tick(t.ws.id);
    await until(async () => readJobs(x).length >= 1 || null);
    return await until(async () => {
      await runQueued(h.ai!, h.ai!.memQueue.drain());
      const l = await list(t);
      return l.comments.length >= 3 && l.comments.every((c) => c.status !== "new") ? l : null;
    });
  }

  it("Settings: the comment helper's switch is manage only and audited; with nothing published there is nothing to read", async () => {
    const t = await team();
    expect((await t.as("editor").put("/v1/trends", { commentsOn: true })).statusCode).toBe(403);
    const s = TrendStatusSchema.parse((await t.as("owner").put("/v1/trends", { commentsOn: true })).json());
    expect(s.comments).toMatchObject({ on: true, open: 0 });
    expect(["no_account", "no_posts"]).toContain(s.comments.wait);
    expect((await audits(t.ws.id)).map((a) => a.action)).toContain("comments.on");
    expect((await list(t)).on).toBe(true);
    expect(TrendStatusSchema.parse((await t.as("owner").put("/v1/trends", { commentsOn: false })).json()).comments).toMatchObject({ on: false, wait: "off" });
    expect((await audits(t.ws.id)).map((a) => a.action)).toContain("comments.off");
  });

  it("an extension older than 1.0.23 gets no comment read and no reply job", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { commentsOn: true });
    await publishedPost(t);
    const x = await browser(t, "1.0.22");
    expect((await trendTick(h.engine.e, [t.ws.id]))[0].commentsWait).toBe("offline");
    // an approved reply waits for a browser that can post it
    const [row] = await withWorkspace(h.db.db, t.ws.id, (s) => commentsRepo.addNew(s, [{ postId: null, platform: "facebook", postUrl: POST_URL, key: `facebook:${POST_URL}:old1`, externalId: "old1", author: "Kim", text: "Nice!", commentedAt: null, readAt: h.clock.now(), status: "suggested", suggestion: "Thank you, Kim!" }]));
    const ok = await t.as("approver").post(`/v1/comments/${row.id}/approve`, {});
    expect(ok.statusCode, ok.body).toBe(200);
    expect(CommentDecisionSchema.parse(ok.json()).comment.status).toBe("posting");
    await new Promise((r) => setTimeout(r, 600));
    expect(readJobs(x)).toHaveLength(0);
    expect(replyJobs(x)).toHaveLength(0);
    const pending = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.browserJobs).where(eq(schema.browserJobs.kind, "postReply")));
    expect(pending.map((j) => [j.state, j.deviceId])).toEqual([["pending", null]]);
    x.close();
  });

  it("reads the own post's comments → suggestions in the app and on Telegram (spam and an unanswerable question flagged); Approve → postReply → replied, audited", async () => {
    const t = await team();
    await linkOwner(t);
    await t.as("owner").put("/v1/trends", { commentsOn: true });
    const postId = await publishedPost(t);
    const x = await browser(t);
    const l = await readOnce(t, x);
    // the job: read only, our own post, the shared pace and budget
    const job = readJobs(x)[0];
    expect(job.body).toMatchObject({ kind: "readComments", platform: "facebook", account: { id: PAGE.id, name: PAGE.name }, posts: [{ postId, url: POST_URL }], maxPages: 1, dailyPages: 10 });
    // stored once, the Page's own and the answered one left out
    const by = Object.fromEntries(l.comments.map((c) => [c.author, c]));
    expect(Object.keys(by).sort()).toEqual(["Jane Doe", "Promo Bot", "Sam Lee"]);
    expect(by["Jane Doe"]).toMatchObject({ status: "suggested", flag: null, by: "ai", postUrl: POST_URL, suggestion: expect.stringContaining("Thank you so much") });
    expect(by["Promo Bot"]).toMatchObject({ status: "flagged", flag: "spam", suggestion: null });
    expect(by["Sam Lee"]).toMatchObject({ status: "flagged", flag: "cant_answer", suggestion: null });
    // a second read of the same page adds nothing
    expect(await withWorkspace(h.db.db, t.ws.id, (s) => commentsRepo.countOpen(s))).toBe(3);
    // the app's notice and the Telegram cards: Approve/Edit/Skip for a suggestion, Edit/Skip for a flagged one
    const notes = await withSystem(h.db.db, (q) => q.tx.select().from(schema.notifications).where(and(eq(schema.notifications.workspaceId, t.ws.id), eq(schema.notifications.kind, "comment_new"))));
    expect(notes.length).toBeGreaterThanOrEqual(1);
    expect(notes[0].link).toBe("/app/approvals?tab=comments");
    const cards = await until(async () => {
      const v = h.tg.to(t.chat).filter((m) => m.text.startsWith("💬"));
      return v.length >= 3 ? v : null;
    });
    const jane = cards.find((m) => m.text.includes("Jane Doe"))!;
    expect(jane.text).toContain("Suggested reply:");
    expect(jane.text).toContain("never by themselves");
    expect((jane.buttons ?? []).flat().map((b) => b.text)).toEqual(expect.arrayContaining(["✅ Approve", expect.stringMatching(/Edit/), expect.stringMatching(/Skip/)]));
    const spam = cards.find((m) => m.text.includes("Promo Bot"))!;
    expect((spam.buttons ?? []).flat().map((b) => b.text)).not.toContain("✅ Approve");
    // nothing goes out by itself
    await new Promise((r) => setTimeout(r, 500));
    expect(replyJobs(x)).toHaveLength(0);
    // a viewer can't approve; the approver can
    expect((await t.as("viewer").post(`/v1/comments/${by["Jane Doe"].id}/approve`, {})).statusCode).toBe(403);
    const ok = await t.as("approver").post(`/v1/comments/${by["Jane Doe"].id}/approve`, {});
    expect(ok.statusCode, ok.body).toBe(200);
    await until(async () => replyJobs(x).length === 1 || null);
    const rj = replyJobs(x)[0];
    // (R4 fix 1) with the Page's Business Suite asset id from the scan: the extension replies there, as the Page
    expect(rj.body.account).toMatchObject({ id: PAGE.id, name: PAGE.name, assetId: PAGE.assetId });
    expect(rj.body).toMatchObject({ kind: "postReply", platform: "facebook", url: POST_URL, comment: { id: "c-praise", author: "Jane Doe", start: "Love this cake, it looks amazing!" }, reply: by["Jane Doe"].suggestion, mode: "post" });
    expect(rj.key).toBe(`reply:${by["Jane Doe"].id}:p1`);
    const done = await until(async () => (await list(t)).comments.find((c) => c.id === by["Jane Doe"].id && c.status === "replied") ?? null);
    expect(done.reply).toBe(by["Jane Doe"].suggestion);
    const acts = (await audits(t.ws.id)).map((a) => a.action);
    expect(acts).toEqual(expect.arrayContaining(["comment.read", "comment.approve", "comment.replied"]));
    await until(async () => h.tg.to(t.chat).some((m) => m.text.startsWith("✅ Replied to Jane Doe")) || null);
    // approving again: already answered
    expect((await t.as("approver").post(`/v1/comments/${by["Jane Doe"].id}/approve`, {})).statusCode).toBe(409);
    x.close();
  }, 60_000);

  it("Telegram: Skip, and Edit (the typed text is the reply) on a flagged comment", async () => {
    const t = await team();
    await linkOwner(t);
    await t.as("owner").put("/v1/trends", { commentsOn: true });
    await publishedPost(t, `https://www.facebook.com/${PAGE.id}/posts/pfbid0OWN2`);
    const x = await browser(t);
    const l = await readOnce(t, x);
    await until(async () => h.tg.to(t.chat).filter((m) => m.text.startsWith("💬")).length >= 3 || null);
    // Skip the spam
    await tap(t.chat, (h.tg.to(t.chat).find((m) => m.text.includes("Promo Bot"))!.buttons ?? []).flat().find((b) => /Skip/.test(b.text))!.text, /Promo Bot/);
    const spam = l.comments.find((c) => c.author === "Promo Bot")!;
    await until(async () => (await list(t)).comments.find((c) => c.id === spam.id && c.status === "skipped") ?? null);
    expect((await audits(t.ws.id)).map((a) => a.action)).toContain("comment.skip");
    // Edit the question: the bot asks, the typed answer is approved as the reply
    const q = l.comments.find((c) => c.author === "Sam Lee")!;
    const card = await tap(t.chat, (h.tg.to(t.chat).find((m) => m.text.includes("Sam Lee"))!.buttons ?? []).flat().find((b) => /Edit/.test(b.text))!.text, /Sam Lee/);
    const ask = await until(async () => [...h.tg.to(t.chat)].reverse().find((m) => m.messageId !== card.messageId && /reply/i.test(m.text) && !m.text.startsWith("💬")) ?? null);
    await webhook({ update_id: updateId++, message: { message_id: updateId + 500, chat: { id: t.chat, type: "private" }, from: { id: t.chat, first_name: "O" }, text: "Yes, we deliver to the old town every Sunday morning.", reply_to_message: { message_id: ask.messageId, chat: { id: t.chat, type: "private" }, text: ask.text } } });
    await until(async () => replyJobs(x).length === 1 || null);
    expect(replyJobs(x)[0].body).toMatchObject({ comment: { id: "c-question" }, reply: "Yes, we deliver to the old town every Sunday morning.", mode: "post" });
    await until(async () => (await list(t)).comments.find((c) => c.id === q.id && c.status === "replied") ?? null);
    expect((await audits(t.ws.id)).map((a) => a.action)).toContain("comment.edit");
    x.close();
  }, 60_000);

  it("a failure after the button is checked before any second try; a check that finds nothing allows one more; never more than two", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { commentsOn: true });
    await publishedPost(t, `https://www.facebook.com/${PAGE.id}/posts/pfbid0OWN3`);
    const x = await browser(t);
    const l = await readOnce(t, x);
    const jane = l.comments.find((c) => c.author === "Jane Doe")!;
    const seen: string[] = [];
    x.handlers.postReply = (j) => {
      const mode = (j.body as { mode: string }).mode;
      seen.push(`${j.key}:${mode}`);
      if (seen.length === 1) return { error: { code: "ui_changed", message: "The page didn't show the reply after sending it as expected.", stage: "after_submit" } };
      if (mode === "check") return { data: { found: false } };
      return { data: { found: true } };
    };
    expect((await t.as("owner").post(`/v1/comments/${jane.id}/approve`, {})).statusCode).toBe(200);
    await until(async () => (await list(t)).comments.find((c) => c.id === jane.id && c.status === "replied") ?? null);
    expect(seen).toEqual([`reply:${jane.id}:p1:post`, `reply:${jane.id}:c1:check`, `reply:${jane.id}:p2:post`]);
    // ui_changed before the button: failed with the reason, no check, approve again to retry
    const sam = l.comments.find((c) => c.author === "Sam Lee")!;
    x.handlers.postReply = () => ({ error: { code: "ui_changed", message: "The comment has no Reply button, so nothing was typed.", stage: "before_submit" } });
    expect((await t.as("owner").post(`/v1/comments/${sam.id}/approve`, { text: "We deliver on Sundays, yes!" })).statusCode).toBe(200);
    const failed = await until(async () => (await list(t)).comments.find((c) => c.id === sam.id && c.status === "failed") ?? null);
    expect(failed.error).toContain("no Reply button");
    expect((await audits(t.ws.id)).map((a) => a.action)).toContain("comment.failed");
    // a reply with a link or on several lines is refused before any job
    const bad = await t.as("owner").post(`/v1/comments/${sam.id}/approve`, { text: "See www.example.com for more" });
    expect(bad.statusCode).toBe(422);
    x.close();
  }, 60_000);

  it("(R4 fix 1) a 1.0.23 extension reads comments but is never sent a reply (it would type on the post page as the person)", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { commentsOn: true });
    await publishedPost(t, `https://www.facebook.com/${PAGE.id}/posts/pfbid0OWN5`);
    const x = await browser(t, "1.0.23");
    const l = await readOnce(t, x);
    const jane = l.comments.find((c) => c.author === "Jane Doe")!;
    expect((await t.as("owner").post(`/v1/comments/${jane.id}/approve`, {})).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 800));
    expect(replyJobs(x)).toHaveLength(0);
    const pending = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.browserJobs).where(eq(schema.browserJobs.kind, "postReply")));
    expect(pending.map((j) => j.state)).toEqual(["pending"]);
    x.close();
  }, 60_000);

  it("(R4 fix 1) an approved reply with no live job (set back to approved by hand) gets one from the housekeeping, under a fresh key when its key's job already ended", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { commentsOn: true });
    const url = `https://www.facebook.com/photo/?fbid=122114530269573362&set=a.1`;
    await publishedPost(t, url);
    const x = await browser(t);
    x.handlers.postReply = () => ({ error: { code: "ui_changed", message: "The comment has no Reply button, so nothing was typed.", stage: "before_submit" } });
    const l = await readOnce(t, x);
    const jane = l.comments.find((c) => c.author === "Jane Doe")!;
    // the photo post's own link is kept (never cut to /photo)
    expect(jane.postUrl).toBe(url);
    expect((await t.as("owner").post(`/v1/comments/${jane.id}/approve`, {})).statusCode).toBe(200);
    await until(async () => (await list(t)).comments.find((c) => c.id === jane.id && c.status === "failed") ?? null);
    // by hand: approved again with attempts 0, so the next key (p1) is the one whose job already failed
    await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.update(schema.postComments).set({ status: "approved", attempts: 0, error: null }).where(eq(schema.postComments.id, jane.id)));
    const seen: string[] = [];
    x.handlers.postReply = (j) => {
      seen.push(j.key);
      return { data: { found: true } };
    };
    await commentsHousekeeping(h.engine.e);
    await until(async () => (await list(t)).comments.find((c) => c.id === jane.id && c.status === "replied") ?? null);
    expect(seen).toEqual([`reply:${jane.id}:p1:r1`]);
    x.close();
  }, 60_000);

  it("Autopilot never replies by itself: suggestions wait for a person", async () => {
    const t = await team();
    await withSystem(h.db.db, (s) => s.tx.insert(workspacePlatformModes).values({ workspaceId: t.ws.id, platform: "facebook", mode: "autopilot" }));
    await t.as("owner").put("/v1/trends", { commentsOn: true });
    await publishedPost(t, `https://www.facebook.com/${PAGE.id}/posts/pfbid0OWN4`);
    const x = await browser(t);
    const l = await readOnce(t, x);
    expect(l.comments.find((c) => c.author === "Jane Doe")).toMatchObject({ status: "suggested" });
    for (let i = 0; i < 3; i++) {
      await trendTick(h.engine.e, [t.ws.id]);
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(replyJobs(x)).toHaveLength(0);
    const jobs = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.browserJobs).where(and(eq(schema.browserJobs.workspaceId, t.ws.id), eq(schema.browserJobs.kind, "postReply"))));
    expect(jobs).toHaveLength(0);
    expect((await list(t)).comments.every((c) => c.status === "suggested" || c.status === "flagged")).toBe(true);
    // the open count shows in Settings
    expect(TrendStatusSchema.parse((await t.as("viewer").get("/v1/trends")).json()).comments.open).toBe(3);
    expect(await withWorkspace(h.db.db, t.ws.id, (s) => trendsRepo.settings(s).then((v) => v.commentsOn))).toBe(true);
    x.close();
  }, 60_000);

  it("(reach playbook) the posting rhythm dropped: ONE warning in the app and on Telegram, not again within a week", async () => {
    const t = await team();
    await linkOwner(t);
    const now = h.clock.now().getTime();
    const day = 864e5;
    // about 4 posts a week for the four weeks before the last one, then only 1 last week and nothing lined up
    const times = [...Array.from({ length: 16 }, (_, i) => now - (8 + Math.floor(i / 4) * 7 + (i % 4)) * day), now - 3 * day];
    for (const at of times) {
      const made = ContentItemSchema.parse((await t.as("owner").post("/v1/posts", { start: "blank" })).json());
      await withWorkspace(h.db.db, t.ws.id, (s) => postsRepo.update(s, made.id, { status: "published", scheduledAt: new Date(at) }));
    }
    const first = await rhythmFor(h.engine.e, t.ws.id);
    expect(first).toMatchObject({ drop: true, warned: true, last7: 1, usual: 4, upcoming: 0 });
    const again = await rhythmFor(h.engine.e, t.ws.id);
    expect(again).toMatchObject({ drop: true, warned: false });
    const notes = await withSystem(h.db.db, (q) => q.tx.select().from(schema.notifications).where(and(eq(schema.notifications.workspaceId, t.ws.id), eq(schema.notifications.kind, "rhythm_drop"))));
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toMatch(/^Your posting slowed down: 1 post went out in the last 7 days, and you usually post about 4 a week\. Nothing is lined up/);
    expect(notes[0].text).toContain("never a promise");
    await until(async () => h.tg.to(t.chat).some((m) => m.text.startsWith("📉")) || null);
    expect(h.tg.to(t.chat).filter((m) => m.text.startsWith("📉"))).toHaveLength(1);
    expect((await audits(t.ws.id)).filter((a) => a.action === "playbook.rhythm")).toHaveLength(1);
  });

  it("comments are kept 30 days at most (the worker's hourly prune, every workspace)", async () => {
    const t = await team();
    const made = ContentItemSchema.parse((await t.as("owner").post("/v1/posts", { start: "blank" })).json());
    const now = h.clock.now().getTime();
    const row = (id: string, daysAgo: number) => ({ postId: made.id, platform: "facebook", postUrl: POST_URL, key: `facebook:${POST_URL}:${id}`, externalId: id, author: "Old Friend", text: "Nice!", commentedAt: new Date(now - daysAgo * 864e5), readAt: new Date(now - daysAgo * 864e5) });
    await withWorkspace(h.db.db, t.ws.id, (s) => commentsRepo.addNew(s, [row("old", 31), row("fresh", 29)]));
    expect(await withSystem(h.db.db, (s) => systemRepo.pruneComments(s, h.clock.now()))).toBeGreaterThanOrEqual(1);
    const left = await withSystem(h.db.db, (s) => s.tx.select({ id: schema.postComments.externalId }).from(schema.postComments).where(eq(schema.postComments.workspaceId, t.ws.id)));
    expect(left.map((r) => r.id)).toEqual(["fresh"]);
  });
});
