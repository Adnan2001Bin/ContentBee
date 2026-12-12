/* A member's own settings: alert channels per event and quiet hours (one row per member, created on first change). */
import { and, eq } from "drizzle-orm";
import { memberPrefs } from "../schema";
import type { ScopedTx } from "../scope";

export type PrefsRow = typeof memberPrefs.$inferSelect;
export type PrefsPatch = Partial<Pick<typeof memberPrefs.$inferInsert, "notify" | "quietOn" | "quietFrom" | "quietTo">>;

export async function get(s: ScopedTx, memberId: string): Promise<PrefsRow | null> {
  const [row] = await s.tx.select().from(memberPrefs).where(and(eq(memberPrefs.workspaceId, s.workspaceId), eq(memberPrefs.memberId, memberId)));
  return row ?? null;
}

export async function upsert(s: ScopedTx, memberId: string, patch: PrefsPatch): Promise<PrefsRow> {
  const [row] = await s.tx
    .insert(memberPrefs)
    .values({ workspaceId: s.workspaceId, memberId, ...patch })
    .onConflictDoUpdate({ target: [memberPrefs.workspaceId, memberPrefs.memberId], set: { ...patch, updatedAt: new Date() } })
    .returning();
  return row;
}
