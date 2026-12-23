/* (R2) The page's own insights on the real API with a fake extension over a real WebSocket and the fake Telegram Bot
   API: the Settings switch (manage only, audited), read-only insights jobs only for extensions ≥ 1.0.21 and only for
   the workspace's own connected accounts that the browser shows (the Facebook Page's asset id from its scan), stored as
   snapshots "from your browser" with the online hours moved into the workspace's time zone, the best-time grid and
   the insights taking them in, Analytics' "Your audience", the followers count on a browser-linked account's day; the
   same one-job-at-a-time, gap, budget and stops as trend reads; a checkpoint stops the platform with ONE notice in the
   app and on Telegram, trend reads too, until Resume; an answer with anything beyond numbers is refused. Never real
   Telegram, never Meta, never a real platform page. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accountsRepo, analyticsRepo, auditRepo, automationRepo, insightsRepo, schema, trendsRepo, withSystem, withWorkspace } from "@contentbee/db";
import { AnalyticsSchema, BrowserStatusSchema, PairCodeOutSchema, TelegramLinkCodeSchema, TrendStatusSchema } from "@contentbee/shared/contract";
import type { Job } from "@contentbee/shared/rules/browser-protocol";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { and, eq } from "drizzle-orm";
import { trendTick } from "@contentbee/engine";
import { FakeExtension } from "../testing/fake-extension";
import { Agent, makeHarness, signUp, teamWorkspace, TG_SECRET, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const addDaysTo = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const PAGE = { platform: "facebook", id: "1029384756", name: "Test Bakery", handle: "testbakery", assetId: "1572860000000001", avatarUrl: null };
const IG = { platform: "instagram", id: "17841400000000001", name: "testbakery", handle: "testbakery", avatarUrl: null };
const PICKS = {
  hashtags: ["bread", "sourdough", "bakery", "pastry", "croissant"],
  competitors: [
    { platform: "instagram", handle: "rival_bakery" },
    { platform: "facebook", handle: "rivalpage" },
  ],
};

describe.skipIf(!run)("the page's own insights (R2)", () => {
  let h: Harness;
  let api: string;
  let people: Record<Role, Awaited<ReturnType<typeof signUp>>>;
  let updateId = 1;
  let tgUser = 9000;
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
  const team = async (timezone = "UTC") => {
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", timezone });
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
  /** A browser with the extension at `version`, paired, online, showing the Page and the Instagram account; both are
   *  linked to the workspace through the browser. */
  async function browser(t: Team, version = "1.0.22", link: ("facebook" | "instagram")[] = ["facebook", "instagram"]) {
    const owner = t.as("owner");
    expect((await owner.post("/v1/browser/route", { route: "browser", understood: true })).statusCode).toBe(200);
    const code = PairCodeOutSchema.parse((await owner.post("/v1/browser/pair-code")).json()).code;
    const x = new FakeExtension({ api, version, heartbeatMs: 500 });
    x.handlers.listAccounts = () => ({ data: { accounts: [PAGE, IG], loggedIn: { facebook: true, instagram: true } } });
    exts.push(x);
    expect((await x.pair(code)).status).toBe(200);
    expect(await x.connect()).toBeTruthy();
    await until(async () => BrowserStatusSchema.parse((await owner.get("/v1/browser")).json()).candidates.length >= 2 || null);
    for (const p of link) {
      const r = await owner.post("/v1/browser/accounts", { platform: p, externalId: p === "facebook" ? PAGE.id : IG.id });
      expect(r.statusCode, r.body).toBe(200);
    }
    return x;
  }
  const status = async (t: Team) => TrendStatusSchema.parse((await t.as("viewer").get("/v1/trends")).json());
  type InsightsJob = Job & { body: Extract<Job["body"], { kind: "readInsights" }> };
  const insightJobs = (x: FakeExtension) => x.jobs.filter((j): j is InsightsJob => j.body.kind === "readInsights");
  const trendJobs = (x: FakeExtension) => x.jobs.filter((j) => j.body.kind === "readTrends");
  const settle = (ws: string) => until(async () => !(await withWorkspace(h.db.db, ws, (s) => trendsRepo.openJob(s))) || null);
  const later = async (d = "3m") => {
    h.clock.tick(d);
    h.engine.leaseClock.tick(d);
    await new Promise((r) => setTimeout(r, 700));
  };
  const tick = async (ws: string) =>
    await until(async () => {
      const out = (await trendTick(h.engine.e, [ws]))[0];
      return out.wait === "offline" || out.insightsWait === "offline" ? null : out;
    }, 10_000);
  const audits = async (ws: string) => await withWorkspace(h.db.db, ws, (a) => auditRepo.list(a));

  it("Settings: the insights switch is its own (no picks needed), manage only, audited; status lists the own accounts", async () => {
    const t = await team();
    expect((await t.as("editor").put("/v1/trends", { insightsOn: true })).statusCode).toBe(403);
    const s = TrendStatusSchema.parse((await t.as("owner").put("/v1/trends", { insightsOn: true })).json());
    expect(s.on).toBe(false);
    // no own account connected yet
    expect(s.insights).toMatchObject({ on: true, wait: "no_account", accounts: [] });
    expect((await audits(t.ws.id)).map((a) => a.action)).toContain("insights.on");
    expect(TrendStatusSchema.parse((await t.as("owner").put("/v1/trends", { insightsOn: false })).json()).insights).toMatchObject({ on: false, wait: "off" });
    expect((await audits(t.ws.id)).map((a) => a.action)).toContain("insights.off");
  });

  it("an extension older than 1.0.22 never gets an insights job", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { insightsOn: true });
    const x = await browser(t, "1.0.21");
    // a 1.0.21 browser is no browser for insights
    expect((await trendTick(h.engine.e, [t.ws.id]))[0].insightsWait).toBe("offline");
    await new Promise((r) => setTimeout(r, 400));
    expect(insightJobs(x)).toHaveLength(0);
    expect((await status(t)).insights.wait).toBe("offline");
    x.close();
  });

  it("reads the own Page (with its asset id), stores it from your browser, moves the online hours into the workspace's zone, and the best-time grid, insights and Analytics take it in", async () => {
    const t = await team("Asia/Dhaka");
    await t.as("owner").put("/v1/trends", { insightsOn: true });
    const x = await browser(t);
    // the accounts were linked after the browser said hello: the next tick reads (or the hello's own tick already did,
    // when the hello came late under load)
    const out = await tick(t.ws.id);
    if (!out.jobId) expect(out.insightsWait).toBe("open_job");
    else expect(out.kind).toBe("readInsights");
    await until(async () => insightJobs(x).length === 1 || null);
    const job = insightJobs(x)[0];
    expect(job.body).toMatchObject({ kind: "readInsights", platform: "facebook", account: { id: PAGE.id, assetId: PAGE.assetId }, maxPages: 5, dailyPages: 10 });
    // (R2 fix) the budget's day is the workspace's local day (Dhaka), whatever the browser's zone
    expect(job.body.day).toBe(instantToWallTime(h.clock.now(), "Asia/Dhaka").slice(0, 10));
    await settle(t.ws.id);
    // the answer is stored right after the job is marked done
    const snaps = await until(async () => {
      const v = await withWorkspace(h.db.db, t.ws.id, (s) => insightsRepo.latest(s));
      return v.length ? v : null;
    });
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({ platform: "facebook", source: "browser", periodDays: 28, reach: 5400, followers: 1250, followersChange: 42 });
    // 19–21 UTC is 01–03 in Dhaka (UTC+6)
    const hours = snaps[0].activeHours as number[];
    expect(hours.slice(1, 4)).toEqual([100, 100, 100]);
    expect(hours[19]).toBe(40);
    // the best-time grid: the audience's peak hours come out on top for Facebook
    const grid = await withWorkspace(h.db.db, t.ws.id, (s) => automationRepo.bestTimes(s));
    const fb = grid.facebook!;
    const top = Math.max(...fb.flat());
    expect(fb[0][2]).toBe(top);
    expect(fb[0][12]).toBeLessThan(top);
    // the followers count on the browser-linked account's day
    expect((await withWorkspace(h.db.db, t.ws.id, (s) => accountsRepo.forPlatform(s, "facebook")))?.link).toBe("browser");
    const days = await withWorkspace(h.db.db, t.ws.id, (s) => analyticsRepo.accountDays(s, "2000-01-01"));
    expect(days.find((d) => d.platform === "facebook")?.followers).toBe(1250);
    // Analytics: "Your audience" from your browser, and the audience insights with their evidence
    const a = AnalyticsSchema.parse((await t.as("viewer").get("/v1/analytics")).json());
    expect(a.audience).toHaveLength(1);
    expect(a.audience![0]).toMatchObject({ platform: "facebook", reach: 5400, followers: 1250, followersChange: 42, periodDays: 28, readAt: expect.stringMatching(/^2026-/) });
    expect(a.audience![0].online).toMatch(/^around /);
    expect(a.audience![0].notes).toEqual(["viewers"]);
    expect(a.audience![0].topPosts[0]).toMatchObject({ url: `https://www.facebook.com/${PAGE.id}/posts/OWN1/`, format: "reel", reach: 2100, likes: 140, views: null });
    const ins = a.insights.find((i) => i.key === "audience:hours:facebook");
    expect(ins).toMatchObject({ label: "estimated", title: expect.stringContaining("Your Facebook followers are online most around"), evidence: expect.stringContaining("From your browser") });
    expect(a.insights.find((i) => i.key === "audience:format:facebook:reel")).toMatchObject({ title: "Reels bring 64% of your Facebook reach" });
    // Settings: last read and the next read per account
    const st = await status(t);
    expect(st.insights.accounts.find((r) => r.platform === "facebook")).toMatchObject({ lastReadAt: expect.any(String), state: "done" });
    // the audit says what kind of read, never the numbers
    const line = (await audits(t.ws.id)).find((l) => (l.detail as { what?: string }).what?.includes("insights"));
    expect((line?.detail as { what: string }).what).not.toMatch(/5400|1250/);
    // one job at a time and a gap; after it the Instagram account is read
    expect((await tick(t.ws.id)).insightsWait).toBe("gap");
    await later();
    await tick(t.ws.id);
    await until(async () => insightJobs(x).length === 2 || null);
    expect(insightJobs(x)[1].body).toMatchObject({ platform: "instagram", account: { id: IG.id } });
    await settle(t.ws.id);
    // both read: nothing due until the refresh
    await later();
    const done = await tick(t.ws.id);
    expect(done).toMatchObject({ insightsWait: "done" });
    expect(done.jobId).toBeUndefined();
    expect((await status(t)).insights.wait).toBe("done");
    x.close();
  }, 60_000);

  it("only the workspace's own connected accounts: nothing for an account the workspace hasn't linked", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { insightsOn: true });
    const x = await browser(t, "1.0.22", ["instagram"]);
    await tick(t.ws.id);
    await until(async () => insightJobs(x).length === 1 || null);
    expect(insightJobs(x).every((j) => j.body.platform === "instagram" && j.body.account.id === IG.id)).toBe(true);
    await settle(t.ws.id);
    x.close();
  });

  it("insights and trend reads share one job at a time and the daily page budget per platform", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { on: true, picks: PICKS, insightsOn: true });
    const x = await browser(t);
    // read until the budget is spent; never two jobs at once
    for (let i = 0; i < 12; i++) {
      const out = await tick(t.ws.id);
      if (out.wait === "limit") break;
      if (out.jobId) await settle(t.ws.id);
      await later();
    }
    expect(insightJobs(x).length).toBeGreaterThan(0);
    expect(trendJobs(x).length).toBeGreaterThan(0);
    const st = await status(t);
    expect(st.today.every((d) => d.pages <= 10)).toBe(true);
    expect(st.today.some((d) => d.pages >= 10)).toBe(true);
    // the open-job check covers both kinds: a pending insights job blocks a trend job
    const pending = await withWorkspace(h.db.db, t.ws.id, (s) => trendsRepo.openJob(s));
    expect(pending).toBeFalsy();
    x.close();
  }, 60_000);

  it("a checkpoint on an insights read stops the platform (trend reads too): ONE notice in the app and on Telegram; Resume lifts it", async () => {
    const t = await team();
    await linkOwner(t);
    await t.as("owner").put("/v1/trends", { insightsOn: true });
    const x = await browser(t);
    const normal = x.handlers.readInsights;
    x.handlers.readInsights = () => ({ error: { code: "checkpoint", message: "Facebook is asking for a security check, so ContentBee stopped reading there." } });
    await tick(t.ws.id);
    await until(async () => insightJobs(x).length === 1 || null);
    const s = await until(async () => {
      const v = await status(t);
      return v.stops.length ? v : null;
    });
    expect(s.stops).toEqual([{ platform: "facebook", code: "checkpoint", at: expect.any(String), message: expect.stringContaining("Facebook") }]);
    const notes = await withSystem(h.db.db, (q) => q.tx.select().from(schema.notifications).where(and(eq(schema.notifications.workspaceId, t.ws.id), eq(schema.notifications.kind, "trends_stopped"))));
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe("Reading your insights stopped on Facebook: the page showed a checkpoint, a warning or a login page. Check Facebook in your browser, then resume it in Settings → Trend reading.");
    await until(async () => h.tg.to(t.chat).some((m) => m.text.startsWith("🛑")) || null);
    expect(h.tg.to(t.chat).filter((m) => m.text.startsWith("🛑"))).toHaveLength(1);
    expect(h.tg.to(t.chat).find((m) => m.text.startsWith("🛑"))!.text).toContain("Reading your insights stopped on Facebook");
    expect((await audits(t.ws.id)).map((a) => a.action)).toContain("trends.stopped");
    // Facebook stays stopped (also for trend reads); Instagram is still read
    x.handlers.readInsights = normal;
    for (let i = 0; i < 3; i++) {
      await settle(t.ws.id);
      await later();
      await tick(t.ws.id);
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(insightJobs(x).filter((j) => j.body.platform === "facebook")).toHaveLength(1);
    expect(insightJobs(x).some((j) => j.body.platform === "instagram")).toBe(true);
    expect((await status(t)).insights.accounts.find((r) => r.platform === "facebook")).toMatchObject({ nextReadAt: null, state: "failed: checkpoint" });
    // Resume: the next Facebook read carries the Resume time
    expect(TrendStatusSchema.parse((await t.as("owner").post("/v1/trends/resume", { platform: "facebook" })).json()).stops).toEqual([]);
    for (let i = 0; i < 6 && insightJobs(x).filter((j) => j.body.platform === "facebook").length === 1; i++) {
      await settle(t.ws.id);
      await later("50h");
      await tick(t.ws.id);
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(insightJobs(x).filter((j) => j.body.platform === "facebook").at(-1)!.body).toMatchObject({ resumedAt: expect.any(String) });
    x.close();
  }, 60_000);

  it("(R2 fix) a browser's daily_cap refusal counts no pages, is no attempt, and moves the next read to the workspace's next day (no tight retry); Settings shows the real next time", async () => {
    const t = await team("America/Chicago");
    await t.as("owner").put("/v1/trends", { insightsOn: true });
    const x = await browser(t);
    const normal = x.handlers.readInsights;
    x.handlers.readInsights = () => ({ error: { code: "daily_cap", message: "This browser already read 20 pages (trends and insights) on this platform today." } });
    await tick(t.ws.id);
    await until(async () => insightJobs(x).length === 1 || null);
    await settle(t.ws.id);
    const st = await until(async () => {
      const v = await withWorkspace(h.db.db, t.ws.id, (s) => trendsRepo.settings(s));
      return v.nextAt && v.nextAt.getTime() > h.clock.now().getTime() + 60 * 60_000 ? v : null;
    });
    // the workspace's next midnight (Chicago)
    const today = instantToWallTime(h.clock.now(), "America/Chicago").slice(0, 10);
    expect(instantToWallTime(st.nextAt!, "America/Chicago")).toBe(`${addDaysTo(today, 1)}T00:00`);
    expect(await withWorkspace(h.db.db, t.ws.id, (s) => trendsRepo.pagesSince(s, new Date(0)))).toEqual({ facebook: 0 });
    // no new job on the next ticks the same day
    for (let i = 0; i < 2; i++) {
      await later();
      expect((await tick(t.ws.id)).insightsWait).toBe("gap");
    }
    expect(insightJobs(x)).toHaveLength(1);
    // Settings: the next read is the next day, never a time already past
    const s1 = await status(t);
    const row = s1.insights.accounts.find((r) => r.platform === "facebook")!;
    expect(row.state).toBe("failed: daily_cap");
    expect(row.nextReadAt! >= `${addDaysTo(today, 1)}T00:00`).toBe(true);
    // the next day it reads again (the refusal was no attempt)
    x.handlers.readInsights = normal;
    h.clock.tick("24h");
    h.engine.leaseClock.tick("24h");
    await new Promise((r) => setTimeout(r, 700));
    await tick(t.ws.id);
    await until(async () => insightJobs(x).length === 2 || null);
    expect(insightJobs(x)[1].body).toMatchObject({ platform: "facebook", day: instantToWallTime(h.clock.now(), "America/Chicago").slice(0, 10) });
    await settle(t.ws.id);
    x.close();
  }, 60_000);

  it("(R2 fix) Settings' next read after today's page limit is the next day's reading hours", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { on: true, picks: PICKS, insightsOn: true });
    const x = await browser(t);
    for (let i = 0; i < 12; i++) {
      const out = await tick(t.ws.id);
      if (out.wait === "limit" && out.insightsWait !== "gap") break;
      if (out.jobId) await settle(t.ws.id);
      await later();
    }
    const s = await status(t);
    const now = instantToWallTime(h.clock.now(), "UTC");
    for (const r of s.insights.accounts) if (r.nextReadAt && (s.today.find((d) => d.platform === r.platform)?.pages ?? 0) >= s.dailyLimit) expect(r.nextReadAt >= `${addDaysTo(now.slice(0, 10), 1)}T00:00`).toBe(true);
    for (const r of s.insights.accounts) if (r.nextReadAt) expect(r.nextReadAt >= now).toBe(true);
    x.close();
  }, 60_000);

  it("(R2 fix) 'not enough followers yet' is a normal outcome: stored with its note, and no audience hours blend into best times", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { insightsOn: true });
    const x = await browser(t, "1.0.22", ["facebook"]);
    x.handlers.readInsights = () => ({ data: { pages: 3, sources: ["insights", "audience"], periodDays: 30, reach: 1, engaged: 0, followers: 0, followersChange: 0, profileVisits: 0, notes: ["viewers", "few_followers"] } });
    await tick(t.ws.id);
    await until(async () => insightJobs(x).length === 1 || null);
    await settle(t.ws.id);
    const snap = await until(async () => (await withWorkspace(h.db.db, t.ws.id, (s) => insightsRepo.latest(s)))[0]);
    expect(snap).toMatchObject({ followers: 0, notes: ["viewers", "few_followers"], activeHours: null });
    expect((await withWorkspace(h.db.db, t.ws.id, (s) => automationRepo.bestTimes(s))).facebook).toBeUndefined();
    const a = AnalyticsSchema.parse((await t.as("viewer").get("/v1/analytics")).json());
    expect(a.audience![0]).toMatchObject({ notes: ["viewers", "few_followers"], hours: null, online: null });
    expect(a.insights.some((i) => i.key?.startsWith("audience:hours:"))).toBe(false);
    x.close();
  });

  it("an answer with anything beyond numbers (a caption, people) is refused and nothing is stored", async () => {
    const t = await team();
    await t.as("owner").put("/v1/trends", { insightsOn: true });
    const x = await browser(t);
    x.handlers.readInsights = () => ({ data: { pages: 2, sources: ["profile"], followers: 10, topFollowers: ["jane"] } });
    await tick(t.ws.id);
    await until(async () => insightJobs(x).length === 1 || null);
    await until(async () => (await status(t)).insights.accounts.some((r) => r.state?.startsWith("failed")) || null);
    expect(await withWorkspace(h.db.db, t.ws.id, (s) => insightsRepo.latest(s))).toHaveLength(0);
    x.close();
  });
});
