/* The latest research report with its findings and competitors, and what the owner put in the plan. */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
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

export type NewReport = {
  week: number;
  region: string;
  top: unknown;
  mix: unknown;
  madeBy: "ai" | "stand-in";
  fallback: string | null;
  searches: number;
  runId: string | null;
  sources: unknown;
  findings: { label: string; topic: string; title: string; detail: string; source: string; confidence: string; sources: unknown; basis: string; rejected?: unknown }[];
  competitors: { name: string; handle: string; postsPerWeek: number; formats: string; themes: string; followers: number; engagementRate: number; label: string; basis: string; url: string }[];
  at: Date;
};

/** (A4) Saves a new report (the latest from now on) with its findings and competitors. */
export async function save(s: ScopedTx, r: NewReport): Promise<string> {
  const id = uuidv7();
  await s.tx.insert(researchReports).values({ id, workspaceId: s.workspaceId, week: r.week, region: r.region, top: r.top, mix: r.mix, madeBy: r.madeBy, fallback: r.fallback, searches: r.searches, runId: r.runId, sources: r.sources, createdAt: r.at, updatedAt: r.at });
  if (r.findings.length) await s.tx.insert(researchFindings).values(r.findings.map((f, i) => ({ id: uuidv7(), workspaceId: s.workspaceId, reportId: id, position: i, ...f })));
  if (r.competitors.length) await s.tx.insert(researchCompetitors).values(r.competitors.map((c, i) => ({ id: uuidv7(), workspaceId: s.workspaceId, reportId: id, position: i, ...c })));
  return id;
}

/** (A4) Run again without a new report (the AI couldn't, this week's AI report stays): marked as run now, and why. */
/** Marks why the last run couldn't write a new report; the kept report's time stays (A4 fix: "Updated" is when the
 *  report was written, not when a run failed to replace it). */
export async function markFallback(s: ScopedTx, id: string, fallback: string | null): Promise<void> {
  await s.tx.update(researchReports).set({ fallback, updatedAt: sql`${researchReports.updatedAt}` }).where(and(eq(researchReports.workspaceId, s.workspaceId), eq(researchReports.id, id)));
}
