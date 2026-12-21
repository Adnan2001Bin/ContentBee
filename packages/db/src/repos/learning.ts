/* Learning (A9; data-model.md §3.9): the signals the learning loop reads (a person's edit of the AI's caption, a
   rejection with its reasons) and the lessons it keeps, each with its evidence, its code effect and the owner's Undo.
   A lesson is known by a stable key, so a learning run updates its evidence but never brings back one the owner
   undid. */
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { brainLessons, brainSignals } from "../schema";
import type { ScopedTx } from "../scope";

export type SignalRow = typeof brainSignals.$inferSelect;
export type LessonRow = typeof brainLessons.$inferSelect;

export async function addSignal(s: ScopedTx, r: { kind: "edit" | "reject"; postId: string | null; memberId: string | null; detail: Record<string, unknown>; at: Date }): Promise<SignalRow> {
  const [row] = await s.tx.insert(brainSignals).values({ id: uuidv7(), workspaceId: s.workspaceId, kind: r.kind, postId: r.postId, memberId: r.memberId, detail: r.detail, at: r.at }).returning();
  return row;
}

/** The newest signals since `since` (at most `limit`). */
export function signalsSince(s: ScopedTx, since: Date, limit = 60): Promise<SignalRow[]> {
  return s.tx.select().from(brainSignals).where(and(eq(brainSignals.workspaceId, s.workspaceId), gte(brainSignals.at, since))).orderBy(desc(brainSignals.at)).limit(limit);
}

/** How many signals no learning run has read yet. */
export async function unlearnedCount(s: ScopedTx): Promise<number> {
  const [r] = await s.tx.select({ n: sql<number>`count(*)::int` }).from(brainSignals).where(and(eq(brainSignals.workspaceId, s.workspaceId), isNull(brainSignals.learnedAt)));
  return r?.n ?? 0;
}

export async function markLearned(s: ScopedTx, ids: string[], at: Date): Promise<void> {
  if (!ids.length) return;
  await s.tx.update(brainSignals).set({ learnedAt: at }).where(and(eq(brainSignals.workspaceId, s.workspaceId), inArray(brainSignals.id, ids)));
}

export function listLessons(s: ScopedTx): Promise<LessonRow[]> {
  return s.tx.select().from(brainLessons).where(eq(brainLessons.workspaceId, s.workspaceId)).orderBy(asc(brainLessons.position), asc(brainLessons.createdAt));
}

export type LessonInput = { key: string; area: string; text: string; evidence: unknown[]; summary: string; effect: unknown | null; by: "ai" | "rules"; model?: string | null; promptVersion?: string | null };

/** Adds a lesson, or updates the one with the same key (its text, evidence, summary and effect); the owner's Undo and
 *  when it was first learned stay. */
export async function upsertLesson(s: ScopedTx, l: LessonInput, at: Date): Promise<LessonRow> {
  const [n] = await s.tx.select({ n: sql<number>`count(*)::int` }).from(brainLessons).where(eq(brainLessons.workspaceId, s.workspaceId));
  const [row] = await s.tx
    .insert(brainLessons)
    .values({ id: uuidv7(), workspaceId: s.workspaceId, key: l.key, position: n?.n ?? 0, area: l.area, text: l.text, evidence: l.evidence, summary: l.summary, effect: l.effect, by: l.by, model: l.model ?? null, promptVersion: l.promptVersion ?? null, createdAt: at, updatedAt: at })
    .onConflictDoUpdate({ target: [brainLessons.workspaceId, brainLessons.key], set: { text: l.text, evidence: l.evidence, summary: l.summary, effect: l.effect, updatedAt: at } })
    .returning();
  return row;
}

export async function setLessonUndone(s: ScopedTx, id: string, undone: boolean): Promise<LessonRow | null> {
  const [r] = await s.tx.update(brainLessons).set({ undone }).where(and(eq(brainLessons.workspaceId, s.workspaceId), eq(brainLessons.id, id))).returning();
  return r ?? null;
}
