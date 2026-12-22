/* Publish jobs and their attempts (B7; jobs.md §4, data-model.md §3.7). Postgres is the source of truth for a job's
   state, step and checkpoint; BullMQ only delivers "run this job now". */
import { and, asc, count, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { postMetrics, publishAttempts, publishJobs } from "../schema";
import type { ScopedTx } from "../scope";

export type JobRow = typeof publishJobs.$inferSelect;
export type AttemptRow = typeof publishAttempts.$inferSelect;
export type JobWithAttempts = JobRow & { attempts: AttemptRow[] };
export type JobPatch = Partial<Omit<typeof publishJobs.$inferInsert, "id" | "workspaceId" | "postId" | "platform" | "createdAt">>;

/** What the engine keeps between steps and across crashes. */
export type Checkpoint = {
  /** Bumped every time the job is handed to the queue (the BullMQ id is pub-<job>-<seq>, so a re-add is never a no-op). */
  seq?: number;
  /** Automatic tries in this cycle (a manual Retry starts a new cycle). */
  tries?: number;
  /** Retry asked for a smaller image (Prepare makes a smaller copy). */
  smallerImage?: boolean;
  /** Set and committed just before the call that creates the public post (jobs.md §4.2 step 5). */
  publishCalledAt?: string;
  /** The platform's own id for the published post. */
  publishId?: string;
  /** (B8) What Upload left on the platform (a container, unpublished photos), reused after a crash. */
  upload?: { ref: string; parts?: string[] };
  /** When Processing started (it gives up after a limit). */
  processingSince?: string;
  /** (X1) The route this job publishes through (set when it is claimed; metrics follow it). */
  route?: "api" | "browser";
  /** (X1) When it started waiting for a browser (it fails after the grace window). */
  browserWaitSince?: string;
  /** (X1 round 9) Posts handed to a browser for this job so far (each is its own browser job row and key). */
  dispatches?: number;
  /** (X1 round 9) A person chose "Post again": one more dispatch is allowed (used up by that dispatch). */
  repostBy?: string;
  /** (X1 round 9) Publish was pressed in the browser but the post wasn't confirmed: held until a person says. */
  needsCheck?: boolean;
  /** (R0) It waited its whole grace window and no browser could take it (a wait code, nothing sent): the person picks
   *  "Post now", "Move to the next good time" or "Skip". Cleared by any new cycle. */
  browserMissed?: boolean;
};

/** (R0) A failed browser job that waited its whole grace window with no browser (nothing went to a browser, so it isn't
 *  "unconfirmed"): it offers "Post now", "Move to the next good time" and "Skip". */
export function isBrowserMissed(j: { state: string; checkpoint: unknown }): boolean {
  const c = (j.checkpoint ?? {}) as Checkpoint;
  return j.state === "failed" && c.route === "browser" && !!c.browserMissed && !c.needsCheck && !c.publishCalledAt;
}

/** (R0) The post's failed jobs, when every one of them missed its time for want of a browser (else null). */
export function missedJobs<J extends { state: string; checkpoint: unknown }>(latest: Iterable<J>): J[] | null {
  const failed = [...latest].filter((j) => j.state === "failed");
  return failed.length && failed.every(isBrowserMissed) ? failed : null;
}

const mine = (s: ScopedTx) => eq(publishJobs.workspaceId, s.workspaceId);

async function withAttempts(s: ScopedTx, rows: JobRow[]): Promise<JobWithAttempts[]> {
  if (!rows.length) return [];
  const atts = await s.tx
    .select()
    .from(publishAttempts)
    .where(and(eq(publishAttempts.workspaceId, s.workspaceId), inArray(publishAttempts.jobId, rows.map((r) => r.id))))
    .orderBy(asc(publishAttempts.n));
  return rows.map((r) => ({ ...r, attempts: atts.filter((a) => a.jobId === r.id) }));
}

/** Every job, newest first, with its attempts. */
export async function list(s: ScopedTx, limit = 500): Promise<JobWithAttempts[]> {
  const rows = await s.tx.select().from(publishJobs).where(mine(s)).orderBy(desc(publishJobs.createdAt), desc(publishJobs.id)).limit(limit);
  return withAttempts(s, rows);
}

export async function get(s: ScopedTx, id: string): Promise<JobRow | null> {
  const [row] = await s.tx.select().from(publishJobs).where(and(mine(s), eq(publishJobs.id, id)));
  return row ?? null;
}

export async function getWithAttempts(s: ScopedTx, id: string): Promise<JobWithAttempts | null> {
  const row = await get(s, id);
  return row ? (await withAttempts(s, [row]))[0] : null;
}

/** The jobs of a post (the newest per platform first). */
export function forPost(s: ScopedTx, postId: string): Promise<JobRow[]> {
  return s.tx.select().from(publishJobs).where(and(mine(s), eq(publishJobs.postId, postId))).orderBy(desc(publishJobs.createdAt), desc(publishJobs.id));
}

export async function forPostWithAttempts(s: ScopedTx, postId: string): Promise<JobWithAttempts[]> {
  return withAttempts(s, await forPost(s, postId));
}

/** The newest job of each platform of a post. */
export async function latestPerPlatform(s: ScopedTx, postId: string): Promise<Map<string, JobRow>> {
  const out = new Map<string, JobRow>();
  for (const j of await forPost(s, postId)) if (!out.has(j.platform)) out.set(j.platform, j);
  return out;
}

/** A new queued job. Returns null when a live (queued/publishing) job already exists for the post and platform, or the
 *  idempotency key was used: the database refuses the second one (jobs.md §1.3). */
export async function insert(s: ScopedTx, row: { postId: string; platform: string; socialAccountId: string | null; idempotencyKey: string; postVersionHash: string; runAt: Date; checkpoint?: Checkpoint }): Promise<JobRow | null> {
  const [created] = await s.tx
    .insert(publishJobs)
    .values({ id: uuidv7(), workspaceId: s.workspaceId, state: "queued", step: 0, checkpoint: row.checkpoint ?? { seq: 1, tries: 0 }, ...row })
    .onConflictDoNothing()
    .returning();
  return created ?? null;
}

/** Changes a job only if it is still in one of `from` (guards against two writers). */
export async function update(s: ScopedTx, id: string, patch: JobPatch, from?: string[]): Promise<JobRow | null> {
  const [row] = await s.tx
    .update(publishJobs)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(and(mine(s), eq(publishJobs.id, id), from ? inArray(publishJobs.state, from) : undefined))
    .returning();
  return row ?? null;
}

/** (X1) Queued jobs waiting for a browser to come online (their checkpoint carries browserWaitSince). */
export function queuedWaitingForBrowser(s: ScopedTx): Promise<JobRow[]> {
  return s.tx
    .select()
    .from(publishJobs)
    .where(and(mine(s), eq(publishJobs.state, "queued"), sql`${publishJobs.checkpoint} ? 'browserWaitSince'`));
}

/** jobs.md §4.1: take a queued job for this worker until `until`. Null when it is not queued any more. Throws the
 *  database's unique violation when the account already has a publishing job (the caller waits and tries later). */
export async function claim(s: ScopedTx, id: string, worker: string, until: Date, startedAt: Date, socialAccountId: string): Promise<JobRow | null> {
  const [row] = await s.tx
    .update(publishJobs)
    .set({ state: "publishing", claimedBy: worker, claimExpiresAt: until, socialAccountId, startedAt, finishedAt: null, updatedAt: sql`now()` })
    .where(and(mine(s), eq(publishJobs.id, id), eq(publishJobs.state, "queued")))
    .returning();
  return row ?? null;
}

/** Keeps the lease while working; false when the job is no longer ours (the reaper took it back). */
export async function extendLease(s: ScopedTx, id: string, worker: string, until: Date): Promise<boolean> {
  const rows = await s.tx
    .update(publishJobs)
    .set({ claimExpiresAt: until })
    .where(and(mine(s), eq(publishJobs.id, id), eq(publishJobs.state, "publishing"), eq(publishJobs.claimedBy, worker)))
    .returning({ id: publishJobs.id });
  return rows.length > 0;
}

export async function addAttempt(s: ScopedTx, jobId: string, a: { at: Date; step: number; result: string; errorClass?: string | null; errorCode?: string | null; errorDetail?: string | null }): Promise<AttemptRow> {
  const [{ n }] = await s.tx.select({ n: count() }).from(publishAttempts).where(and(eq(publishAttempts.workspaceId, s.workspaceId), eq(publishAttempts.jobId, jobId)));
  const [row] = await s.tx
    .insert(publishAttempts)
    .values({ id: uuidv7(), workspaceId: s.workspaceId, jobId, n: Number(n) + 1, at: a.at, step: a.step, result: a.result, errorClass: a.errorClass ?? null, errorCode: a.errorCode ?? null, errorDetail: a.errorDetail ?? null })
    .returning();
  return row;
}

/** The daily cap's count: posts an account published since a time, plus the ones already on their way (queued or
 *  publishing), so one tick with many due posts can't go over the limit. */
export async function usedSince(s: ScopedTx, socialAccountId: string, since: Date): Promise<number> {
  const [{ n }] = await s.tx
    .select({ n: count() })
    .from(publishJobs)
    .where(
      and(
        mine(s),
        eq(publishJobs.socialAccountId, socialAccountId),
        or(and(eq(publishJobs.state, "published"), gte(publishJobs.finishedAt, since)), inArray(publishJobs.state, ["queued", "publishing"])),
      ),
    );
  return Number(n);
}

/** Jobs waiting for a login (state reconnect) on a platform. */
export function onHold(s: ScopedTx, platform: string): Promise<JobRow[]> {
  return s.tx.select().from(publishJobs).where(and(mine(s), eq(publishJobs.platform, platform), eq(publishJobs.state, "reconnect")));
}

/** One metric window of a published job (unique per job + window, so a repeat is harmless). Returns false when it was already there (the weekly window is updated instead). */
export async function addMetrics(s: ScopedTx, m: { jobId: string; window: string; takenAt: Date; reach: number; likes: number; comments: number; saves: number; shares: number; clicks: number; raw: unknown; source?: "api" | "browser" }): Promise<boolean> {
  const engaged = m.likes + m.comments + m.saves + m.shares;
  const rate = m.reach ? Math.round((engaged / m.reach) * 10_000) / 100 : 0;
  const rows = await s.tx
    .insert(postMetrics)
    .values({ id: uuidv7(), workspaceId: s.workspaceId, ...m, engagementRate: rate })
    .onConflictDoNothing()
    .returning({ id: postMetrics.id });
  if (rows.length || m.window !== "weekly") return rows.length > 0;
  // (B10) The weekly pull repeats: the row keeps the newest numbers.
  await s.tx
    .update(postMetrics)
    .set({ takenAt: m.takenAt, reach: m.reach, likes: m.likes, comments: m.comments, saves: m.saves, shares: m.shares, clicks: m.clicks, engagementRate: rate, raw: m.raw, source: m.source ?? "api" })
    .where(and(eq(postMetrics.workspaceId, s.workspaceId), eq(postMetrics.jobId, m.jobId), eq(postMetrics.window, "weekly")));
  return true;
}
