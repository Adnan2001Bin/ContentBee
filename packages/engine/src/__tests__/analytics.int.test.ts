/* B10 analytics ingestion on a real database (testing.md §5 B10): metric windows feed the day and week rollups, the
   weekly pull updates in place, the account's daily numbers are read for the last two days (and again without
   duplicates), missing and weekly windows are queued by the daily sweep, the best-time grid and rule insights are
   rebuilt idempotently, an owner's Undo survives a rebuild, and the weekly report reads the rollups. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { uuidv7 } from "@contentbee/config";
import { analyticsRepo, automationRepo, publishingRepo, withWorkspace } from "@contentbee/db";
import { createTestDatabase, makeAccount, makePost, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { analyticsPlace, collectAccountDays, metricsSweep, queueMissingWindows, rebuildAnalytics, resultsFor, weeklyReportFor } from "../analytics";
import { collectMetrics } from "../scheduler";
import { makeTestEngine } from "../testing";

const run = process.env.TEST_INFRA === "1";
const NOW = new Date("2026-04-06T15:00:00Z");
const DAY = 864e5;
const HOUR = 36e5;

describe.skipIf(!run)("analytics ingestion (B10)", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());

  async function world() {
    const ws = await makeWorkspace(db.db, { timezone: "UTC", locale: "en-GB", currency: "GBP", weekStart: "monday" });
    const t = makeTestEngine(db.db, { now: NOW.toISOString() });
    return { ws, t };
  }

  /** A post published on `platform` at `at`, with a 7-day metrics row (unless `reach` is null). */
  async function published(ws: string, o: { at: Date; platform?: string; format?: string; pillar?: string; reach?: number | null; likes?: number }) {
    const platform = o.platform ?? "instagram";
    const p = await makePost(db.db, ws, "published", { scheduledAt: o.at, platforms: [platform], format: o.format ?? "image", pillar: o.pillar ?? "Product" });
    return withWorkspace(db.db, ws, async (s) => {
      const job = (await publishingRepo.insert(s, { postId: p.id, platform, socialAccountId: null, idempotencyKey: uuidv7(), postVersionHash: "", runAt: o.at }))!;
      await publishingRepo.update(s, job.id, { state: "published", step: 6, externalId: `ext-${job.id}`, startedAt: o.at, finishedAt: o.at });
      if (o.reach !== null) {
        const reach = o.reach ?? 1000;
        await publishingRepo.addMetrics(s, { jobId: job.id, window: "7d", takenAt: new Date(o.at.getTime() + 7 * DAY), reach, likes: o.likes ?? Math.round(reach * 0.05), comments: 0, saves: 0, shares: 0, clicks: 0, raw: {} });
      }
      return { postId: p.id, jobId: job.id };
    });
  }
  const rollups = (ws: string, grain: "day" | "week") => withWorkspace(db.db, ws, (s) => analyticsRepo.rollups(s, grain, "2025-01-01"));

  it("a metric window rebuilds the day and week rollups for the publish day", async () => {
    const { ws, t } = await world();
    const { jobId } = await published(ws.id, { at: new Date("2026-04-02T18:00:00Z"), reach: null });
    expect(await collectMetrics(t.e, { workspaceId: ws.id, jobId, window: "24h" })).toBe(true);
    const day = (await rollups(ws.id, "day")).find((d) => d.day === "2026-04-02")!;
    expect(day.platform).toBe("instagram");
    expect(day.reach).toBeGreaterThan(0);
    expect(day.postsPublished).toBe(1);
    expect(day.engagementRate).toBeGreaterThan(0);
    expect((await rollups(ws.id, "week")).map((w) => w.day)).toEqual(["2026-03-30"]);
    // The same window again changes nothing.
    expect(await collectMetrics(t.e, { workspaceId: ws.id, jobId, window: "24h" })).toBe(false);
  });

  it("the weekly pull keeps one row with the newest numbers", async () => {
    const { ws } = await world();
    const { jobId } = await published(ws.id, { at: new Date("2026-03-01T18:00:00Z") });
    const add = (reach: number, at: string) =>
      withWorkspace(db.db, ws.id, (s) => publishingRepo.addMetrics(s, { jobId, window: "weekly", takenAt: new Date(at), reach, likes: 10, comments: 0, saves: 0, shares: 0, clicks: 0, raw: {} }));
    expect(await add(1500, "2026-03-15T00:00:00Z")).toBe(true);
    expect(await add(1800, "2026-03-22T00:00:00Z")).toBe(true);
    const rows = await withWorkspace(db.db, ws.id, (s) => analyticsRepo.jobWindows(s, new Date("2026-02-01")));
    expect(rows[0].windows.get("weekly")!.toISOString()).toBe("2026-03-22T00:00:00.000Z");
    const latest = await withWorkspace(db.db, ws.id, (s) => analyticsRepo.publishedSince(s, new Date("2026-02-01")));
    expect(latest[0].metrics).toMatchObject({ reach: 1800, window: "weekly" });
  });

  it("reads the account's last two days once per day, and again without duplicates", async () => {
    const { ws, t } = await world();
    await makeAccount(db.db, ws.id, "facebook", { status: "connected" });
    await makeAccount(db.db, ws.id, "instagram", { status: "connected" });
    await makeAccount(db.db, ws.id, "mock", { status: "needs_reconnect" }); // skipped: needs a new login
    expect(await collectAccountDays(t.e, ws.id)).toBe(4);
    expect(await collectAccountDays(t.e, ws.id)).toBe(4);
    const days = await withWorkspace(db.db, ws.id, (s) => analyticsRepo.accountDays(s, "2026-01-01"));
    expect(days.map((d) => `${d.platform} ${d.day}`).sort()).toEqual(["facebook 2026-04-04", "facebook 2026-04-05", "instagram 2026-04-04", "instagram 2026-04-05"]);
    expect(days.every((d) => d.reach > 0 && d.followers > 0)).toBe(true);
  });

  it("queues missing windows and the weekly pull, never for posts older than 90 days", async () => {
    const { ws, t } = await world();
    const fresh = await published(ws.id, { at: new Date(NOW.getTime() - 2 * HOUR), reach: null });
    await published(ws.id, { at: new Date(NOW.getTime() - 8 * DAY) }); // "week": measured at 7 days
    await published(ws.id, { at: new Date(NOW.getTime() - 120 * DAY), reach: null });
    const n = await queueMissingWindows(t.e, ws.id);
    const mine = t.queue.metricWindows.filter((w) => w.ref.workspaceId === ws.id).map((w) => `${w.ref.jobId === fresh.jobId ? "fresh" : "week"} ${w.ref.window}`).sort();
    expect(mine).toEqual(["fresh 1h", "week 1h", "week 24h", "week weekly"]);
    expect(n).toBe(4);
  });

  it("rebuilds the best-time grid and rule insights, keeps an Undo, and is idempotent", async () => {
    const { ws, t } = await world();
    // Five reels at 20:00 with 4× the reach of five images at 13:00, over five weeks.
    for (let i = 0; i < 5; i++) {
      await published(ws.id, { at: new Date(Date.UTC(2026, 2, 2 + i * 7, 20)), format: "reel", reach: 4000, likes: 400 });
      await published(ws.id, { at: new Date(Date.UTC(2026, 2, 3 + i * 7, 13)), format: "image", reach: 1000, likes: 30 });
    }
    const r1 = await rebuildAnalytics(t.e, ws.id);
    expect(r1.grids).toBe(1);
    const ins = await withWorkspace(db.db, ws.id, (s) => analyticsRepo.listInsights(s));
    const reels = ins.find((i) => i.title.startsWith("Reels get"))!;
    expect(reels).toMatchObject({ label: "verified", evidence: "5 reels in 5 weeks · average 4,000 reach vs 1,000" });
    expect(ins.some((i) => i.title === "Posts at 20:00 beat posts at 13:00")).toBe(true);
    await withWorkspace(db.db, ws.id, (s) => analyticsRepo.setInsightUndone(s, reels.id, true));

    const before = { day: await rollups(ws.id, "day"), week: await rollups(ws.id, "week") };
    const r2 = await rebuildAnalytics(t.e, ws.id);
    expect(r2).toEqual(r1);
    expect(await rollups(ws.id, "day")).toEqual(before.day);
    expect(await rollups(ws.id, "week")).toEqual(before.week);
    const again = await withWorkspace(db.db, ws.id, (s) => analyticsRepo.listInsights(s));
    expect(again.find((i) => i.id === reels.id)?.undone).toBe(true);
    const grid = (await withWorkspace(db.db, ws.id, (s) => automationRepo.bestTimes(s))).instagram;
    expect(grid[0][20]).toBeGreaterThan(grid[1][13]); // Monday 20:00 (reels) beats Tuesday 13:00 (images)
  });

  it("period results and the weekly report read the rollups", async () => {
    const { ws, t } = await world();
    for (let i = 0; i < 14; i++) await published(ws.id, { at: new Date(NOW.getTime() - (i + 1) * DAY), reach: 1000 + i * 10, likes: 50 });
    await rebuildAnalytics(t.e, ws.id);
    const out = await withWorkspace(db.db, ws.id, async (s) => {
      const p = await analyticsPlace(s, NOW);
      return { week: resultsFor(p, 7), month: resultsFor(p, 30), report: (await weeklyReportFor(s, p)).report };
    });
    expect(out.week.kpis.find((k) => k.key === "posts_published")).toMatchObject({ value: 6, delta: { value: -1, unit: "count" } }); // the page: 7 days up to today
    expect(out.month.kpis.find((k) => k.key === "reach")!.value).toBe(14 * 1000 + 91 * 10);
    expect(out.report.title).toBe("Your week (30 Mar – 5 Apr)");
    expect(out.report.lines[0]).toBe("📣 7 posts published"); // the report: the 7 full days before today
    expect(out.report.lines.some((l) => l.startsWith("🏆 Best post:"))).toBe(true);
  });

  it("(A6 fix) the weekly report says only what was learned in its own week", async () => {
    const { ws } = await world();
    const report = () => withWorkspace(db.db, ws.id, async (s) => (await weeklyReportFor(s, await analyticsPlace(s, NOW))).report);
    const old = { key: "format:reel", label: "verified", title: "Styling reels get 2.1× more reach", evidence: "", change: "" };
    await withWorkspace(db.db, ws.id, (s) => analyticsRepo.replaceRuleInsights(s, [old], new Date(NOW.getTime() - 60 * DAY)));
    expect((await report()).lines.some((l) => l.includes("Learned"))).toBe(false);
    const fresh = { key: "hour:20:13", label: "verified", title: "Posts at 20:00 beat posts at 13:00", evidence: "", change: "" };
    await withWorkspace(db.db, ws.id, (s) => analyticsRepo.replaceRuleInsights(s, [fresh], new Date(NOW.getTime() - 2 * DAY)));
    expect((await report()).lines).toContain("💡 Learned: posts at 20:00 beat posts at 13:00");
    // made today: not part of the report's 7 full days yet
    await withWorkspace(db.db, ws.id, (s) => analyticsRepo.replaceRuleInsights(s, [{ ...fresh, key: "hour:21:13" }], NOW));
    expect((await report()).lines.some((l) => l.includes("Learned"))).toBe(false);
  });

  it("the daily sweep covers every workspace with a connected account", async () => {
    const { ws, t } = await world();
    await makeAccount(db.db, ws.id, "instagram", { status: "connected" });
    await published(ws.id, { at: new Date(NOW.getTime() - 3 * DAY), reach: null });
    const r = await metricsSweep(t.e);
    expect(r.workspaces).toBeGreaterThanOrEqual(1);
    expect(r.rebuilt).toBe(r.workspaces);
    const days = await rollups(ws.id, "day");
    expect(days.some((d) => d.day === "2026-04-05" && d.reach > 0)).toBe(true);
    expect(t.queue.metricWindows.some((w) => w.ref.workspaceId === ws.id && w.ref.window === "24h")).toBe(true);
  });
});
