/* Named cross-workspace queries (cb_system, BYPASSRLS; specs/backend/data-model.md §2.4). Each returns ids or small
   facts; the caller then works inside withWorkspace(). Keep this list short and reviewed: nothing here may return
   another workspace's content. */
import { and, asc, eq, gt, lt, ne, sql } from "drizzle-orm";
import { mediaAssets, mediaLinks, members, plans, workspaces } from "../schema";
import type { SystemTx } from "../scope";

export type Membership = { workspaceId: string; name: string; status: string; role: string; memberId: string; managedBy: string | null };

/** The workspaces a user is an active member of (the session and the agency switcher), oldest membership first. */
export function membershipsForUser(s: SystemTx, userId: string): Promise<Membership[]> {
  return s.tx
    .select({ workspaceId: workspaces.id, name: workspaces.name, status: workspaces.status, role: members.role, memberId: members.id, managedBy: workspaces.managedByWorkspaceId })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(and(eq(members.userId, userId), eq(members.status, "active"), ne(workspaces.status, "deletion_pending")))
    .orderBy(asc(members.createdAt), asc(workspaces.id));
}

export type InviteHit = { workspaceId: string; memberId: string; email: string; expiresAt: Date | null; workspaceName: string };

/** An open invite by the hash of its token (the token itself is never stored). */
export async function inviteByTokenHash(s: SystemTx, tokenHash: string): Promise<InviteHit | null> {
  const [row] = await s.tx
    .select({ workspaceId: members.workspaceId, memberId: members.id, email: members.email, expiresAt: members.inviteExpiresAt, workspaceName: workspaces.name })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(and(eq(members.inviteTokenHash, tokenHash), eq(members.status, "invited"), ne(workspaces.status, "deletion_pending")));
  return row ?? null;
}

export type PlanRow = typeof plans.$inferSelect;

/** The plan catalogue (global, public): the pricing page. */
export function planCatalogue(s: SystemTx): Promise<PlanRow[]> {
  return s.tx.select().from(plans).orderBy(asc(plans.position), asc(plans.id));
}

/* ---------- media (B5) ---------- */

export type LinkHit = { workspaceId: string; mediaId: string; storageKey: string; mime: string };

/** A public media link that has not expired, by the hash of its token. Returns only where the file is, nothing else. */
export async function mediaLinkByTokenHash(s: SystemTx, tokenHash: string, now: Date): Promise<LinkHit | null> {
  const [row] = await s.tx
    .select({ workspaceId: mediaLinks.workspaceId, mediaId: mediaLinks.mediaId, storageKey: mediaAssets.storageKey, mime: mediaAssets.mime })
    .from(mediaLinks)
    .innerJoin(mediaAssets, and(eq(mediaAssets.workspaceId, mediaLinks.workspaceId), eq(mediaAssets.id, mediaLinks.mediaId)))
    .where(and(eq(mediaLinks.tokenHash, tokenHash), gt(mediaLinks.expiresAt, now), eq(mediaAssets.status, "ready"), sql`${mediaAssets.deletedAt} is null`));
  return row ?? null;
}

export type MediaGarbage = { workspaceId: string; id: string; storageKey: string };

/** Files to delete (jobs.md §6, maintenance): uploads never finished (pending/scanning past `stale`), rejected files
 *  past `rejected`, removed files and their copies past `removed`, and platform variants past `variants` (made again
 *  when needed). A file still used as a logo, a video output or in a Telegram message is never picked. */
export function mediaGarbage(s: SystemTx, cut: { stale: Date; rejected: Date; removed: Date; variants: Date }, limit = 500): Promise<MediaGarbage[]> {
  const m = mediaAssets;
  return s.tx
    .select({ workspaceId: m.workspaceId, id: m.id, storageKey: m.storageKey })
    .from(m)
    .where(
      sql`(
        (${m.status} in ('pending', 'scanning') and ${m.createdAt} < ${cut.stale})
        or (${m.status} = 'rejected' and ${m.createdAt} < ${cut.rejected})
        or (${m.deletedAt} is not null and ${m.deletedAt} < ${cut.removed})
        or exists (select 1 from media_assets p where p.workspace_id = ${m.workspaceId} and p.id = ${m.parentId} and p.deleted_at is not null and p.deleted_at < ${cut.removed})
        or (${m.parentId} is not null and ${m.purpose} <> 'thumb' and ${m.createdAt} < ${cut.variants})
      )
      and not exists (select 1 from brand_kits b where b.workspace_id = ${m.workspaceId} and (b.logo_media_id = ${m.id} or b.logo_dark_media_id = ${m.id}))
      and not exists (select 1 from video_projects v where v.workspace_id = ${m.workspaceId} and v.output_media_id = ${m.id})
      and not exists (select 1 from telegram_messages t where t.workspace_id = ${m.workspaceId} and t.image_media_id = ${m.id})`,
    )
    .orderBy(asc(m.createdAt))
    .limit(limit);
}

/** Deletes media rows (after their objects are gone). Children first is not needed: derived rows cascade. */
export async function deleteMedia(s: SystemTx, rows: { workspaceId: string; id: string }[]): Promise<number> {
  let n = 0;
  for (const r of rows) {
    const out = await s.tx.delete(mediaAssets).where(and(eq(mediaAssets.workspaceId, r.workspaceId), eq(mediaAssets.id, r.id))).returning({ id: mediaAssets.id });
    n += out.length;
  }
  return n;
}

/** Removes public links that have expired. */
export async function deleteExpiredLinks(s: SystemTx, now: Date): Promise<number> {
  const out = await s.tx.delete(mediaLinks).where(lt(mediaLinks.expiresAt, now)).returning({ t: mediaLinks.tokenHash });
  return out.length;
}
