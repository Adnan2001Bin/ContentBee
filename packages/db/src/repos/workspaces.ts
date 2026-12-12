/* Workspace repository. Every function takes a ScopedTx and only ever touches that workspace (RLS + explicit filter). */
import { eq } from "drizzle-orm";
import { workspaces } from "../schema";
import type { ScopedTx } from "../scope";

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type WorkspacePatch = Partial<Omit<typeof workspaces.$inferInsert, "id" | "createdAt" | "createdBy">>;

export async function getCurrent(s: ScopedTx): Promise<WorkspaceRow | null> {
  const [row] = await s.tx.select().from(workspaces).where(eq(workspaces.id, s.workspaceId));
  return row ?? null;
}

export async function update(s: ScopedTx, patch: WorkspacePatch): Promise<WorkspaceRow | null> {
  const [row] = await s.tx.update(workspaces).set(patch).where(eq(workspaces.id, s.workspaceId)).returning();
  return row ?? null;
}
