/* Analytics ingestion (B10; jobs.md §6): after each metric window, and once a day for every workspace with a
   connected account, the worker rebuilds the day and week rollups, the best-time grid and the rule-based insights from
   the raw rows (post metrics + the account's daily numbers). A rebuild is idempotent: running it twice changes nothing.
   The daily sweep also reads the last two days of account numbers (platforms revise them for ~48 h), re-creates
   missing 1 h / 24 h / 7 d windows (Redis may have been emptied) and asks again weekly for posts up to 90 days old. */
import { accountsRepo, analyticsRepo, insightsRepo, learningRepo, postsRepo, systemRepo, withSystem, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { markets } from "@contentbee/shared/markets/registry";
import { registry } from "@contentbee/shared/platforms/registry";
import { bestTimeGrid, dailyRollups, insightRules, mondayDow, periodResults, weeklyReport, weeklyRollups, type DayRollup, type MetricPost, type Period, type PeriodResults } from "@contentbee/shared/rules/analytics";
import type { WeeklyReport } from "@contentbee/shared/types";
import { dayKey, formatNumber, formatTime, instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { METRIC_WINDOWS } from "@contentbee/shared/rules/publishing";
import { BROWSER_METRIC_DAYS, BROWSER_METRIC_WINDOWS } from "@contentbee/shared/rules/browser-route";
import { addDays, regionFmt, type RegionFmt } from "@contentbee/shared/rules/region";
import { experimentLine, ruleExplanation, explanationProblem } from "@contentbee/shared/rules/learning";
import type { PlanExperiment } from "@contentbee/shared/rules/strategy";
import type { ResearchLabel } from "@contentbee/shared/types";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { audienceGrid, audienceInsights, blendGrids, INSIGHTS_DEFAULTS, type AudienceSnapshot } from "@contentbee/shared/rules/insights";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import { connectedWithSecret } from "./connected";
import type { Engine } from "./deps";

const DAY = 864e5;
/** Rollups cover this many days back (a 90-day period and the 90 days before it, plus a little). */
export const ROLLUP_DAYS = 200;
/** Best time and insights look at posts of this many days. */
export const LEARN_DAYS = 90;
/** Posts get a weekly metric pull until they are this old. */
export const WEEKLY_PULL_DAYS = 90;

async function regionOf(s: ScopedTx): Promise<WorkspaceRegion> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new Error("analytics: the workspace is gone");
  return regionOfStored(w, markets.regions());
}

/** Published posts placed on the workspace's wall clock (posts without metrics yet count as published, with zeros). */
export async function metricPosts(s: ScopedTx, since: Date, tz: string): Promise<(MetricPost & { measured: boolean; engagementRate: number })[]> {
  const rows = await analyticsRepo.publishedSince(s, since);
  return rows.map((r) => {
    const wall = instantToWallTime(r.publishedAt, tz);
    const m = r.metrics;
    return {
      postId: r.postId,
      title: r.title,
      platform: r.platform,
      format: r.format,
      pillar: r.pillar,
      day: wall.slice(0, 10),
      hour: Number(wall.slice(11, 13)),
      dow: mondayDow(wall.slice(0, 10)),
      reach: m?.reach ?? 0,
      likes: m?.likes ?? 0,
      comments: m?.comments ?? 0,
      shares: m?.shares ?? 0,
      saves: m?.saves ?? 0,
      clicks: m?.clicks ?? 0,
      engagementRate: m?.engagementRate ?? 0,
      measured: !!m,
    };
  });
}

export type RebuildResult = { days: number; weeks: number; grids: number; insights: number };

/** Rebuilds rollups, the best-time grid and rule insights inside the caller's workspace transaction. */
export async function rebuildIn(s: ScopedTx, now: Date): Promise<RebuildResult> {
  const region = await regionOf(s);
  const tz = region.timezone;
  const fromDay = dayKey(new Date(now.getTime() - ROLLUP_DAYS * DAY), tz);
  const posts = await metricPosts(s, wallTimeToInstant(`${fromDay}T00:00`, tz), tz);
  const accounts = (await analyticsRepo.accountDays(s, addDays(fromDay, -1))).map((a) => ({ platform: a.platform, day: a.day, followers: a.followers, reach: a.reach, engagement: a.engagement, linkClicks: a.linkClicks }));
  const days = dailyRollups(posts, accounts).filter((d) => d.day >= fromDay);
  const weeks = weeklyRollups(days, region.weekStart);
  await analyticsRepo.replaceRollups(s, "day", fromDay, days);
  await analyticsRepo.replaceRollups(s, "week", weeks[0]?.day && weeks[0].day < fromDay ? weeks[0].day : fromDay, weeks);

  const learnFrom = dayKey(new Date(now.getTime() - LEARN_DAYS * DAY), tz);
  const measured = posts.filter((p) => p.measured && p.reach > 0 && p.day >= learnFrom);
  // (R2) the audience's online hours (the business's own insights, read in its browser) weigh into the grid next to
  // its own post results; a platform with only one of them uses that one
  const snaps = await audienceSnapshots(s, now);
  const audience: Record<string, number[][]> = {};
  for (const sn of snaps) {
    if (audience[sn.platform] || !sn.hours) continue; // newest first
    const g = audienceGrid(sn.hours, sn.days);
    if (g) audience[sn.platform] = g;
  }
  const grids = blendGrids(bestTimeGrid(measured), audience);
  await analyticsRepo.replaceBestTime(s, grids, now);
  const hourText = (h: number) => formatTime(wallTimeToInstant(`2026-01-05T${String(h).padStart(2, "0")}:00`, tz), region);
  const rules = insightRules(measured, { number: (n) => formatNumber(n, region.locale), hour: hourText });
  // (R2) when the followers are online and a content type that clearly leads, as insights (ESTIMATED, with the read's
  // date): research, the plan and the learning loop read them like every other insight, and Undo works the same
  const fmt = regionFmt(region, instantToWallTime(now, tz));
  rules.push(
    ...audienceInsights(snaps, now, {
      hour: hourText,
      day: (d) => fmt.date(addDays("2026-01-05", d), { weekday: "long" }),
      date: (at) => fmt.date(dayKey(at, tz), { day: "numeric", month: "short" }),
      number: (n) => formatNumber(n, region.locale),
    }),
  );
  await analyticsRepo.replaceRuleInsights(s, rules, now);
  return { days: days.length, weeks: weeks.length, grids: Object.keys(grids).length, insights: rules.length };
}

/** (R2) The fresh insights snapshots, newest first, as the grid and the insights use them. */
async function audienceSnapshots(s: ScopedTx, now: Date): Promise<AudienceSnapshot[]> {
  const rows = await insightsRepo.since(s, new Date(now.getTime() - INSIGHTS_DEFAULTS.freshMs));
  const nums = (v: unknown, n: number) => (Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number") ? (v as number[]) : null);
  return rows
    .map((r) => ({ platform: r.platform, readAt: r.readAt, periodDays: r.periodDays, hours: nums(r.activeHours, 24), days: nums(r.activeDays, 7), formats: Array.isArray(r.formats) ? (r.formats as { format: string; share: number }[]) : [] }))
    .sort((a, b) => b.readAt.getTime() - a.readAt.getTime());
}

export function rebuildAnalytics(e: Pick<Engine, "db" | "clock">, workspaceId: string): Promise<RebuildResult> {
  return withWorkspace(e.db, workspaceId, (s) => rebuildIn(s, e.clock.now()));
}

/** The account's numbers for the last `days` full local days (default 2: platforms revise the most recent ones). */
export async function collectAccountDays(e: Engine, workspaceId: string, days = 2): Promise<number> {
  return withWorkspace(e.db, workspaceId, async (s) => {
    const region = await regionOf(s);
    const now = e.clock.now();
    const today = dayKey(now, region.timezone);
    let n = 0;
    for (const acc of await accountsRepo.list(s)) {
      if (acc.status !== "connected" || !registry.has(acc.platform)) continue;
      // (X1) an account linked through the browser has no API access: rollups use its posts' own numbers
      if (acc.link === "browser") continue;
      const adapter = e.adapters.get(acc.platform);
      if (!adapter.accountMetrics) continue;
      const connected = await connectedWithSecret(e, s, acc, now);
      for (let i = days; i >= 1; i--) {
        const day = addDays(today, -i);
        const from = wallTimeToInstant(`${day}T00:00`, region.timezone);
        const to = wallTimeToInstant(`${addDays(day, 1)}T00:00`, region.timezone);
        try {
          const m = await adapter.accountMetrics(connected, from, to);
          await analyticsRepo.upsertAccountDay(s, { platform: acc.platform, day, ...m });
          n++;
        } catch (err) {
          e.log.warn({ err, accountId: acc.id, day }, "analytics: account metrics failed");
        }
      }
    }
    return n;
  });
}

/** Queues the metric windows a published job is missing, and the weekly pull when the last one is a week old. */
export async function queueMissingWindows(e: Engine, workspaceId: string): Promise<number> {
  const now = e.clock.now().getTime();
  const jobs = await withWorkspace(e.db, workspaceId, (s) => analyticsRepo.jobWindows(s, new Date(now - WEEKLY_PULL_DAYS * DAY)));
  let n = 0;
  for (const j of jobs) {
    const age = now - j.publishedAt.getTime();
    // (X1) a browser post: its daily windows for a week, no weekly pull (each read opens a tab in the customer's browser)
    if (j.route === "browser") {
      if (age > (BROWSER_METRIC_DAYS + 1) * DAY) continue;
      for (const w of BROWSER_METRIC_WINDOWS)
        if (age >= w.afterMs && !j.windows.has(w.window)) {
          await e.queue.metrics({ workspaceId, jobId: j.jobId, window: w.window }, 0);
          n++;
        }
      continue;
    }
    for (const w of METRIC_WINDOWS) {
      if (age >= w.afterMs && !j.windows.has(w.window)) {
        await e.queue.metrics({ workspaceId, jobId: j.jobId, window: w.window }, 0);
        n++;
      }
    }
    const weekly = j.windows.get("weekly");
    if (age >= 7 * DAY && j.windows.has("7d") && (!weekly || now - weekly.getTime() >= 7 * DAY - 60 * 60_000)) {
      await e.queue.metrics({ workspaceId, jobId: j.jobId, window: "weekly" }, 0);
      n++;
    }
  }
  return n;
}

export type SweepResult = { workspaces: number; accountDays: number; windows: number; rebuilt: number };

/** The daily `metrics:weekly` job (jobs.md §3). One workspace failing never stops the others. */
export async function metricsSweep(e: Engine): Promise<SweepResult> {
  const ids = await withSystem(e.db, (s) => systemRepo.workspacesWithAccounts(s));
  const r: SweepResult = { workspaces: ids.length, accountDays: 0, windows: 0, rebuilt: 0 };
  for (const id of ids) {
    try {
      r.accountDays += await collectAccountDays(e, id);
      r.windows += await queueMissingWindows(e, id);
      await rebuildAnalytics(e, id);
      r.rebuilt++;
    } catch (err) {
      e.log.error({ err, workspaceId: id }, "analytics: daily sweep failed for a workspace");
    }
  }
  return r;
}

/* ---------- what the pages, the PDF and Telegram read (B10) ---------- */

export type AnalyticsPlace = { region: WorkspaceRegion; fmt: RegionFmt; now: Date; today: string; days: DayRollup[]; markers: { day: string; label: string }[]; updatedAt: string };

/** The day rollups and chart markers of the last ROLLUP_DAYS, with the workspace's region and formatters. */
export async function analyticsPlace(s: ScopedTx, now: Date): Promise<AnalyticsPlace> {
  const region = await regionOf(s);
  const nowWall = instantToWallTime(now, region.timezone);
  const today = nowWall.slice(0, 10);
  const from = addDays(today, -ROLLUP_DAYS);
  const days = await analyticsRepo.rollups(s, "day", from);
  const markers = await analyticsRepo.campaignStarts(s, from);
  return { region, fmt: regionFmt(region, nowWall), now, today, days, markers, updatedAt: nowWall };
}

export function resultsFor(p: AnalyticsPlace, period: Period, platforms?: readonly string[]): PeriodResults {
  return periodResults({ period, today: p.today, weekStart: p.region.weekStart, days: p.days, platforms, markers: p.markers, updatedAt: p.updatedAt });
}

/** The weekly report: the last 7 full days (today has no numbers yet) against the 7 before, the best post, what was
 *  learned in those days (insights made in them, not undone) and what is planned. */
export async function weeklyReportFor(s: ScopedTx, p: AnalyticsPlace): Promise<{ report: WeeklyReport; week: PeriodResults }> {
  const end = addDays(p.today, -1);
  const week = resultsFor({ ...p, today: end }, 7);
  const since = wallTimeToInstant(`${addDays(end, -6)}T00:00`, p.region.timezone);
  const until = wallTimeToInstant(`${p.today}T00:00`, p.region.timezone);
  const posts = (await metricPosts(s, since, p.region.timezone)).filter((x) => x.measured && x.reach > 0 && x.day <= end);
  const best = posts.sort((a, b) => b.engagementRate - a.engagementRate)[0];
  const failed = (await postsRepo.list(s, { statuses: ["failed"], from: since, to: until })).length;
  const upcoming = (await postsRepo.list(s, { statuses: ["draft", "review", "approved", "scheduled"], from: p.now, to: new Date(p.now.getTime() + 7 * DAY) })).length;
  // (A6 fix) Only what was learned in the report's own week: an older insight (or a demo one from months ago) isn't
  // news, and a workspace whose first week isn't over has learned nothing yet.
  const insightRow = (await analyticsRepo.listInsights(s)).find((i) => !i.undone && i.createdAt >= since && i.createdAt < until) ?? null;
  const learned = insightRow?.title ?? null;
  // (A9) what it means: the AI's explanation while it still explains this insight, else code's own
  const why = insightRow ? insightExplanation(insightRow).text : null;
  // (A9) a lesson learned in those days (active), and the week's experiments: last week's result, the coming one
  const lesson = (await learningRepo.listLessons(s)).find((l) => !l.undone && l.updatedAt >= since && l.updatedAt < until)?.text ?? null;
  const expOf = (r: { plan: unknown }) => ((r.plan as { experiment?: PlanExperiment | null } | null)?.experiment ?? null);
  const average = posts.length ? posts.reduce((n, x) => n + x.engagementRate, 0) / posts.length : 0;
  const experiments: string[] = [];
  const done = (await postsRepo.list(s, { statuses: ["published"], from: since, to: until })).find((r) => expOf(r));
  if (done) {
    const mine = posts.filter((x) => x.postId === done.id);
    const result = mine.length ? { engagementRate: mine.reduce((n, x) => n + x.engagementRate, 0) / mine.length, average } : null;
    experiments.push(experimentLine({ what: expOf(done)!.what, title: done.title, result }, p.fmt));
  }
  const next = (await postsRepo.list(s, { from: p.now, to: new Date(p.now.getTime() + 7 * DAY) })).find((r) => expOf(r) && r.status !== "rejected" && r.status !== "failed");
  if (next) experiments.push(experimentLine({ what: expOf(next)!.what, title: next.title, upcoming: true }, p.fmt));
  const range = `${p.fmt.date(addDays(end, -6), { day: "numeric", month: "short" })} – ${p.fmt.date(end, { day: "numeric", month: "short" })}`;
  const report = weeklyReport({
    title: `Your week (${range})`,
    week,
    failed,
    best: best ? { title: best.title, engagementRate: best.engagementRate } : null,
    learned: learned ? learned.charAt(0).toLowerCase() + learned.slice(1) : null,
    why,
    lesson,
    experiments,
    upcoming,
    fmt: p.fmt,
  });
  return { report, week };
}

/** (A9) An insight's explanation for the page and the report: the stored one while it still explains this insight's
 *  title and evidence and passes code's check, else code's own. */
export function insightExplanation(r: { label: string; title: string; evidence: string; change: string; source: unknown; explanation: unknown }): { text: string; by: "ai" | "rules" } {
  const e = r.explanation as { text?: string; by?: string; title?: string; evidence?: string } | null;
  const key = (r.source as { key?: string } | null)?.key;
  if (e?.text && e.title === r.title && e.evidence === r.evidence && !explanationProblem(e.text, r)) return { text: e.text, by: e.by === "ai" ? "ai" : "rules" };
  return { text: ruleExplanation({ label: r.label as ResearchLabel, ...(key ? { key } : {}) }), by: "rules" };
}
