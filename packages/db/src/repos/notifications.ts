/* Notifications for the current workspace: those for everyone (member_id null) and those for one member. */
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { notifications } from "../schema";
import type { ScopedTx } from "../scope";

export type NotificationRow = typeof notifications.$inferSelect;

const visible = (s: ScopedTx, memberId?: string) =>
  and(eq(notifications.workspaceId, s.workspaceId), memberId ? or(isNull(notifications.memberId), eq(notifications.memberId, memberId)) : undefined);

/** Newest first. Without `memberId`: every notification of the workspace. */
export function list(s: ScopedTx, limit = 50, memberId?: string): Promise<NotificationRow[]> {
  return s.tx.select().from(notifications).where(visible(s, memberId)).orderBy(desc(notifications.at), desc(notifications.id)).limit(limit);
}

export async function markAllRead(s: ScopedTx, at: Date, memberId?: string): Promise<number> {
  const rows = await s.tx
    .update(notifications)
    .set({ readAt: at })
    .where(and(visible(s, memberId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  return rows.length;
}
