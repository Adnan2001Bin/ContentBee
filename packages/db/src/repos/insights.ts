/* (R2) The business's own insights, read in its browser: one snapshot per read (aggregate numbers only), and when each
   platform's insights were last tried (from the browser jobs themselves, kind `readInsights`, so nothing is counted
   twice). Whether reading is on lives in trend_settings (`insightsOn`, repos/trends.ts). */
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { accountInsights, browserJobs } from "../schema";
import type { ScopedTx } from "../scope";

export type InsightRow = typeof accountInsights.$inferSelect;
export type NewInsight = Omit<InsightRow, "id" | "workspaceId" | "source"> & { source?: string };

export async function add(s: ScopedTx, r: NewInsight): Promise<InsightRow> {
  const [row] = await s.tx.insert(accountInsights).values({ ...r, id: uuidv7(), workspaceId: s.workspaceId }).returning();
  return row;
}

/** The newest snapshot of each platform. */
export async function latest(s: ScopedTx): Promise<InsightRow[]> {
  return s.tx
    .selectDistinctOn([accountInsights.platform])
    .from(accountInsights)
    .where(eq(accountInsights.workspaceId, s.workspaceId))
    .orderBy(accountInsights.platform, desc(accountInsights.readAt), desc(accountInsights.id));
}

/** Snapshots since a time, oldest first (the followers trend). */
export function since(s: ScopedTx, from: Date, limit = 400): Promise<InsightRow[]> {
  return s.tx.select().from(accountInsights).where(and(eq(accountInsights.workspaceId, s.workspaceId), gte(accountInsights.readAt, from))).orderBy(asc(accountInsights.readAt), asc(accountInsights.id)).limit(limit);
}

/** Old snapshots go. */
export async function prune(s: ScopedTx, before: Date): Promise<number> {
  const rows = await s.tx.delete(accountInsights).where(and(eq(accountInsights.workspaceId, s.workspaceId), lt(accountInsights.readAt, before))).returning({ id: accountInsights.id });
  return rows.length;
}

/** When each platform's insights were last tried: a job a browser finished or that stopped after a browser took it
 *  (a failing page is never hammered), per platform. */
export async function lastAttempts(s: ScopedTx): Promise<Map<string, Date>> {
  const rows = await s.tx
    .select({ platform: browserJobs.platform, at: sql<Date>`max(coalesce(${browserJobs.finishedAt}, ${browserJobs.sentAt}))`.mapWith((v: string | Date) => new Date(v)) })
    .from(browserJobs)
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.kind, "readInsights"), inArray(browserJobs.state, ["done", "failed"]), sql`${browserJobs.sentAt} is not null`, sql`coalesce(${browserJobs.errorCode}, '') <> 'daily_cap'`))
    .groupBy(browserJobs.platform);
  return new Map(rows.filter((r) => r.platform).map((r) => [r.platform!, r.at]));
}

/* (R2 fix) A daily_cap refusal is no attempt (nothing was read): the account is read on the next budget day. */

/** The latest insights jobs per platform (Settings shows each one's state). */
export async function lastJobs(s: ScopedTx): Promise<Map<string, { state: string; errorCode: string | null; at: Date }>> {
  const rows = await s.tx
    .selectDistinctOn([browserJobs.platform], { platform: browserJobs.platform, state: browserJobs.state, errorCode: browserJobs.errorCode, at: sql<Date>`coalesce(${browserJobs.finishedAt}, ${browserJobs.createdAt})`.mapWith((v: string | Date) => new Date(v)) })
    .from(browserJobs)
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.kind, "readInsights")))
    .orderBy(browserJobs.platform, desc(browserJobs.createdAt));
  return new Map(rows.filter((r) => r.platform).map((r) => [r.platform!, { state: r.state, errorCode: r.errorCode, at: r.at }]));
}
