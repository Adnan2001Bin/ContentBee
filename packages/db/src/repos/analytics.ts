/* Analytics (B10; data-model.md §3.8): the published posts with their latest metrics, the account's daily numbers,
   the day and week rollups the pages read, the best-time grid and the insights. The worker rebuilds rollups, grid and
   rule insights from the raw rows (rebuild is idempotent); the API only reads them. */
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { accountMetricsDaily, analyticsRollups, bestTimeGrid, campaigns, insights, postMetrics, posts, publishJobs } from "../schema";
import type { ScopedTx } from "../scope";

export type InsightRow = typeof insights.$inferSelect;
export type RollupRow = typeof analyticsRollups.$inferSelect;
export type AccountDayRow = typeof accountMetricsDaily.$inferSelect;

/** A published job since `since`, with its post and its newest metrics (null = none collected yet). */
export type PublishedWithMetrics = {
  jobId: string;
  postId: string;
  title: string;
  format: string;
  pillar: string;
  platform: string;
  publishedAt: Date;
  metrics: { reach: number; likes: number; comments: number; saves: number; shares: number; clicks: number; engagementRate: number; window: string } | null;
};

export async function publishedSince(s: ScopedTx, since: Date): Promise<PublishedWithMetrics[]> {
  const jobs = await s.tx
    .select({ jobId: publishJobs.id, postId: publishJobs.postId, platform: publishJobs.platform, finishedAt: publishJobs.finishedAt, updatedAt: publishJobs.updatedAt, title: posts.title, format: posts.format, pillar: posts.pillar })
    .from(publishJobs)
    .innerJoin(posts, and(eq(posts.workspaceId, publishJobs.workspaceId), eq(posts.id, publishJobs.postId)))
    .where(and(eq(publishJobs.workspaceId, s.workspaceId), eq(publishJobs.state, "published"), isNull(posts.deletedAt), gte(sql`coalesce(${publishJobs.finishedAt}, ${publishJobs.updatedAt})`, since)));
  if (!jobs.length) return [];
  const latest = await s.tx
    .selectDistinctOn([postMetrics.jobId])
    .from(postMetrics)
    .where(and(eq(postMetrics.workspaceId, s.workspaceId), inArray(postMetrics.jobId, jobs.map((j) => j.jobId))))
    .orderBy(postMetrics.jobId, sql`${postMetrics.takenAt} desc`, sql`${postMetrics.id} desc`);
  const byJob = new Map(latest.map((m) => [m.jobId, m]));
  return jobs.map((j) => {
    const m = byJob.get(j.jobId);
    return {
      jobId: j.jobId,
      postId: j.postId,
      title: j.title,
      format: j.format,
      pillar: j.pillar,
      platform: j.platform,
      publishedAt: j.finishedAt ?? j.updatedAt,
      metrics: m ? { reach: m.reach, likes: m.likes, comments: m.comments, saves: m.saves, shares: m.shares, clicks: m.clicks, engagementRate: Number(m.engagementRate), window: m.window } : null,
    };
  });
}

/* ---------- account days ---------- */

export function accountDays(s: ScopedTx, fromDay: string): Promise<AccountDayRow[]> {
  return s.tx.select().from(accountMetricsDaily).where(and(eq(accountMetricsDaily.workspaceId, s.workspaceId), gte(accountMetricsDaily.day, fromDay))).orderBy(asc(accountMetricsDaily.day));
}

/** One day of one platform's account numbers; a later read of the same day replaces it (platforms revise for ~48 h). */
export async function upsertAccountDay(s: ScopedTx, r: { platform: string; day: string; followers: number; reach: number; engagement: number; linkClicks: number }): Promise<void> {
  const row = { workspaceId: s.workspaceId, ...r };
  await s.tx
    .insert(accountMetricsDaily)
    .values(row)
    .onConflictDoUpdate({ target: [accountMetricsDaily.workspaceId, accountMetricsDaily.platform, accountMetricsDaily.day], set: { followers: r.followers, reach: r.reach, engagement: r.engagement, linkClicks: r.linkClicks } });
}

/* ---------- rollups ---------- */

export type RollupInput = { platform: string; day: string; reach: number; engagementRate: number; linkClicks: number; followersGained: number; postsPublished: number };

/** Replaces one grain's rows from `fromDay` on with freshly computed ones. */
export async function replaceRollups(s: ScopedTx, grain: "day" | "week", fromDay: string, rows: readonly RollupInput[]): Promise<void> {
  await s.tx.delete(analyticsRollups).where(and(eq(analyticsRollups.workspaceId, s.workspaceId), eq(analyticsRollups.grain, grain), gte(analyticsRollups.periodStart, fromDay)));
  const keep = rows.filter((r) => r.day >= fromDay);
  if (!keep.length) return;
  await s.tx.insert(analyticsRollups).values(
    keep.map((r) => ({ workspaceId: s.workspaceId, platform: r.platform, grain, periodStart: r.day, reach: r.reach, engagementRate: r.engagementRate, linkClicks: r.linkClicks, followersGained: r.followersGained, postsPublished: r.postsPublished })),
  );
}

export async function rollups(s: ScopedTx, grain: "day" | "week", fromDay: string): Promise<RollupInput[]> {
  const rows = await s.tx
    .select()
    .from(analyticsRollups)
    .where(and(eq(analyticsRollups.workspaceId, s.workspaceId), eq(analyticsRollups.grain, grain), gte(analyticsRollups.periodStart, fromDay)))
    .orderBy(asc(analyticsRollups.periodStart), asc(analyticsRollups.platform));
  return rows.map((r) => ({ platform: r.platform, day: r.periodStart, reach: r.reach, engagementRate: Number(r.engagementRate), linkClicks: r.linkClicks, followersGained: r.followersGained, postsPublished: r.postsPublished }));
}

/* ---------- best time ---------- */

/** Replaces the grid of each platform given (platforms without enough posts keep their old grid, if any). */
export async function replaceBestTime(s: ScopedTx, grids: Record<string, number[][]>, at: Date): Promise<void> {
  const platforms = Object.keys(grids);
  if (!platforms.length) return;
  await s.tx.delete(bestTimeGrid).where(and(eq(bestTimeGrid.workspaceId, s.workspaceId), inArray(bestTimeGrid.platform, platforms)));
  await s.tx.insert(bestTimeGrid).values(
    Object.entries(grids).flatMap(([platform, days]) => days.flatMap((hours, dow) => hours.map((score, hour) => ({ workspaceId: s.workspaceId, platform, dow, hour, score: Math.max(0, Math.min(100, Math.round(score))), computedAt: at })))),
  );
}

/* ---------- insights ---------- */

export function listInsights(s: ScopedTx): Promise<InsightRow[]> {
  return s.tx.select().from(insights).where(eq(insights.workspaceId, s.workspaceId)).orderBy(asc(insights.position), asc(insights.createdAt));
}

/** (A9) Saves an insight's explanation (with the title and evidence it explains, so a changed insight is explained
 *  again). */
export async function setInsightExplanation(s: ScopedTx, id: string, explanation: Record<string, unknown> | null): Promise<void> {
  await s.tx.update(insights).set({ explanation }).where(and(eq(insights.workspaceId, s.workspaceId), eq(insights.id, id)));
}

export async function setInsightUndone(s: ScopedTx, id: string, undone: boolean): Promise<InsightRow | null> {
  const [r] = await s.tx.update(insights).set({ undone }).where(and(eq(insights.workspaceId, s.workspaceId), eq(insights.id, id))).returning();
  return r ?? null;
}

/** The rule-based insights (source `{ kind: "rules", key }`) are replaced as a set; an owner's Undo on the same key
 *  stays. Other insights (seeded, or from the learning agent later) are left alone and come first. */
export async function replaceRuleInsights(s: ScopedTx, list: readonly { key: string; label: string; title: string; evidence: string; change: string }[], at: Date): Promise<void> {
  const old = await s.tx.select().from(insights).where(and(eq(insights.workspaceId, s.workspaceId), sql`${insights.source}->>'kind' = 'rules'`));
  const undone = new Map(old.map((r) => [(r.source as { key?: string }).key ?? "", r]));
  const others = await s.tx.select({ n: sql<number>`count(*)::int` }).from(insights).where(and(eq(insights.workspaceId, s.workspaceId), sql`coalesce(${insights.source}->>'kind', '') <> 'rules'`));
  await s.tx.delete(insights).where(and(eq(insights.workspaceId, s.workspaceId), sql`${insights.source}->>'kind' = 'rules'`));
  if (!list.length) return;
  const base = others[0]?.n ?? 0;
  await s.tx.insert(insights).values(
    list.map((x, i) => {
      const prev = undone.get(x.key);
      // (A9) the explanation stays while what it explains (title and evidence) is the same
      const exp = prev?.explanation as { title?: string; evidence?: string } | null | undefined;
      const explanation = exp && exp.title === x.title && exp.evidence === x.evidence ? prev!.explanation : null;
      return { id: prev?.id ?? uuidv7(), workspaceId: s.workspaceId, position: base + i, label: x.label, title: x.title, evidence: x.evidence, change: x.change, undone: prev?.undone ?? false, source: { kind: "rules", key: x.key }, explanation, createdAt: prev?.createdAt ?? at };
    }),
  );
}

/* ---------- chart markers ---------- */

/** Campaign starts since a day (drawn on the reach chart). */
export function campaignStarts(s: ScopedTx, fromDay: string): Promise<{ day: string; label: string }[]> {
  return s.tx.select({ day: campaigns.startDate, label: campaigns.name }).from(campaigns).where(and(eq(campaigns.workspaceId, s.workspaceId), gte(campaigns.startDate, fromDay))).orderBy(asc(campaigns.startDate));
}

/** Published jobs since `since` with the metric windows they already have (the daily sweep re-creates missing ones
 *  and asks again weekly). */
export async function jobWindows(s: ScopedTx, since: Date): Promise<{ jobId: string; publishedAt: Date; windows: Map<string, Date>; route: string }[]> {
  const jobs = await s.tx
    .select({ jobId: publishJobs.id, route: sql<string>`coalesce(${publishJobs.checkpoint}->>'route', 'api')`, publishedAt: sql<Date>`coalesce(${publishJobs.finishedAt}, ${publishJobs.updatedAt})`.mapWith(publishJobs.updatedAt) })
    .from(publishJobs)
    .where(and(eq(publishJobs.workspaceId, s.workspaceId), eq(publishJobs.state, "published"), gte(sql`coalesce(${publishJobs.finishedAt}, ${publishJobs.updatedAt})`, since)));
  if (!jobs.length) return [];
  const rows = await s.tx
    .select({ jobId: postMetrics.jobId, window: postMetrics.window, takenAt: postMetrics.takenAt })
    .from(postMetrics)
    .where(and(eq(postMetrics.workspaceId, s.workspaceId), inArray(postMetrics.jobId, jobs.map((j) => j.jobId))));
  const byJob = new Map<string, Map<string, Date>>();
  for (const r of rows) (byJob.get(r.jobId) ?? byJob.set(r.jobId, new Map()).get(r.jobId)!).set(r.window, r.takenAt);
  return jobs.map((j) => ({ jobId: j.jobId, publishedAt: j.publishedAt, route: j.route, windows: byJob.get(j.jobId) ?? new Map() }));
}
