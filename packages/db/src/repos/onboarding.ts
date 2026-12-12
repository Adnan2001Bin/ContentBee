/* The onboarding draft: one per workspace, the whole draft as jsonb, last write wins. */
import { eq } from "drizzle-orm";
import { onboardingDrafts } from "../schema";
import type { ScopedTx } from "../scope";

export type DraftRow = typeof onboardingDrafts.$inferSelect;

export async function get(s: ScopedTx): Promise<DraftRow | null> {
  const [row] = await s.tx.select().from(onboardingDrafts).where(eq(onboardingDrafts.workspaceId, s.workspaceId));
  return row ?? null;
}

export async function save(s: ScopedTx, step: number, data: unknown): Promise<void> {
  await s.tx
    .insert(onboardingDrafts)
    .values({ workspaceId: s.workspaceId, step, data })
    .onConflictDoUpdate({ target: onboardingDrafts.workspaceId, set: { step, data, updatedAt: new Date() } });
}

export async function remove(s: ScopedTx): Promise<void> {
  await s.tx.delete(onboardingDrafts).where(eq(onboardingDrafts.workspaceId, s.workspaceId));
}
