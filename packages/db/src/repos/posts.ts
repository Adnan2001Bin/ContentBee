/* Posts with their platform versions, media, quality runs, approvals and latest metrics. Delete is soft so the
   calendar can Undo. `version` is the optimistic lock the studio sends back (If-Match). */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { approvals, mediaAssets, postMedia, postMetrics, posts, postVersions, publishJobs, qualityRuns } from "../schema";
import type { ScopedTx } from "../scope";

export type PostRow = typeof posts.$inferSelect;
export type PostVersionRow = typeof postVersions.$inferSelect;
export type PostWithVersions = PostRow & { versions: PostVersionRow[] };
export type PostInput = Omit<typeof posts.$inferInsert, "id" | "workspaceId" | "createdAt" | "updatedAt" | "deletedAt" | "version">;
export type PostPatch = Partial<PostInput>;
export type VersionInput = { platform: string; captions: Record<string, string>; hashtags: string[]; ratio: string };
export type QualityRunRow = typeof qualityRuns.$inferSelect;
export type MetricsRow = typeof postMetrics.$inferSelect;

const mine = (s: ScopedTx, id: string) => and(eq(posts.workspaceId, s.workspaceId), eq(posts.id, id));

async function withVersions(s: ScopedTx, rows: PostRow[]): Promise<PostWithVersions[]> {
  if (rows.length === 0) return [];
  const versions = await s.tx
    .select()
    .from(postVersions)
    .where(and(eq(postVersions.workspaceId, s.workspaceId), inArray(postVersions.postId, rows.map((r) => r.id))))
    .orderBy(asc(postVersions.position));
  return rows.map((r) => ({ ...r, versions: versions.filter((v) => v.postId === r.id) }));
}

export type ListFilter = { from?: Date; to?: Date; statuses?: string[]; campaignId?: string; platform?: string };

/** Posts not deleted, by time; optionally scheduled in [from, to), with these statuses, in a campaign or on a platform. */
export async function list(s: ScopedTx, f: ListFilter = {}): Promise<PostWithVersions[]> {
  const conds = [eq(posts.workspaceId, s.workspaceId), isNull(posts.deletedAt)];
  if (f.from) conds.push(gte(posts.scheduledAt, f.from));
  if (f.to) conds.push(lt(posts.scheduledAt, f.to));
  if (f.statuses?.length) conds.push(inArray(posts.status, f.statuses));
  if (f.campaignId) conds.push(eq(posts.campaignId, f.campaignId));
  if (f.platform) {
    conds.push(
      sql`exists (select 1 from ${postVersions} v where v.workspace_id = ${posts.workspaceId} and v.post_id = ${posts.id} and v.platform = ${f.platform})`,
    );
  }
  const rows = await s.tx.select().from(posts).where(and(...conds)).orderBy(asc(posts.scheduledAt), asc(posts.id));
  return withVersions(s, rows);
}

/** Locks the post row until the transaction ends. The publishing engine takes it before reading a post's jobs to settle
 *  its status, so two jobs finishing at once can't each see the other still running (and leave the post publishing). */
export async function lock(s: ScopedTx, id: string): Promise<void> {
  await s.tx.select({ id: posts.id }).from(posts).where(and(eq(posts.workspaceId, s.workspaceId), eq(posts.id, id))).for("update");
}

export async function get(s: ScopedTx, id: string): Promise<PostWithVersions | null> {
  const rows = await s.tx.select().from(posts).where(and(mine(s, id), isNull(posts.deletedAt)));
  const [one] = await withVersions(s, rows);
  return one ?? null;
}

/** A removed post (for Undo). */
export async function getDeleted(s: ScopedTx, id: string): Promise<PostWithVersions | null> {
  const rows = await s.tx.select().from(posts).where(and(mine(s, id), isNotNull(posts.deletedAt)));
  const [one] = await withVersions(s, rows);
  return one ?? null;
}

export async function byIdempotencyKey(s: ScopedTx, key: string): Promise<PostWithVersions | null> {
  const rows = await s.tx.select().from(posts).where(and(eq(posts.workspaceId, s.workspaceId), eq(posts.idempotencyKey, key)));
  const [one] = await withVersions(s, rows);
  return one ?? null;
}

export async function create(s: ScopedTx, input: PostInput, versions: VersionInput[], id: string = uuidv7()): Promise<PostWithVersions> {
  await s.tx.insert(posts).values({ ...input, id, workspaceId: s.workspaceId });
  await setVersions(s, id, versions);
  return (await get(s, id))!;
}

/** Changes a post and counts its version up. With `expected`, only when the post is still at that version (else null). */
export async function update(s: ScopedTx, id: string, patch: PostPatch, expected?: number): Promise<PostRow | null> {
  const where = expected === undefined ? and(mine(s, id), isNull(posts.deletedAt)) : and(mine(s, id), isNull(posts.deletedAt), eq(posts.version, expected));
  const [row] = await s.tx
    .update(posts)
    .set({ ...patch, version: sql`${posts.version} + 1` })
    .where(where)
    .returning();
  return row ?? null;
}

/** (A3) The quality gate's score, which is derived from the words: it doesn't count as an edit (no version bump), so a
 *  review that finishes while someone edits doesn't make their tab stale. */
export async function setScore(s: ScopedTx, id: string, score: number | null): Promise<void> {
  await s.tx.update(posts).set({ score }).where(and(mine(s, id), isNull(posts.deletedAt)));
}

/** (R4) The post's plan with the reach playbook's choices the writer added (the hashtag mix and its reason): derived,
 *  like the score, so no version bump. */
export async function setPlan(s: ScopedTx, id: string, plan: unknown): Promise<void> {
  await s.tx.update(posts).set({ plan }).where(and(mine(s, id), isNull(posts.deletedAt)));
}

/** (A7) The engine's image: like the score, it doesn't count as an edit (no version bump), so an image that finishes
 *  while someone edits the caption doesn't make their tab stale. */
export async function setImage(s: ScopedTx, id: string, image: unknown): Promise<void> {
  await s.tx.update(posts).set({ image }).where(and(mine(s, id), isNull(posts.deletedAt)));
}

/** (A7 browser test) The scenes of the workspace's newest engine images (newest first), with each post's product, so a
 *  new image doesn't repeat a scene the product or the workspace just had. */
export async function recentImageScenes(s: ScopedTx, limit = 40): Promise<{ postId: string; productId: string | null; sceneId: string }[]> {
  const rows = await s.tx
    .select({ postId: posts.id, productId: posts.productId, sceneId: sql<string>`${posts.image}->'scene'->>'id'` })
    .from(posts)
    .where(and(eq(posts.workspaceId, s.workspaceId), isNull(posts.deletedAt), sql`${posts.image} is not null`, sql`coalesce(${posts.image}->'scene'->>'id', '') <> ''`))
    .orderBy(sql`${posts.image}->>'at' desc`)
    .limit(limit);
  return rows;
}

/** The stand-in's drawn background (AI off): like the image, not an edit. */
export async function setImageSeed(s: ScopedTx, id: string, imageSeed: number): Promise<void> {
  await s.tx.update(posts).set({ imageSeed }).where(and(mine(s, id), isNull(posts.deletedAt)));
}

/** The post's platforms are its version rows: replaces them all, in order (position 0 = the first version). */
export async function setVersions(s: ScopedTx, postId: string, versions: VersionInput[]): Promise<void> {
  await s.tx.delete(postVersions).where(and(eq(postVersions.workspaceId, s.workspaceId), eq(postVersions.postId, postId)));
  if (!versions.length) return;
  await s.tx
    .insert(postVersions)
    .values(versions.map((v, position) => ({ workspaceId: s.workspaceId, postId, platform: v.platform, position, captions: v.captions, hashtags: v.hashtags, ratio: v.ratio })));
}

export async function softDelete(s: ScopedTx, id: string, at: Date): Promise<boolean> {
  const rows = await s.tx.update(posts).set({ deletedAt: at }).where(and(mine(s, id), isNull(posts.deletedAt))).returning({ id: posts.id });
  return rows.length === 1;
}

export async function restore(s: ScopedTx, id: string): Promise<PostRow | null> {
  const [row] = await s.tx.update(posts).set({ deletedAt: null }).where(and(mine(s, id), isNotNull(posts.deletedAt))).returning();
  return row ?? null;
}

/** Sidebar badges. */
export async function counts(s: ScopedTx): Promise<{ waiting: number; failed: number; publishing: number }> {
  const [r] = await s.tx
    .select({
      // The same definition as the approvals page (shared waitingForApproval): in review, no changes asked for.
      waiting: sql<number>`count(*) filter (where ${posts.status} = 'review' and not ${posts.changesRequested})::int`,
      failed: sql<number>`count(*) filter (where ${posts.status} in ('failed', 'reconnect'))::int`,
      publishing: sql<number>`count(*) filter (where ${posts.status} = 'publishing')::int`,
    })
    .from(posts)
    .where(and(eq(posts.workspaceId, s.workspaceId), isNull(posts.deletedAt)));
  return r;
}

/* ---------- media on posts ---------- */

/** The photos picked in the studio, per post, in order (files that were removed are left out). */
export async function media(s: ScopedTx, postIds: string[]): Promise<Map<string, (typeof mediaAssets.$inferSelect)[]>> {
  const out = new Map<string, (typeof mediaAssets.$inferSelect)[]>();
  if (!postIds.length) return out;
  const rows = await s.tx
    .select({ postId: postMedia.postId, m: mediaAssets })
    .from(postMedia)
    .innerJoin(mediaAssets, and(eq(mediaAssets.workspaceId, postMedia.workspaceId), eq(mediaAssets.id, postMedia.mediaId)))
    .where(and(eq(postMedia.workspaceId, s.workspaceId), inArray(postMedia.postId, postIds), isNull(mediaAssets.deletedAt)))
    .orderBy(asc(postMedia.position));
  for (const r of rows) out.set(r.postId, [...(out.get(r.postId) ?? []), r.m]);
  return out;
}

/** Replaces the post's studio media (every platform). */
export async function setMedia(s: ScopedTx, postId: string, mediaIds: string[]): Promise<void> {
  await s.tx.delete(postMedia).where(and(eq(postMedia.workspaceId, s.workspaceId), eq(postMedia.postId, postId)));
  if (!mediaIds.length) return;
  await s.tx.insert(postMedia).values(mediaIds.map((mediaId, position) => ({ workspaceId: s.workspaceId, postId, mediaId, platform: "", position })));
}

/* ---------- quality, approvals, metrics ---------- */

/** The latest quality run of each post. */
export async function latestQuality(s: ScopedTx, postIds: string[]): Promise<Map<string, QualityRunRow>> {
  const out = new Map<string, QualityRunRow>();
  if (!postIds.length) return out;
  const rows = await s.tx
    .selectDistinctOn([qualityRuns.postId])
    .from(qualityRuns)
    .where(and(eq(qualityRuns.workspaceId, s.workspaceId), inArray(qualityRuns.postId, postIds)))
    .orderBy(qualityRuns.postId, desc(qualityRuns.ranAt), desc(qualityRuns.id));
  for (const r of rows) out.set(r.postId, r);
  return out;
}

export async function addQuality(s: ScopedTx, run: { postId: string; ranAt: Date; score: number | null; checks: unknown; blocking: boolean; needsPerson?: boolean; review?: unknown }, id: string = uuidv7()): Promise<void> {
  await s.tx.insert(qualityRuns).values({ ...run, id, workspaceId: s.workspaceId });
}

export async function addApproval(
  s: ScopedTx,
  a: { postId: string; memberId: string | null; action: string; via: string; reason?: string | null; at: Date },
  id: string = uuidv7(),
): Promise<void> {
  await s.tx.insert(approvals).values({ ...a, id, workspaceId: s.workspaceId });
}

/** The newest metrics row of each post (across its publish jobs). */
export async function latestMetrics(s: ScopedTx, postIds: string[]): Promise<Map<string, MetricsRow>> {
  const out = new Map<string, MetricsRow>();
  if (!postIds.length) return out;
  const rows = await s.tx
    .selectDistinctOn([publishJobs.postId], { postId: publishJobs.postId, m: postMetrics })
    .from(postMetrics)
    .innerJoin(publishJobs, and(eq(publishJobs.workspaceId, postMetrics.workspaceId), eq(publishJobs.id, postMetrics.jobId)))
    .where(and(eq(postMetrics.workspaceId, s.workspaceId), inArray(publishJobs.postId, postIds)))
    .orderBy(publishJobs.postId, desc(postMetrics.takenAt), desc(postMetrics.id));
  for (const r of rows) out.set(r.postId, r.m);
  return out;
}

/** Whether any publish job of the post has started (a picked-up post can't be unapproved). */
export async function hasActiveJob(s: ScopedTx, postId: string): Promise<boolean> {
  const rows = await s.tx
    .select({ id: publishJobs.id })
    .from(publishJobs)
    .where(and(eq(publishJobs.workspaceId, s.workspaceId), eq(publishJobs.postId, postId), inArray(publishJobs.state, ["publishing"])))
    .limit(1);
  return rows.length > 0;
}
