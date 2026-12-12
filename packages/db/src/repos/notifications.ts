/* Notifications for the current workspace. */
import { and, desc, eq, isNull } from "drizzle-orm";
import { notifications } from "../schema";
import type { ScopedTx } from "../scope";

export type NotificationRow = typeof notifications.$inferSelect;

export function list(s: ScopedTx, limit = 50): Promise<NotificationRow[]> {
  return s.tx.select().from(notifications).where(eq(notifications.workspaceId, s.workspaceId)).orderBy(desc(notifications.at), desc(notifications.id)).limit(limit);
}

export async function markAllRead(s: ScopedTx, at: Date): Promise<number> {
  const rows = await s.tx
    .update(notifications)
    .set({ readAt: at })
    .where(and(eq(notifications.workspaceId, s.workspaceId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  return rows.length;
}
