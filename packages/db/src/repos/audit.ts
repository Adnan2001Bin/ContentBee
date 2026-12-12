/* The audit log: append and read only (the cb_app role cannot update or delete it). */
import { desc, eq } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { auditEvents } from "../schema";
import type { ScopedTx } from "../scope";

export type AuditRow = typeof auditEvents.$inferSelect;
export type AuditInput = Omit<typeof auditEvents.$inferInsert, "id" | "workspaceId">;

export async function append(s: ScopedTx, ev: AuditInput, id: string = uuidv7()): Promise<AuditRow> {
  const [row] = await s.tx.insert(auditEvents).values({ ...ev, id, workspaceId: s.workspaceId }).returning();
  return row;
}

export function list(s: ScopedTx, limit = 100): Promise<AuditRow[]> {
  return s.tx.select().from(auditEvents).where(eq(auditEvents.workspaceId, s.workspaceId)).orderBy(desc(auditEvents.at), desc(auditEvents.id)).limit(limit);
}
