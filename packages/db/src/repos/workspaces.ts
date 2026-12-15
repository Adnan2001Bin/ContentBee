/* Workspace repository. Every function takes a ScopedTx and only ever touches that workspace (RLS + explicit filter). */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { brandKits, onboardingDrafts, plans, posts, usageCounters, workspacePlatformModes, workspaces } from "../schema";
import type { ScopedTx } from "../scope";

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type WorkspacePatch = Partial<Omit<typeof workspaces.$inferInsert, "id" | "createdAt" | "createdBy">>;
export type BrandKitRow = typeof brandKits.$inferSelect;
export type BrandKitPatch = Partial<Omit<typeof brandKits.$inferInsert, "workspaceId" | "updatedAt">>;
export type PlanLimits = { posts?: number; images?: number; video?: number; workspaces?: number; seats?: number };

export async function getCurrent(s: ScopedTx): Promise<WorkspaceRow | null> {
  const [row] = await s.tx.select().from(workspaces).where(eq(workspaces.id, s.workspaceId));
  return row ?? null;
}

/** Creates the scoped workspace itself (its id is the scope's id), with an empty onboarding draft when it starts in setup. */
export async function createSelf(s: ScopedTx, row: Omit<typeof workspaces.$inferInsert, "id">): Promise<WorkspaceRow> {
  const [out] = await s.tx.insert(workspaces).values({ ...row, id: s.workspaceId }).returning();
  if (out.status === "setup") await s.tx.insert(onboardingDrafts).values({ workspaceId: s.workspaceId, step: 0, data: {} }).onConflictDoNothing();
  return out;
}

export async function update(s: ScopedTx, patch: WorkspacePatch): Promise<WorkspaceRow | null> {
  const [row] = await s.tx.update(workspaces).set(patch).where(eq(workspaces.id, s.workspaceId)).returning();
  return row ?? null;
}

/** Posting mode per platform. */
export async function modes(s: ScopedTx): Promise<Record<string, string>> {
  const rows = await s.tx.select().from(workspacePlatformModes).where(eq(workspacePlatformModes.workspaceId, s.workspaceId));
  return Object.fromEntries(rows.map((r) => [r.platform, r.mode]));
}

export async function setMode(s: ScopedTx, platform: string, mode: string): Promise<void> {
  await s.tx
    .insert(workspacePlatformModes)
    .values({ workspaceId: s.workspaceId, platform, mode })
    .onConflictDoUpdate({ target: [workspacePlatformModes.workspaceId, workspacePlatformModes.platform], set: { mode } });
}

export async function brandKit(s: ScopedTx): Promise<BrandKitRow | null> {
  const [row] = await s.tx.select().from(brandKits).where(eq(brandKits.workspaceId, s.workspaceId));
  return row ?? null;
}

export async function upsertBrandKit(s: ScopedTx, patch: BrandKitPatch): Promise<BrandKitRow> {
  const [row] = await s.tx
    .insert(brandKits)
    .values({ ...patch, workspaceId: s.workspaceId })
    .onConflictDoUpdate({ target: brandKits.workspaceId, set: { ...patch, updatedAt: new Date() } })
    .returning();
  return row;
}

/** The plan's limits (the plan catalogue is global; the workspace picks one). */
export async function planLimits(s: ScopedTx): Promise<PlanLimits> {
  const [row] = await s.tx
    .select({ limits: plans.limits })
    .from(plans)
    .innerJoin(workspaces, eq(workspaces.planId, plans.id))
    .where(eq(workspaces.id, s.workspaceId));
  return (row?.limits as PlanLimits | undefined) ?? {};
}

/** Counts for the agency switcher: posts waiting for approval, failed or on hold, and the next scheduled time. */
export async function postCounts(s: ScopedTx, now: Date): Promise<{ waiting: number; failed: number; onHold: number; next: Date | null }> {
  const [row] = await s.tx
    .select({
      waiting: sql<number>`count(*) filter (where ${posts.status} = 'review' and not ${posts.changesRequested})::int`,
      failed: sql<number>`count(*) filter (where ${posts.status} in ('failed', 'reconnect'))::int`,
      onHold: sql<number>`count(*) filter (where ${posts.status} = 'reconnect')::int`,
      next: sql<Date | null>`min(${posts.scheduledAt}) filter (where ${posts.status} in ('approved', 'scheduled') and ${posts.scheduledAt} > ${now.toISOString()}::timestamptz)`,
    })
    .from(posts)
    .where(and(eq(posts.workspaceId, s.workspaceId), inArray(posts.status, ["review", "failed", "reconnect", "approved", "scheduled"]), sql`${posts.deletedAt} is null`));
  return { waiting: row?.waiting ?? 0, failed: row?.failed ?? 0, onHold: row?.onHold ?? 0, next: row?.next ? new Date(row.next) : null };
}

/** The plan a new workspace starts on: the first in the catalogue (billing changes it from B11). */
export async function firstPlanId(s: ScopedTx): Promise<string | null> {
  const [row] = await s.tx.select({ id: plans.id }).from(plans).orderBy(plans.position, plans.id).limit(1);
  return row?.id ?? null;
}

/** Usage in the latest counted period for one key ("posts", "ai_images", "video_credits"); 0 when nothing was counted yet. */
export async function usageNow(s: ScopedTx, key: string): Promise<number> {
  const [row] = await s.tx
    .select({ used: usageCounters.used })
    .from(usageCounters)
    .where(and(eq(usageCounters.workspaceId, s.workspaceId), eq(usageCounters.key, key)))
    .orderBy(desc(usageCounters.periodStart))
    .limit(1);
  return row?.used ?? 0;
}
