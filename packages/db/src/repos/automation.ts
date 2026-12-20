/* Autopilot rules (one row per workspace), the video project of a post, and the best-time grids used for planning. */
import { and, eq, inArray, sql } from "drizzle-orm";
import { automationRules, bestTimeGrid, videoProjects } from "../schema";
import type { ScopedTx } from "../scope";

export type RulesRow = typeof automationRules.$inferSelect;
export type RulesPatch = Partial<Omit<typeof automationRules.$inferInsert, "workspaceId" | "updatedAt">>;
export type VideoRow = typeof videoProjects.$inferSelect;
export type VideoPatch = Partial<Omit<typeof videoProjects.$inferInsert, "workspaceId" | "postId" | "updatedAt">>;

export async function rules(s: ScopedTx): Promise<RulesRow | null> {
  const [r] = await s.tx.select().from(automationRules).where(eq(automationRules.workspaceId, s.workspaceId));
  return r ?? null;
}

/** Holds the workspace's rules until the transaction ends, so two changes that read, merge and write the rules can't
 *  overwrite each other (a quick topic + score change from the page lost the topic). An advisory lock, because the
 *  row may not exist yet (no row = the recommended rules). */
export async function lockRules(s: ScopedTx): Promise<void> {
  await s.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"automation_rules:" + s.workspaceId}, 0))`);
}

export async function upsertRules(s: ScopedTx, patch: RulesPatch): Promise<RulesRow> {
  const [r] = await s.tx
    .insert(automationRules)
    .values({ ...patch, workspaceId: s.workspaceId })
    .onConflictDoUpdate({ target: automationRules.workspaceId, set: { ...patch, updatedAt: new Date() } })
    .returning();
  return r;
}

export async function video(s: ScopedTx, postId: string): Promise<VideoRow | null> {
  const [r] = await s.tx.select().from(videoProjects).where(and(eq(videoProjects.workspaceId, s.workspaceId), eq(videoProjects.postId, postId)));
  return r ?? null;
}

/** (A8) The video projects of these posts (post id → row). */
export async function videos(s: ScopedTx, postIds: string[]): Promise<Map<string, VideoRow>> {
  const out = new Map<string, VideoRow>();
  if (!postIds.length) return out;
  const rows = await s.tx.select().from(videoProjects).where(and(eq(videoProjects.workspaceId, s.workspaceId), inArray(videoProjects.postId, postIds)));
  for (const r of rows) out.set(r.postId, r);
  return out;
}

export async function upsertVideo(s: ScopedTx, postId: string, patch: VideoPatch): Promise<VideoRow> {
  const [r] = await s.tx
    .insert(videoProjects)
    .values({ ...patch, workspaceId: s.workspaceId, postId })
    .onConflictDoUpdate({ target: [videoProjects.workspaceId, videoProjects.postId], set: { ...patch, updatedAt: new Date() } })
    .returning();
  return r;
}

/** Best-time scores per platform: [Mon..Sun][0..23]. */
export async function bestTimes(s: ScopedTx): Promise<Record<string, number[][]>> {
  const rows = await s.tx.select().from(bestTimeGrid).where(eq(bestTimeGrid.workspaceId, s.workspaceId));
  const out: Record<string, number[][]> = {};
  for (const r of rows) {
    const g = (out[r.platform] ??= Array.from({ length: 7 }, () => Array<number>(24).fill(0)));
    if (r.dow >= 0 && r.dow < 7 && r.hour >= 0 && r.hour < 24) g[r.dow][r.hour] = r.score;
  }
  return out;
}

/** (A8 fix) The workspace's last finished videos, newest first: the scenes and the music each used, so the next video
 *  takes other ones (no same scene or track twice in a row per workspace). */
export async function recentVideos(s: ScopedTx, limit = 6, exceptPostId?: string): Promise<{ postId: string; template: string; sceneIds: string[]; track: string | null; look: string | null; family: string | null; presentation: string | null }[]> {
  const rows = await s.tx
    .select({ postId: videoProjects.postId, template: videoProjects.template, info: videoProjects.info })
    .from(videoProjects)
    .where(and(eq(videoProjects.workspaceId, s.workspaceId), sql`${videoProjects.info}->'output' is not null`, sql`jsonb_typeof(${videoProjects.info}->'output') = 'object'`, exceptPostId ? sql`${videoProjects.postId} <> ${exceptPostId}` : undefined))
    .orderBy(sql`${videoProjects.updatedAt} desc`)
    .limit(limit);
  return rows.map((r) => {
    const out = ((r.info ?? {}) as { output?: { sceneIds?: unknown; trackId?: unknown; look?: { id?: unknown; family?: unknown; presentation?: { type?: unknown } | null } | null } }).output ?? {};
    // (A8.5) the look the video had (code-drawn backgrounds): the workspace's next video avoids the same look back to back
    const look = out.look && typeof out.look === "object" ? out.look : null;
    return { postId: r.postId, template: r.template, sceneIds: Array.isArray(out.sceneIds) ? out.sceneIds.filter((x): x is string => typeof x === "string") : [], track: typeof out.trackId === "string" ? out.trackId : null, look: typeof look?.id === "string" ? look.id : null, family: typeof look?.family === "string" ? look.family : null, presentation: typeof look?.presentation?.type === "string" ? look.presentation.type : null };
  });
}
