/* Named cross-workspace queries (cb_system, BYPASSRLS; specs/backend/data-model.md §2.4). Each returns ids or small
   facts; the caller then works inside withWorkspace(). Keep this list short and reviewed: nothing here may return
   another workspace's content. */
import { and, asc, eq, ne } from "drizzle-orm";
import { members, plans, workspaces } from "../schema";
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
