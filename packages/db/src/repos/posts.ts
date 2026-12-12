/* Posts with their platform versions. */
import { and, asc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { posts, postVersions } from "../schema";
import type { ScopedTx } from "../scope";

export type PostRow = typeof posts.$inferSelect;
export type PostVersionRow = typeof postVersions.$inferSelect;
export type PostWithVersions = PostRow & { versions: PostVersionRow[] };

async function withVersions(s: ScopedTx, rows: PostRow[]): Promise<PostWithVersions[]> {
  if (rows.length === 0) return [];
  const versions = await s.tx
    .select()
    .from(postVersions)
    .where(and(eq(postVersions.workspaceId, s.workspaceId), inArray(postVersions.postId, rows.map((r) => r.id))))
    .orderBy(asc(postVersions.position));
  return rows.map((r) => ({ ...r, versions: versions.filter((v) => v.postId === r.id) }));
}

/** Posts not deleted, optionally scheduled in [from, to). */
export async function list(s: ScopedTx, range: { from?: Date; to?: Date } = {}): Promise<PostWithVersions[]> {
  const conds = [eq(posts.workspaceId, s.workspaceId), isNull(posts.deletedAt)];
  if (range.from) conds.push(gte(posts.scheduledAt, range.from));
  if (range.to) conds.push(lt(posts.scheduledAt, range.to));
  const rows = await s.tx.select().from(posts).where(and(...conds)).orderBy(asc(posts.scheduledAt), asc(posts.id));
  return withVersions(s, rows);
}

export async function get(s: ScopedTx, id: string): Promise<PostWithVersions | null> {
  const rows = await s.tx.select().from(posts).where(and(eq(posts.workspaceId, s.workspaceId), eq(posts.id, id), isNull(posts.deletedAt)));
  const [one] = await withVersions(s, rows);
  return one ?? null;
}
