/* Media files (specs/backend/data-model.md §3.3): uploads, their derived copies (thumb, platform variants), product
   photos and the short-lived public links. Storage itself lives in @contentbee/media; this is only the rows. */
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { mediaAssets, mediaLinks, postMedia, posts, productMedia } from "../schema";
import type { ScopedTx } from "../scope";

export type MediaRow = typeof mediaAssets.$inferSelect;
export type MediaInsert = Omit<typeof mediaAssets.$inferInsert, "workspaceId" | "createdAt">;
export type MediaPatch = Partial<Omit<MediaInsert, "id">>;

const mine = (s: ScopedTx, id: string) => and(eq(mediaAssets.workspaceId, s.workspaceId), eq(mediaAssets.id, id));

export async function create(s: ScopedTx, row: Omit<MediaInsert, "id"> & { id?: string }): Promise<MediaRow> {
  const [out] = await s.tx.insert(mediaAssets).values({ ...row, id: row.id ?? uuidv7(), workspaceId: s.workspaceId }).returning();
  return out;
}

/** A file of this workspace that was not removed (derived copies included). */
export async function get(s: ScopedTx, id: string): Promise<MediaRow | null> {
  const [row] = await s.tx.select().from(mediaAssets).where(and(mine(s, id), isNull(mediaAssets.deletedAt)));
  return row ?? null;
}

/** Several files at once, in no particular order (only this workspace's, not removed). */
export function getMany(s: ScopedTx, ids: string[]): Promise<MediaRow[]> {
  if (!ids.length) return Promise.resolve([]);
  return s.tx.select().from(mediaAssets).where(and(eq(mediaAssets.workspaceId, s.workspaceId), inArray(mediaAssets.id, ids), isNull(mediaAssets.deletedAt)));
}

export async function update(s: ScopedTx, id: string, patch: MediaPatch): Promise<MediaRow | null> {
  const [row] = await s.tx.update(mediaAssets).set(patch).where(mine(s, id)).returning();
  return row ?? null;
}

/** Moves a file from one state to the next only if it is still in `from` (two "complete" calls can't both process it). */
export async function claim(s: ScopedTx, id: string, from: string, to: string): Promise<MediaRow | null> {
  const [row] = await s.tx
    .update(mediaAssets)
    .set({ status: to })
    .where(and(mine(s, id), eq(mediaAssets.status, from), isNull(mediaAssets.deletedAt)))
    .returning();
  return row ?? null;
}

/** A ready original with the same content (sha256), so the same photo uploaded twice is stored once. */
export async function findDuplicate(s: ScopedTx, sha256: string, exceptId: string): Promise<MediaRow | null> {
  const [row] = await s.tx
    .select()
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.workspaceId, s.workspaceId),
        eq(mediaAssets.sha256, sha256),
        isNull(mediaAssets.parentId),
        isNull(mediaAssets.deletedAt),
        isNull(mediaAssets.purpose),
        sql`${mediaAssets.id} <> ${exceptId}`,
      ),
    );
  return row ?? null;
}

/** The library: ready originals, newest first. */
export function listReady(s: ScopedTx, opts: { kind?: string; limit?: number } = {}): Promise<MediaRow[]> {
  return s.tx
    .select()
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.workspaceId, s.workspaceId),
        eq(mediaAssets.status, "ready"),
        isNull(mediaAssets.parentId),
        isNull(mediaAssets.deletedAt),
        // (A7) the engine's images belong to their post (a new image replaces them), not to the library
        ne(mediaAssets.source, "ai"),
        opts.kind ? eq(mediaAssets.kind, opts.kind) : undefined,
      ),
    )
    .orderBy(desc(mediaAssets.createdAt), desc(mediaAssets.id))
    .limit(opts.limit ?? 60);
}

/** A derived copy of a file (thumb, a platform variant), if it was made already. */
export async function derived(s: ScopedTx, parentId: string, purpose: string): Promise<MediaRow | null> {
  const [row] = await s.tx
    .select()
    .from(mediaAssets)
    .where(and(eq(mediaAssets.workspaceId, s.workspaceId), eq(mediaAssets.parentId, parentId), eq(mediaAssets.purpose, purpose), isNull(mediaAssets.deletedAt)));
  return row ?? null;
}

/** Derived copies of several files at once (only this workspace's, not removed), by parent id. */
export async function derivedMany(s: ScopedTx, parentIds: string[], purpose: string): Promise<Map<string, MediaRow>> {
  const out = new Map<string, MediaRow>();
  if (!parentIds.length) return out;
  const rows = await s.tx
    .select()
    .from(mediaAssets)
    .where(and(eq(mediaAssets.workspaceId, s.workspaceId), inArray(mediaAssets.parentId, parentIds), eq(mediaAssets.purpose, purpose), isNull(mediaAssets.deletedAt)));
  for (const r of rows) if (r.parentId) out.set(r.parentId, r);
  return out;
}

/** (A7 browser test) The owner's choice for a product photo's images: the cut-out, the photo framed, or null (the edge
 *  check decides). Only originals (photos), never a derived file. */
export async function setCutoutChoice(s: ScopedTx, id: string, choice: "cutout" | "framed" | null): Promise<MediaRow | null> {
  const [row] = await s.tx.update(mediaAssets).set({ cutoutChoice: choice }).where(and(mine(s, id), isNull(mediaAssets.parentId), isNull(mediaAssets.deletedAt))).returning();
  return row ?? null;
}

export async function softDelete(s: ScopedTx, id: string, at: Date): Promise<boolean> {
  const rows = await s.tx.update(mediaAssets).set({ deletedAt: at }).where(and(mine(s, id), isNull(mediaAssets.deletedAt))).returning({ id: mediaAssets.id });
  return rows.length === 1;
}

/* ---------- product photos ---------- */

/** Photos of these products, in order (first = main). */
export async function productPhotos(s: ScopedTx, productIds: string[]): Promise<Map<string, MediaRow[]>> {
  const out = new Map<string, MediaRow[]>();
  if (!productIds.length) return out;
  const rows = await s.tx
    .select({ productId: productMedia.productId, media: mediaAssets })
    .from(productMedia)
    .innerJoin(mediaAssets, and(eq(mediaAssets.workspaceId, productMedia.workspaceId), eq(mediaAssets.id, productMedia.mediaId)))
    .where(and(eq(productMedia.workspaceId, s.workspaceId), inArray(productMedia.productId, productIds), isNull(mediaAssets.deletedAt)))
    .orderBy(asc(productMedia.position));
  for (const r of rows) out.set(r.productId, [...(out.get(r.productId) ?? []), r.media]);
  return out;
}

/** (R4) Of these files, the ones no live post uses yet (the playbook makes a Reel from an unused own video). */
export async function unused(s: ScopedTx, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const used = await s.tx
    .select({ id: postMedia.mediaId })
    .from(postMedia)
    .innerJoin(posts, and(eq(posts.workspaceId, postMedia.workspaceId), eq(posts.id, postMedia.postId)))
    .where(and(eq(postMedia.workspaceId, s.workspaceId), inArray(postMedia.mediaId, ids), isNull(posts.deletedAt)));
  const set = new Set(used.map((r) => r.id));
  return ids.filter((id) => !set.has(id));
}

/** Replaces a product's photos with these media ids, in this order. */
export async function setProductPhotos(s: ScopedTx, productId: string, mediaIds: string[]): Promise<void> {
  await s.tx.delete(productMedia).where(and(eq(productMedia.workspaceId, s.workspaceId), eq(productMedia.productId, productId)));
  if (!mediaIds.length) return;
  await s.tx.insert(productMedia).values(mediaIds.map((mediaId, position) => ({ workspaceId: s.workspaceId, productId, mediaId, position })));
}

/* ---------- public links ---------- */

export async function createLink(s: ScopedTx, row: { tokenHash: string; mediaId: string; purpose: string; expiresAt: Date }): Promise<void> {
  await s.tx.insert(mediaLinks).values({ ...row, workspaceId: s.workspaceId });
}

