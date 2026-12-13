/* The latest research report with its findings and competitors, and what the owner put in the plan. */
import { and, asc, desc, eq } from "drizzle-orm";
import { researchCompetitors, researchFindings, researchPlanItems, researchReports } from "../schema";
import type { ScopedTx } from "../scope";

export type ReportRow = typeof researchReports.$inferSelect;
export type FindingRow = typeof researchFindings.$inferSelect;
export type CompetitorRow = typeof researchCompetitors.$inferSelect;
export type Report = ReportRow & { findings: FindingRow[]; competitors: CompetitorRow[] };

export async function latest(s: ScopedTx): Promise<Report | null> {
  const [r] = await s.tx.select().from(researchReports).where(eq(researchReports.workspaceId, s.workspaceId)).orderBy(desc(researchReports.createdAt), desc(researchReports.id)).limit(1);
  if (!r) return null;
  const findings = await s.tx
    .select()
    .from(researchFindings)
    .where(and(eq(researchFindings.workspaceId, s.workspaceId), eq(researchFindings.reportId, r.id)))
    .orderBy(asc(researchFindings.position));
  const competitors = await s.tx
    .select()
    .from(researchCompetitors)
    .where(and(eq(researchCompetitors.workspaceId, s.workspaceId), eq(researchCompetitors.reportId, r.id)))
    .orderBy(asc(researchCompetitors.position));
  return { ...r, findings, competitors };
}

/** Marks the report as run again now (the stand-in keeps last week's findings). */
export async function touch(s: ScopedTx, id: string, at: Date): Promise<void> {
  await s.tx.update(researchReports).set({ updatedAt: at }).where(and(eq(researchReports.workspaceId, s.workspaceId), eq(researchReports.id, id)));
}

/** key → the idea post made for it. */
export async function planItems(s: ScopedTx): Promise<Record<string, string>> {
  const rows = await s.tx.select().from(researchPlanItems).where(eq(researchPlanItems.workspaceId, s.workspaceId)).orderBy(asc(researchPlanItems.createdAt));
  return Object.fromEntries(rows.map((r) => [r.key, r.postId]));
}

export async function addPlanItem(s: ScopedTx, key: string, postId: string): Promise<void> {
  await s.tx.insert(researchPlanItems).values({ workspaceId: s.workspaceId, key, postId });
}

export async function removePlanItem(s: ScopedTx, key: string): Promise<void> {
  await s.tx.delete(researchPlanItems).where(and(eq(researchPlanItems.workspaceId, s.workspaceId), eq(researchPlanItems.key, key)));
}
