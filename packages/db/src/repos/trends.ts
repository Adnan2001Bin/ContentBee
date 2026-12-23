/* (R1) Trend reading: the workspace's settings (on/off, picks, the planner's "not before", stops per platform and the
   owner's Resume) and the platform signals the browser read. Pages read per day and the last read of each page come
   from the browser jobs themselves (kind `readTrends`), so nothing is counted twice.
   (R2) The same settings row says whether the business's own insights are read (`insightsOn`); both kinds of reading
   share one job at a time, the planner's gap, the daily page budget per platform and the stops. */
import { and, asc, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { browserDeviceLinks, browserJobs, trendSettings, trendSignals, workspaces } from "../schema";
import type { ScopedTx, SystemTx } from "../scope";
import { checkPicks, pendingTargets, signalGroups, trendTargets, type SignalGroup, type TrendSignalRow } from "@contentbee/shared/rules/trends";

export type SettingsRow = typeof trendSettings.$inferSelect;
export type SignalRow = typeof trendSignals.$inferSelect;
export type Picks = { competitors: { platform: string; handle: string }[]; hashtags: string[] };
export type Stop = { code: string; at: string; message: string };
export type Settings = { on: boolean; insightsOn: boolean; picks: Picks; nextAt: Date | null; stops: Record<string, Stop>; resumed: Record<string, string>; updatedAt: Date | null };

const EMPTY: Settings = { on: false, insightsOn: false, picks: { competitors: [], hashtags: [] }, nextAt: null, stops: {}, resumed: {}, updatedAt: null };
/** (R2) The browser jobs that read pages at a human pace (they share the budget, the gap and one-at-a-time). */
export const READ_KINDS = ["readTrends", "readInsights"] as const;

function toSettings(r: SettingsRow | undefined): Settings {
  if (!r) return { ...EMPTY, picks: { competitors: [], hashtags: [] }, stops: {}, resumed: {} };
  const p = (r.picks ?? {}) as Partial<Picks>;
  return { on: r.on, insightsOn: r.insightsOn, picks: { competitors: p.competitors ?? [], hashtags: p.hashtags ?? [] }, nextAt: r.nextAt, stops: (r.stops ?? {}) as Record<string, Stop>, resumed: (r.resumed ?? {}) as Record<string, string>, updatedAt: r.updatedAt };
}

export async function settings(s: ScopedTx): Promise<Settings> {
  const [r] = await s.tx.select().from(trendSettings).where(eq(trendSettings.workspaceId, s.workspaceId));
  return toSettings(r);
}

/** Saves part of the settings (a row is made the first time). */
export async function save(s: ScopedTx, patch: Partial<{ on: boolean; insightsOn: boolean; picks: Picks; nextAt: Date | null; stops: Record<string, Stop>; resumed: Record<string, string> }>): Promise<Settings> {
  const [r] = await s.tx
    .insert(trendSettings)
    .values({ workspaceId: s.workspaceId, ...patch })
    .onConflictDoUpdate({ target: trendSettings.workspaceId, set: { ...patch, updatedAt: new Date() } })
    .returning();
  return toSettings(r);
}

/** Stops reading on one platform (kept until the owner resumes). Returns false when it was already stopped. */
export async function stop(s: ScopedTx, platform: string, st: Stop): Promise<boolean> {
  const cur = await settings(s);
  if (cur.stops[platform]) return false;
  await save(s, { stops: { ...cur.stops, [platform]: st } });
  return true;
}

/** The owner's Resume: the stop is lifted and the time is kept (the extension's own stop holds until a job says the
 *  owner resumed after it). */
export async function resume(s: ScopedTx, platform: string, at: Date): Promise<Settings> {
  const cur = await settings(s);
  const { [platform]: _gone, ...stops } = cur.stops;
  return save(s, { stops, resumed: { ...cur.resumed, [platform]: at.toISOString() } });
}

export type NewSignal = Omit<SignalRow, "id" | "workspaceId">;
export async function addSignals(s: ScopedTx, rows: NewSignal[]): Promise<number> {
  if (!rows.length) return 0;
  await s.tx.insert(trendSignals).values(rows.map((r) => ({ ...r, id: uuidv7(), workspaceId: s.workspaceId })));
  return rows.length;
}

/** Signals read since a time, newest first. */
export function signalsSince(s: ScopedTx, since: Date, limit = 300): Promise<SignalRow[]> {
  return s.tx.select().from(trendSignals).where(and(eq(trendSignals.workspaceId, s.workspaceId), gte(trendSignals.readAt, since))).orderBy(desc(trendSignals.readAt), asc(trendSignals.id)).limit(limit);
}

/** Old signals go (they are a week's picture, not a history). */
export async function pruneSignals(s: ScopedTx, before: Date): Promise<number> {
  const rows = await s.tx.delete(trendSignals).where(and(eq(trendSignals.workspaceId, s.workspaceId), lt(trendSignals.readAt, before))).returning({ id: trendSignals.id });
  return rows.length;
}

/** When each page was last read (a finished `readTrends` job, even one that found no posts): key platform:kind:value. */
export async function lastReads(s: ScopedTx): Promise<Map<string, Date>> {
  const rows = await s.tx
    .select({
      platform: browserJobs.platform,
      kind: sql<string>`${browserJobs.body}->'target'->>'kind'`,
      value: sql<string>`lower(${browserJobs.body}->'target'->>'value')`,
      at: sql<Date>`max(${browserJobs.finishedAt})`.mapWith((v: string | Date) => new Date(v)),
    })
    .from(browserJobs)
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.kind, "readTrends"), eq(browserJobs.state, "done")))
    .groupBy(browserJobs.platform, sql`${browserJobs.body}->'target'->>'kind'`, sql`lower(${browserJobs.body}->'target'->>'value')`);
  return new Map(rows.map((r) => [`${r.platform}:${r.kind}:${r.value}`, r.at]));
}

/** Reading pages (trends and, R2, insights: one budget) read since a time, per platform. A finished job counts the pages
 *  it reported; one a browser took that stopped or is still running counts its full allowance (never under-counted). */
export async function pagesSince(s: ScopedTx, since: Date): Promise<Record<string, number>> {
  const rows = await s.tx
    .select({
      platform: browserJobs.platform,
      // (R2 fix) a read the browser refused for its daily cap opened no page: it counts nothing
      pages: sql<number>`coalesce(sum(case when ${browserJobs.state} = 'done' then coalesce((${browserJobs.result}->>'pages')::int, 0) when ${browserJobs.state} = 'failed' and ${browserJobs.errorCode} = 'daily_cap' then 0 else coalesce((${browserJobs.body}->>'maxPages')::int, 0) end), 0)::int`,
    })
    .from(browserJobs)
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), inArray(browserJobs.kind, [...READ_KINDS]), gte(browserJobs.createdAt, since), or(eq(browserJobs.state, "done"), eq(browserJobs.state, "sent"), and(eq(browserJobs.state, "failed"), sql`${browserJobs.sentAt} is not null`))))
    .groupBy(browserJobs.platform);
  return Object.fromEntries(rows.map((r) => [r.platform ?? "", r.pages]));
}

/** A reading job (trends or, R2, insights) waiting for a browser or being read now (one at a time per workspace). */
export async function openJob(s: ScopedTx): Promise<boolean> {
  const [r] = await s.tx
    .select({ id: browserJobs.id })
    .from(browserJobs)
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), inArray(browserJobs.kind, [...READ_KINDS]), inArray(browserJobs.state, ["pending", "sent"])))
    .limit(1);
  return !!r;
}

/** The latest trend jobs (Settings). */
export function recentJobs(s: ScopedTx, limit = 8) {
  return s.tx
    .select()
    .from(browserJobs)
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.kind, "readTrends")))
    .orderBy(desc(browserJobs.createdAt))
    .limit(limit);
}

/** Pending reading jobs are withdrawn (reading turned off, a stop): they never reach a browser. `kinds`: which kinds
 *  (default: trend reads; a stop withdraws both). */
export async function cancelPending(s: ScopedTx, now: Date, platform?: string, kinds: readonly string[] = ["readTrends"]): Promise<number> {
  const rows = await s.tx
    .update(browserJobs)
    .set({ state: "cancelled", finishedAt: now })
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), inArray(browserJobs.kind, [...kinds]), eq(browserJobs.state, "pending"), ...(platform ? [eq(browserJobs.platform, platform)] : [])))
    .returning({ id: browserJobs.id });
  return rows.length;
}

/** The latest read of each page within the rolling week, as research and the Research page use it (a page read twice
 *  keeps only its newest read). */
export async function weekSignals(s: ScopedTx, now: Date): Promise<{ rows: TrendSignalRow[]; groups: SignalGroup[] }> {
  const raw = await signalsSince(s, new Date(now.getTime() - 7 * 24 * 3600_000), 400);
  const newest = new Map<string, string>();
  for (const r of raw) {
    const k = `${r.platform}:${r.kind}:${r.target}`;
    if (!newest.has(k)) newest.set(k, r.jobId ?? r.id);
  }
  const rows: TrendSignalRow[] = raw
    .filter((r) => newest.get(`${r.platform}:${r.kind}:${r.target}`) === (r.jobId ?? r.id))
    .map((r) => ({ id: r.id, platform: r.platform, kind: r.kind as TrendSignalRow["kind"], target: r.target, url: r.url, format: r.format, likes: r.likes, comments: r.comments, views: r.views, snippet: r.snippet, hook: r.hook, hashtags: r.hashtags, sound: r.sound, readAt: r.readAt.toISOString() }));
  return { rows, groups: signalGroups(rows) };
}

/** (R0 → R1 catch-up) Whether reading is on and how many pages are still due this week (stopped platforms aside). */
export async function pendingReads(s: ScopedTx, now: Date): Promise<{ on: boolean; pending: number }> {
  const st = await settings(s);
  if (!st.on) return { on: false, pending: 0 };
  const reads = await lastReads(s);
  const targets = trendTargets(checkPicks(st.picks).picks).map((t) => ({ ...t, lastReadAt: reads.get(t.key)?.getTime() ?? null }));
  return { on: true, pending: pendingTargets(targets, now.getTime(), Object.keys(st.stops)) };
}

/* ---------- system side ---------- */

/** Active workspaces with trend reading or (R2) insights reading on and at least one paired browser (ids only; the
 *  planning runs inside each). */
export function readingWorkspaces(s: SystemTx, limit = 500): Promise<{ workspaceId: string }[]> {
  return s.tx
    .select({ workspaceId: trendSettings.workspaceId })
    .from(trendSettings)
    .innerJoin(workspaces, eq(workspaces.id, trendSettings.workspaceId))
    .where(
      and(
        or(eq(trendSettings.on, true), eq(trendSettings.insightsOn, true)),
        eq(workspaces.status, "active"),
        sql`exists (select 1 from ${browserDeviceLinks} l where l.workspace_id = ${trendSettings.workspaceId} and l.revoked_at is null)`,
      ),
    )
    .orderBy(asc(trendSettings.workspaceId))
    .limit(limit);
}
