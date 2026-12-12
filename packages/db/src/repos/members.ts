/* Members of the current workspace. */
import { and, asc, eq, ne } from "drizzle-orm";
import { members } from "../schema";
import type { ScopedTx } from "../scope";

export type MemberRow = typeof members.$inferSelect;

export function list(s: ScopedTx): Promise<MemberRow[]> {
  return s.tx
    .select()
    .from(members)
    .where(and(eq(members.workspaceId, s.workspaceId), ne(members.status, "removed")))
    .orderBy(asc(members.createdAt), asc(members.id));
}

export async function get(s: ScopedTx, id: string): Promise<MemberRow | null> {
  const [row] = await s.tx.select().from(members).where(and(eq(members.workspaceId, s.workspaceId), eq(members.id, id)));
  return row ?? null;
}
