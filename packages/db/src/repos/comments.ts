/* (R4) The comment helper: comments on the workspace's OWN posts read in its browser, their suggested replies and what
   a person decided. A comment is stored once (the unique workspace + key); it moves new → suggested | flagged →
   approved → posting → replied | failed, or skipped. Nothing else about the commenter than the display handle is kept,
   and rows go after 30 days (`prune`). */
import { and, asc, count, desc, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { browserJobs, postComments, posts, publishJobs } from "../schema";
import type { ScopedTx } from "../scope";

export type CommentRow = typeof postComments.$inferSelect;
export type CommentPatch = Partial<Omit<typeof postComments.$inferInsert, "id" | "workspaceId" | "key" | "platform" | "postUrl" | "externalId">>;
export type NewComment = { postId: string | null; platform: string; postUrl: string; key: string; externalId: string; author: string; text: string; commentedAt: Date | null; readAt: Date; status?: string; suggestion?: string | null };

/** The workspace's own posts published on a platform since a time, newest first, with the link the publish stored
 *  (the comment reads open these links only). */
export async function recentOwnPosts(s: ScopedTx, platform: string, since: Date, limit = 3): Promise<{ postId: string; url: string; title: string }[]> {
  const rows = await s.tx
    .selectDistinctOn([publishJobs.externalUrl], { postId: publishJobs.postId, url: publishJobs.externalUrl, title: posts.title, at: publishJobs.finishedAt })
    .from(publishJobs)
    .innerJoin(posts, and(eq(posts.workspaceId, publishJobs.workspaceId), eq(posts.id, publishJobs.postId)))
    .where(and(eq(publishJobs.workspaceId, s.workspaceId), eq(publishJobs.platform, platform), eq(publishJobs.state, "published"), isNotNull(publishJobs.externalUrl), gte(publishJobs.finishedAt, since), sql`${posts.deletedAt} is null`))
    .orderBy(publishJobs.externalUrl, desc(publishJobs.finishedAt));
  return rows
    .filter((r) => r.url && /^https:\/\//.test(r.url))
    .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))
    .slice(0, limit)
    .map((r) => ({ postId: r.postId, url: r.url!, title: r.title }));
}

/** Stores the comments not seen before (a re-read finds the same key and adds nothing). Returns the new rows. */
export async function addNew(s: ScopedTx, rows: NewComment[]): Promise<CommentRow[]> {
  if (!rows.length) return [];
  return s.tx
    .insert(postComments)
    .values(rows.map((r) => ({ ...r, id: uuidv7(), workspaceId: s.workspaceId, status: r.status ?? "new" })))
    .onConflictDoNothing({ target: [postComments.workspaceId, postComments.key] })
    .returning();
}

export async function get(s: ScopedTx, id: string): Promise<CommentRow | null> {
  const [r] = await s.tx.select().from(postComments).where(and(eq(postComments.workspaceId, s.workspaceId), eq(postComments.id, id)));
  return r ?? null;
}

/** A comment locked for a decision (two taps at once: the second sees the first's status). */
export async function lock(s: ScopedTx, id: string): Promise<CommentRow | null> {
  const [r] = await s.tx.select().from(postComments).where(and(eq(postComments.workspaceId, s.workspaceId), eq(postComments.id, id))).for("update");
  return r ?? null;
}

/** Updates a comment, only from one of `from` when given (null when it moved on). */
export async function update(s: ScopedTx, id: string, patch: CommentPatch, from?: readonly string[]): Promise<CommentRow | null> {
  const [r] = await s.tx
    .update(postComments)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(postComments.workspaceId, s.workspaceId), eq(postComments.id, id), ...(from ? [inArray(postComments.status, [...from])] : [])))
    .returning();
  return r ?? null;
}

/** The newest comments (the app's list): the ones waiting first. */
export function list(s: ScopedTx, limit = 100): Promise<CommentRow[]> {
  return s.tx
    .select()
    .from(postComments)
    .where(eq(postComments.workspaceId, s.workspaceId))
    .orderBy(sql`(${postComments.status} in ('suggested', 'flagged', 'failed', 'approved', 'posting')) desc`, desc(postComments.readAt), desc(postComments.id))
    .limit(limit);
}

export async function countOpen(s: ScopedTx): Promise<number> {
  const [r] = await s.tx.select({ n: count() }).from(postComments).where(and(eq(postComments.workspaceId, s.workspaceId), inArray(postComments.status, ["suggested", "flagged", "failed"])));
  return Number(r?.n ?? 0);
}

/** Comments still `new` (their suggestion wasn't made yet: the AI job died, or the AI was busy). */
export function unsuggested(s: ScopedTx, olderThan: Date, limit = 20): Promise<CommentRow[]> {
  return s.tx.select().from(postComments).where(and(eq(postComments.workspaceId, s.workspaceId), eq(postComments.status, "new"), lt(postComments.readAt, olderThan))).orderBy(asc(postComments.readAt)).limit(limit);
}

/** Approved replies with no browser job yet, or whose job expired before a browser took it (sent again). */
export function approvedWaiting(s: ScopedTx, limit = 10): Promise<CommentRow[]> {
  return s.tx.select().from(postComments).where(and(eq(postComments.workspaceId, s.workspaceId), eq(postComments.status, "approved"))).orderBy(asc(postComments.decidedAt)).limit(limit);
}

export async function byJobKey(s: ScopedTx, key: string): Promise<CommentRow | null> {
  const [r] = await s.tx.select().from(postComments).where(and(eq(postComments.workspaceId, s.workspaceId), eq(postComments.jobKey, key)));
  return r ?? null;
}

/** When each platform's comments were last read (a comment read a browser finished or failed), ms. */
export async function lastReads(s: ScopedTx): Promise<Record<string, number>> {
  const rows = await s.tx
    .select({ platform: browserJobs.platform, at: sql<string>`max(coalesce(${browserJobs.finishedAt}, ${browserJobs.createdAt}))` })
    .from(browserJobs)
    .where(and(eq(browserJobs.workspaceId, s.workspaceId), eq(browserJobs.kind, "readComments"), inArray(browserJobs.state, ["done", "failed", "sent", "pending"])))
    .groupBy(browserJobs.platform);
  return Object.fromEntries(rows.filter((r) => r.platform && r.at).map((r) => [r.platform!, new Date(r.at).getTime()]));
}

/** Comments (and their suggestions) older than the keep time go. */
export async function prune(s: ScopedTx, before: Date): Promise<number> {
  const rows = await s.tx.delete(postComments).where(and(eq(postComments.workspaceId, s.workspaceId), lt(postComments.readAt, before))).returning({ id: postComments.id });
  return rows.length;
}
