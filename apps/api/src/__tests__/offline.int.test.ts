/* (R0) Offline safety on the real API with a fake extension over a real WebSocket and the fake Telegram Bot API:
   the before-post reminder (once, in the app and on Telegram; never for the API route, a paused workspace or paused
   browser posting, or when a browser is online), and the three choices after a missed grace window (Post now with a
   fresh waiting time, Move to the next good time, Skip), audited, idempotent, refused for other posts, with the same
   three on Telegram. Never real Telegram, never Meta. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditRepo, schema, withSystem, withWorkspace } from "@contentbee/db";
import { makePost } from "@contentbee/db/testing";
import { BrowserStatusSchema, PairCodeOutSchema, PublishJobSchema, PublishNowOutSchema, TelegramLinkCodeSchema } from "@contentbee/shared/contract";
import { and, eq } from "drizzle-orm";
import { browserReminders } from "@contentbee/engine";
import type { InlineButton } from "@contentbee/telegram";
import { FakeExtension } from "../testing/fake-extension";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const PAGE = { platform: "facebook", id: "1029384756", name: "Test Bakery", handle: "testbakery", assetId: "1572860000000001", avatarUrl: null };

describe.skipIf(!run)("offline safety (R0)", () => {
  let h: Harness;
  let api: string;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 1;
  let tgUser = 9000;
  const exts: FakeExtension[] = [];
  beforeAll(async () => {
    h = await makeHarness({ telegram: true, browser: { graceMs: 60 * 60_000, minExtensionVersion: "1.0.0", pairLimitMax: 40 } });
    api = await h.app.listen({ port: 0, host: "127.0.0.1" });
    people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) };
  });
  afterAll(async () => {
    for (const x of exts) x.close();
    await h?.close();
  });

  const until = async <T,>(f: () => Promise<T | null | undefined | false>, ms = 8_000): Promise<T> => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v;
      if (Date.now() > end) throw new Error("until: timed out");
      await new Promise((r) => setTimeout(r, 200));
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
    const chat = (tgUser += 10) + 1;
    return { ...t, as, chat };
  };
  type Team = Awaited<ReturnType<typeof team>>;
  const webhook = (body: unknown) => h.app.inject({ method: "POST", url: "/v1/webhooks/telegram", headers: { "x-telegram-bot-api-secret-token": TG_SECRET }, payload: body as object });
  async function linkOwner(t: Team) {
    const c = TelegramLinkCodeSchema.parse((await t.as("owner").post("/v1/telegram/link-code")).json());
    await webhook({ update_id: updateId++, message: { message_id: updateId, chat: { id: t.chat, type: "private" }, from: { id: t.chat, first_name: "O" }, text: `/start ${c.code}` } });
  }
  async function tap(chatId: number, label: RegExp) {
    for (const m of [...h.tg.to(chatId)].reverse()) {
      const b = (m.buttons ?? []).flat().find((x): x is Extract<InlineButton, { callback_data: string }> => "callback_data" in x && label.test(x.text));
      if (!b) continue;
      const id = `cb${updateId}`;
      await webhook({ update_id: updateId++, callback_query: { id, from: { id: chatId }, message: { message_id: m.messageId, chat: { id: chatId, type: "private" } }, data: b.callback_data } });
      return h.tg.answers.find((x) => x.id === id)?.text ?? "";
    }
    throw new Error(`no button ${label}`);
  }
  const work = async (ws: string) => {
    const mine = h.engine.queue.published.filter((p) => p.ref.workspaceId === ws);
    h.engine.queue.published.length = 0;
    h.engine.queue.published.push(...mine);
    return h.engine.runAll(20, ws);
  };
  /** A workspace on the browser route with the Page linked through a browser that is now closed (offline). */
  const offline = async () => {
    const t = await team();
    const owner = t.as("owner");
    expect((await owner.post("/v1/browser/route", { route: "browser", understood: true })).statusCode).toBe(200);
    const code = PairCodeOutSchema.parse((await owner.post("/v1/browser/pair-code")).json()).code;
    const x = new FakeExtension({ api, heartbeatMs: 500 });
    x.handlers.listAccounts = () => ({ data: { accounts: [PAGE], loggedIn: { facebook: true } } });
    exts.push(x);
    expect((await x.pair(code)).status).toBe(200);
    expect(await x.connect()).toBeTruthy();
    await until(async () => BrowserStatusSchema.parse((await owner.get("/v1/browser")).json()).candidates.length > 0);
    expect((await owner.post("/v1/browser/accounts", { platform: "facebook", externalId: PAGE.id })).statusCode).toBe(200);
    x.close();
    await until(async () => !BrowserStatusSchema.parse((await owner.get("/v1/browser")).json()).devices[0].online || null);
    await linkOwner(t);
    return { t, x };
  };
  const notes = (ws: string) => withSystem(h.db.db, (s) => s.tx.select().from(schema.notifications).where(and(eq(schema.notifications.workspaceId, ws), eq(schema.notifications.kind, "browser_reminder"))));
  const soon = (min: number) => new Date(h.clock.now().getTime() + min * 60_000);

  describe("remind before, not after", () => {
    it("about 1 h before a browser post with no browser online: ONE notice in the app and on Telegram, naming the platform and the time", async () => {
      const { t } = await offline();
      const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: soon(50), platforms: ["facebook"], format: "text" });
      // a post later than the hour isn't reminded yet
      await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: soon(180), platforms: ["facebook"], format: "text" });
      expect(await browserReminders(h.engine.e)).toBeGreaterThanOrEqual(1);
      const n = await notes(t.ws.id);
      expect(n).toHaveLength(1);
      expect(n[0].text).toMatch(/^Open Chrome or Brave with the ContentBee extension on your computer so your .+ post on Facebook can go out\.$/);
      const tg = h.tg.to(t.chat).map((m) => m.text).filter((x) => x.startsWith("⏰"));
      expect(tg).toHaveLength(1);
      expect(tg[0]).toContain("Facebook");
      const audit = (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).filter((a) => a.action === "post.browser_reminder");
      expect(audit).toHaveLength(1);
      expect(audit[0].targetId).toBe(post.id);
      // never twice
      await browserReminders(h.engine.e);
      expect(await notes(t.ws.id)).toHaveLength(1);
      expect(h.tg.to(t.chat).filter((m) => m.text.startsWith("⏰"))).toHaveLength(1);
    }, 60_000);

    it("not when a browser is online, not on the API route, not when posting or browser posting is paused", async () => {
      const { t, x } = await offline();
      await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: soon(40), platforms: ["facebook"], format: "text" });
      // paused browser posting
      await h.db.db.update(schema.workspaces).set({ browserPaused: true }).where(eq(schema.workspaces.id, t.ws.id));
      await browserReminders(h.engine.e);
      expect(await notes(t.ws.id)).toHaveLength(0);
      // posting paused
      await h.db.db.update(schema.workspaces).set({ browserPaused: false, pausedUntil: soon(24 * 60) }).where(eq(schema.workspaces.id, t.ws.id));
      await browserReminders(h.engine.e);
      expect(await notes(t.ws.id)).toHaveLength(0);
      // the API route
      await h.db.db.update(schema.workspaces).set({ pausedUntil: null, publishRoute: "api" }).where(eq(schema.workspaces.id, t.ws.id));
      await browserReminders(h.engine.e);
      expect(await notes(t.ws.id)).toHaveLength(0);
      // the browser route with the browser online
      await h.db.db.update(schema.workspaces).set({ publishRoute: "browser" }).where(eq(schema.workspaces.id, t.ws.id));
      expect(await x.connect()).toBeTruthy();
      await until(async () => BrowserStatusSchema.parse((await t.as("owner").get("/v1/browser")).json()).devices[0].online || null);
      await browserReminders(h.engine.e);
      expect(await notes(t.ws.id)).toHaveLength(0);
      x.close();
    }, 60_000);
  });

  describe("one tap after a miss", () => {
    /** A browser post that waited its whole grace window with no browser: failed, nothing posted. */
    const missed = async (t: Team) => {
      const post = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: new Date(h.clock.now().getTime() - 60_000), platforms: ["facebook"], format: "text" });
      expect((await t.as("owner").post(`/v1/posts/${post.id}/publish-now`)).statusCode).toBe(200);
      expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
      h.clock.tick("2h");
      expect(await work(t.ws.id)).toContain("failed");
      const job = PublishJobSchema.parse((await t.as("viewer").get("/v1/publishing/jobs")).json().find((j: { postId: string }) => j.postId === post.id));
      expect(job).toMatchObject({ state: "failed", browserMissed: true });
      expect(job.needsCheck).toBeUndefined();
      return post;
    };

    it("the failed card's data and Telegram offer the three choices; Post now queues it again with a fresh waiting time", async () => {
      const { t } = await offline();
      const post = await missed(t);
      const msg = h.tg.to(t.chat).filter((m) => m.text.includes("didn't post")).at(-1)!;
      expect((msg.buttons ?? []).flat().map((b) => b.text)).toEqual(["▶️ Post now", "🕒 Move to the next good time", "⏭️ Skip"]);
      // only someone who may publish
      expect((await t.as("editor").post(`/v1/posts/${post.id}/missed`, { choice: "post_now" })).statusCode).toBe(403);
      const r = await t.as("owner").post(`/v1/posts/${post.id}/missed`, { choice: "post_now" });
      expect(r.statusCode, r.body).toBe(200);
      const out = PublishNowOutSchema.parse(r.json());
      expect(out.post.status).toBe("publishing");
      expect(out.jobs[0]).toMatchObject({ state: "queued" });
      expect(out.jobs[0].browserMissed).toBeUndefined();
      // a fresh waiting time: it waits again (no instant failure even though the old wait started 2 h ago)
      expect(new Set(await work(t.ws.id))).toEqual(new Set(["waiting"]));
      // idempotent: the same choice again answers with the post as it is; another choice is refused
      expect((await t.as("owner").post(`/v1/posts/${post.id}/missed`, { choice: "post_now" })).statusCode).toBe(200);
      expect((await t.as("owner").post(`/v1/posts/${post.id}/missed`, { choice: "skip" })).statusCode).toBe(409);
      const what = (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).map((a) => (a.detail as { what: string }).what);
      expect(what.some((w) => /^Chose “Post now” for .+ on Facebook after it missed its time/.test(w))).toBe(true);
    }, 90_000);

    it("Move to the next good time: back on the schedule, at least 1 h ahead, on the hour", async () => {
      const { t } = await offline();
      const post = await missed(t);
      const r = await t.as("owner").post(`/v1/posts/${post.id}/missed`, { choice: "next_time" });
      expect(r.statusCode, r.body).toBe(200);
      const out = PublishNowOutSchema.parse(r.json());
      expect(out.post.status).toBe("scheduled");
      expect(out.post.failReason).toBeUndefined();
      const at = new Date(`${out.post.scheduledAt}:00Z`).getTime();
      expect(at - h.clock.now().getTime()).toBeGreaterThanOrEqual(60 * 60_000);
      expect(out.post.scheduledAt).toMatch(/T\d\d:00$/);
      // (I1) an ask for the post's photo in between (a message, not a change) keeps the repeat answering
      await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.append(s, { actorMemberId: null, actorLabel: "ContentBee", via: "system", action: "post.media_asked", targetType: "post", targetId: post.id, detail: { what: "Asked for a photo", at: out.post.scheduledAt } }));
      expect((await t.as("owner").post(`/v1/posts/${post.id}/missed`, { choice: "next_time" })).statusCode).toBe(200);
    }, 90_000);

    it("Skip on Telegram: the post leaves the schedule as a draft, audited via Telegram; a post that isn't missed is refused", async () => {
      const { t } = await offline();
      const post = await missed(t);
      const said = await tap(t.chat, /Skip/);
      expect(said).toMatch(/Skipped/);
      const row = await withWorkspace(h.db.db, t.ws.id, (s) => s.tx.select().from(schema.posts).where(eq(schema.posts.id, post.id)));
      expect(row[0].status).toBe("draft");
      const audit = (await withWorkspace(h.db.db, t.ws.id, (s) => auditRepo.list(s))).find((a) => a.action === "post.missed_choice");
      expect(audit).toMatchObject({ via: "telegram" });
      const other = await makePost(h.db.db, t.ws.id, "scheduled", { scheduledAt: soon(300), platforms: ["facebook"], format: "text" });
      expect((await t.as("owner").post(`/v1/posts/${other.id}/missed`, { choice: "post_now" })).statusCode).toBe(409);
      expect((await t.as("owner").post(`/v1/posts/${other.id}/missed`, { choice: "nope" })).statusCode).toBe(422);
    }, 90_000);
  });
});
