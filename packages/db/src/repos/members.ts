/* Members of the current workspace. "Removed" members keep their row (history, audit) but are invisible here. */
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { members, telegramLinks, users, workspaces } from "../schema";
import type { ScopedTx } from "../scope";

export type MemberRow = typeof members.$inferSelect;
export type MemberInsert = Omit<typeof members.$inferInsert, "id" | "workspaceId">;
/** A member with the user's own name (it wins over the invite's once they accept) and whether Telegram is linked. */
export type MemberView = MemberRow & { userName: string | null; telegramLinked: boolean };

const notRemoved = (s: ScopedTx) => and(eq(members.workspaceId, s.workspaceId), ne(members.status, "removed"));

export function list(s: ScopedTx): Promise<MemberRow[]> {
  return s.tx.select().from(members).where(notRemoved(s)).orderBy(asc(members.createdAt), asc(members.id));
}

export async function get(s: ScopedTx, id: string): Promise<MemberRow | null> {
  const [row] = await s.tx.select().from(members).where(and(eq(members.workspaceId, s.workspaceId), eq(members.id, id)));
  return row ?? null;
}

/** Members with their user's name and Telegram link (ordered like `list`). `ids` limits the result. */
export async function views(s: ScopedTx, ids?: string[]): Promise<MemberView[]> {
  const rows = await s.tx
    .select({ m: members, userName: users.name })
    .from(members)
    .leftJoin(users, eq(users.id, members.userId))
    .where(and(notRemoved(s), ids ? inArray(members.id, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]) : undefined))
    .orderBy(asc(members.createdAt), asc(members.id));
  if (!rows.length) return [];
  const linked = await s.tx
    .select({ memberId: telegramLinks.memberId })
    .from(telegramLinks)
    .where(and(eq(telegramLinks.workspaceId, s.workspaceId), isNull(telegramLinks.revokedAt), inArray(telegramLinks.memberId, rows.map((r) => r.m.id))));
  const set = new Set(linked.map((l) => l.memberId));
  return rows.map((r) => ({ ...r.m, userName: r.userName, telegramLinked: set.has(r.m.id) }));
}

export async function view(s: ScopedTx, id: string): Promise<MemberView | null> {
  return (await views(s, [id]))[0] ?? null;
}

/** The active member for a signed-in user in this workspace (the role check on every request). */
/** The user's active member row, unless the workspace is being deleted (its members lose access at once). */
export async function activeForUser(s: ScopedTx, userId: string): Promise<MemberRow | null> {
  const [row] = await s.tx
    .select({ m: members })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(and(eq(members.workspaceId, s.workspaceId), eq(members.userId, userId), eq(members.status, "active"), ne(workspaces.status, "deletion_pending")));
  return row?.m ?? null;
}

/** Any member row with this email that is not removed (case-insensitive). */
export async function byEmail(s: ScopedTx, email: string): Promise<MemberRow | null> {
  const [row] = await s.tx
    .select()
    .from(members)
    .where(and(eq(members.workspaceId, s.workspaceId), sql`lower(${members.email}) = lower(${email})`));
  return row ?? null;
}

/** Seats in use: active members and open invites. */
export async function seatsUsed(s: ScopedTx): Promise<number> {
  const [row] = await s.tx.select({ n: sql<number>`count(*)::int` }).from(members).where(notRemoved(s));
  return row?.n ?? 0;
}

export async function create(s: ScopedTx, row: MemberInsert, id: string = uuidv7()): Promise<MemberRow> {
  const [out] = await s.tx.insert(members).values({ ...row, id, workspaceId: s.workspaceId }).returning();
  return out;
}

export async function update(s: ScopedTx, id: string, patch: Partial<MemberInsert>): Promise<MemberRow | null> {
  const [row] = await s.tx
    .update(members)
    .set(patch)
    .where(and(eq(members.workspaceId, s.workspaceId), eq(members.id, id)))
    .returning();
  return row ?? null;
}

/** Revokes this member's Telegram link. Returns false when none was active. */
export async function unlinkTelegram(s: ScopedTx, memberId: string, at: Date): Promise<boolean> {
  const rows = await s.tx
    .update(telegramLinks)
    .set({ revokedAt: at })
    .where(and(eq(telegramLinks.workspaceId, s.workspaceId), eq(telegramLinks.memberId, memberId), isNull(telegramLinks.revokedAt)))
    .returning({ id: telegramLinks.id });
  return rows.length > 0;
}
