/* (R1) Platform trend signals on the real API with a fake extension over a real WebSocket and the fake Telegram Bot
   API: picks and their limits (Settings), suggestions without AI, read-only trend jobs only for extensions that know
   them, the human pace on the server (one job at a time, a gap between jobs, no read close to a post, the daily page
   limit), signals stored cleaned (no mentions, nothing about other people), shown on the Research page and fed to
   research; a checkpoint stops that platform with ONE notice in the app and on Telegram until Resume; catch-up when a
   browser comes back; the weekly research waits a capped time for this week's signals. Never real Telegram, never
   Meta, never a real platform page. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditRepo, schema, trendsRepo, withSystem, withWorkspace } from "@contentbee/db";
import { makePost } from "@contentbee/db/testing";
import { waitsForSignals } from "@contentbee/ai";
import { PairCodeOutSchema, ResearchReportSchema, TelegramLinkCodeSchema, TrendStatusSchema, TrendSuggestionSchema } from "@contentbee/shared/contract";
import { TREND_DEFAULTS } from "@contentbee/shared/rules/trends";
import type { Job } from "@contentbee/shared/rules/browser-protocol";
import { and, eq } from "drizzle-orm";
import { trendTick } from "@contentbee/engine";
import { FakeExtension } from "../testing/fake-extension";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const PICKS = {
  hashtags: ["bread", "sourdough", "bakery", "pastry", "croissant"],
  competitors: [
    { platform: "instagram", handle: "rival_bakery" },
    { platform: "facebook", handle: "rivalpage" },
  ],
};

describe.skipIf(!run)("platform trend signals (R1)", () => {
  let h: Harness;
  let api: string;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 1;
  let tgUser = 7000;
  const exts: FakeExtension[] = [];
  beforeAll(async () => {
    h = await makeHarness({ telegram: true, browser: { minExtensionVersion: "1.0.0", pairLimitMax: 40, trends: { dailyPages: 10, fast: true } } });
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
  /** A browser with the extension at `version`, paired to the workspace and online. */
  async function browser(t: Team, version = "1.0.20") {
    const owner = t.as("owner");
    expect((await owner.post("/v1/browser/route", { route: "browser", understood: true })).statusCode).toBe(200);
    const code = PairCodeOutSchema.parse((await owner.post("/v1/browser/pair-code")).json()).code;
    const x = new FakeExtension({ api, version, heartbeatMs: 500 });
    exts.push(x);
    expect((await x.pair(code)).status).toBe(200);
    return x;
  }
  const status = async (t: Team) => TrendStatusSchema.parse((await t.as("viewer").get("/v1/trends")).json());
  type TrendJob = Job & { body: Extract<Job["body"], { kind: "readTrends" }> };
  const trendJobs = (x: FakeExtension) => x.jobs.filter((j): j is TrendJob => j.body.kind === "readTrends");
  const signals = (ws: string) => withWorkspace(h.db.db, ws, (s) => trendsRepo.signalsSince(s, new Date(0), 500));
  const settle = (ws = main.ws.id) => until(async () => !(await withWorkspace(h.db.db, ws, (s) => trendsRepo.openJob(s))) || null);
  /** Moves both clocks on (the planner's gap, the pickup times). */
  const later = async (d = "3m") => {
    h.clock.tick(d);
    h.engine.leaseClock.tick(d);
    // the browser's next heartbeat (every 500 ms) marks it seen at the new time
    await new Promise((r) => setTimeout(r, 700));
  };
  /** The planner once the browser counts as online again at the new time (a heartbeat may come late under load). */
  const tick = async (ws: string) => (await until(async () => {
    const out = (await trendTick(h.engine.e, [ws]))[0];
    return out.wait === "offline" ? null : out;
  }, 10_000));
  let main: Team;

  it("Settings: picks within their limits (manage only), rule-based suggestions with AI off, on/off audited", async () => {
    const t = await team();
    const owner = t.as("owner");
    expect((await t.as("editor").put("/v1/trends", { on: true, picks: PICKS })).statusCode).toBe(403);
    const few = await owner.put("/v1/trends", { on: true, picks: { hashtags: ["bread"], competitors: [] } });
    expect(few.statusCode).toBe(422);
    expect(few.json().error.message).toMatch(/at least 5 hashtags.*at least 2 competitors/);
    const sug = TrendSuggestionSchema.parse((await owner.post("/v1/trends/suggest")).json());
    expect(sug.by).toBe("rules");
    const s = TrendStatusSchema.parse((await owner.put("/v1/trends", { on: true, picks: { ...PICKS, hashtags: [...PICKS.hashtags, "#Bread"] } })).json());
    expect(s).toMatchObject({ on: true, dailyLimit: 10, browser: false, wait: "offline", progress: { read: 0, total: 8 } });
    expect(s.picks.hashtags).toEqual(PICKS.hashtags);
    const audit = (await withWorkspace(h.db.db, t.ws.id, (x) => auditRepo.list(x))).map((a) => a.action);
    expect(audit).toEqual(expect.arrayContaining(["trends.picks", "trends.on"]));
    expect(TrendStatusSchema.parse((await owner.put("/v1/trends", { on: false })).json()).wait).toBe("off");
  });

  it("an extension older than 1.0.20 never gets a trend job", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { on: true, picks: PICKS });
    const x = await browser(t, "1.0.17");
    expect(await x.connect()).toBeTruthy();
    const out = await trendTick(h.engine.e, [t.ws.id]);
    expect(out[0].wait).toBe("offline");
    await new Promise((r) => setTimeout(r, 400));
    expect(trendJobs(x)).toHaveLength(0);
    x.close();
  });

  it("a browser coming online reads the stalest page at once (catch-up), one job at a time, cleaned, then waits a gap; signals show on Research", async () => {
    const t = await team();
    main = t;
    await t.as("owner").put("/v1/trends", { on: true, picks: PICKS });
    const x = await browser(t);
    expect(await x.connect()).toBeTruthy();
    // hello → the planner starts the first read right away (no waiting for the next tick)
    await until(async () => trendJobs(x).length === 1 || null);
    const job = trendJobs(x)[0];
    expect(job.body).toMatchObject({ kind: "readTrends", maxPages: 4, pauseMs: { min: 2_000, max: 6_000 }, dailyPages: 10 });
    await settle();
    // one at a time and a gap: the planner says so, no second job yet
    expect((await trendTick(h.engine.e, [t.ws.id]))[0].wait).toBe("gap");
    expect(trendJobs(x)).toHaveLength(1);
    const rows = await signals(t.ws.id);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.snippet).not.toMatch(/@friend/);
      expect(r.snippet).toContain("@…");
      expect(r.hook).toBe("Fresh bread daily!");
    }
    // the Research page: from your browser, with the date of the read
    const report = ResearchReportSchema.parse((await t.as("viewer").get("/v1/research")).json());
    expect(report.signals?.[0]).toMatchObject({ posts: rows.length, readAt: expect.stringMatching(/^2026-/) });
    const s = await status(t);
    expect(s.lastReadAt).not.toBeNull();
    expect(s.progress.read).toBe(1);
    expect(s.recent[0]).toMatchObject({ state: "done", items: rows.length });
    expect(s.today.find((d) => d.platform === job.body.platform)?.pages).toBeGreaterThan(0);
    // the audit says where and how much, never what was read
    const line = (await withWorkspace(h.db.db, t.ws.id, (a) => auditRepo.list(a))).find((a) => (a.detail as { what?: string }).what?.includes("public post"));
    expect((line?.detail as { what: string }).what).not.toMatch(/bread daily/);
    // after the gap the next page is read
    await later();
    await tick(t.ws.id);
    await until(async () => trendJobs(x).length === 2 || null);
    await settle();
    x.close();
  });

  it("publishing first: no trend read close to a post's time; the daily page limit stops reading until tomorrow", async () => {
    const x = exts.at(-1)!;
    expect(await x.connect()).toBeTruthy();
    await settle();
    await later();
    const ws0 = main.ws.id;
    const post = await makePost(h.db.db, ws0, "scheduled", { scheduledAt: new Date(h.clock.now().getTime() + 10 * 60_000), platforms: ["facebook"], format: "text" });
    expect((await tick(ws0)).wait).toBe("publish_soon");
    await withSystem(h.db.db, (s) => s.tx.update(schema.posts).set({ deletedAt: h.clock.now() }).where(eq(schema.posts.id, post.id)));
    // read until today's 10 pages are used
    for (let i = 0; i < 6; i++) {
      const out = await tick(ws0);
      if (out.wait === "limit") break;
      if (out.jobId) await settle();
      await later();
    }
    const s = await until(async () => {
      const v = await status(main);
      return v.wait === "offline" ? null : v;
    });
    expect(s.wait).toBe("limit");
    expect(s.today.reduce((n, d) => n + d.pages, 0)).toBeLessThanOrEqual(10 * s.today.length);
    expect(s.today.some((d) => d.pages >= 10)).toBe(true);
    x.close();
  });

  it("a checkpoint stops that platform at once: ONE notice in the app and on Telegram, pending reads withdrawn, the other platform still reads; Resume lifts it", async () => {
    const t = await team();
    await linkOwner(t);
    await t.as("owner").put("/v1/trends", { on: true, picks: PICKS });
    const x = await browser(t);
    x.handlers.readTrends = (job) =>
      job.body.kind === "readTrends" && job.body.platform === "instagram" ? { error: { code: "checkpoint", message: "Instagram showed a check, a warning or a login page, so TrendBerry stopped reading trends there." } } : { data: { items: [], pages: 1 } };
    expect(await x.connect()).toBeTruthy();
    // the first read is Facebook's competitor (never read, first by key); after the gap Instagram's turn comes
    await until(async () => trendJobs(x).length >= 1 || null);
    for (let i = 0; i < 4 && !trendJobs(x).some((j) => j.body.platform === "instagram"); i++) {
      await settle(t.ws.id);
      await later();
      await tick(t.ws.id);
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(trendJobs(x).some((j) => j.body.platform === "instagram")).toBe(true);
    const s = await until(async () => {
      const v = await status(t);
      return v.stops.length ? v : null;
    });
    expect(s.stops).toEqual([{ platform: "instagram", code: "checkpoint", at: expect.any(String), message: expect.stringContaining("Instagram") }]);
    const notes = await withSystem(h.db.db, (q) => q.tx.select().from(schema.notifications).where(and(eq(schema.notifications.workspaceId, t.ws.id), eq(schema.notifications.kind, "trends_stopped"))));
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe("Trend reading stopped on Instagram: the page showed a checkpoint, a warning or a login page. Check Instagram in your browser, then resume it in Settings → Trend reading.");
    const n = (await t.as("owner").get("/v1/notifications")).json() as { kind: string }[];
    expect(n.some((x) => x.kind === "trends_stopped")).toBe(true);
    await until(async () => h.tg.to(t.chat).some((m) => m.text.startsWith("🛑")) || null);
    expect(h.tg.to(t.chat).filter((m) => m.text.startsWith("🛑"))).toHaveLength(1);
    // no more Instagram reads; Facebook's competitor still reads
    const before = trendJobs(x).filter((j) => j.body.platform === "instagram").length;
    for (let i = 0; i < 3; i++) {
      await settle(t.ws.id);
      await later();
      await tick(t.ws.id);
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(trendJobs(x).filter((j) => j.body.platform === "instagram")).toHaveLength(before);
    expect(trendJobs(x).some((j) => j.body.platform === "facebook")).toBe(true);
    // only a manager resumes; the next Instagram job carries the Resume time (the extension's own stop lifts with it)
    expect((await t.as("editor").post("/v1/trends/resume", { platform: "instagram" })).statusCode).toBe(403);
    x.handlers.readTrends = () => ({ data: { items: [], pages: 1 } });
    expect(TrendStatusSchema.parse((await t.as("owner").post("/v1/trends/resume", { platform: "instagram" })).json()).stops).toEqual([]);
    for (let i = 0; i < 6 && trendJobs(x).filter((j) => j.body.platform === "instagram").length === before; i++) {
      await settle(t.ws.id);
      await later();
      await tick(t.ws.id);
      await new Promise((r) => setTimeout(r, 300));
    }
    const again = trendJobs(x).filter((j) => j.body.platform === "instagram").at(-1)!;
    expect(again.body).toMatchObject({ resumedAt: expect.any(String) });
    expect((await withWorkspace(h.db.db, t.ws.id, (a) => auditRepo.list(a))).map((a) => a.action)).toEqual(expect.arrayContaining(["trends.stopped", "trends.resumed"]));
    x.close();
  }, 60_000);

  it("an answer with anything beyond counts and short public text is refused and nothing is stored", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { on: true, picks: PICKS });
    const x = await browser(t);
    x.handlers.readTrends = () => ({ data: { pages: 2, items: [{ url: "https://www.instagram.com/p/X1/", format: "image", snippet: "ok", commenters: ["jane"] }] } });
    expect(await x.connect()).toBeTruthy();
    await until(async () => trendJobs(x).length === 1 || null);
    await until(async () => (await status(t)).recent[0]?.state === "failed" || null);
    expect(await signals(t.ws.id)).toHaveLength(0);
    x.close();
  });

  it("the weekly research waits for this week's signals while pages are due, at most its cap, and never when reading is off", async () => {
    const t = await team();
    const now = h.clock.now();
    const w = { timezone: "UTC", weekStart: "monday" };
    expect(await waitsForSignals(h.db.db, t.ws.id, now, w)).toBe(false);
    await t.as("owner").put("/v1/trends", { on: true, picks: PICKS });
    // Monday 05:00 UTC is research time this week; it waits while pages are due, up to 6 h after
    const monday = new Date("2026-04-06T05:30:00Z");
    expect(await waitsForSignals(h.db.db, t.ws.id, monday, w)).toBe(true);
    expect(await waitsForSignals(h.db.db, t.ws.id, new Date(monday.getTime() + TREND_DEFAULTS.researchWaitMs), w)).toBe(false);
  });
});
