/* Notifications for the current workspace: those for everyone (member_id null) and those for one member. */
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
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

/** A new notification (memberId null = for everyone in the workspace). */
export async function add(s: ScopedTx, n: { kind: string; text: string; link?: string | null; memberId?: string | null; at: Date }): Promise<NotificationRow> {
  const [row] = await s.tx
    .insert(notifications)
    .values({ id: uuidv7(), workspaceId: s.workspaceId, memberId: n.memberId ?? null, kind: n.kind, text: n.text, link: n.link ?? null, at: n.at })
    .returning();
  return row;
}
