/* AI tables (A1, specs/ai/architecture.md §5, §6, §8, §13): the usage meter (reserve → record), runs (results and the
   `ai` queue's job records), the result cache and the global monthly total. Money is in micro-dollars. */
import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { aiCache, aiRuns, aiSpendGlobal, aiUsage, usageEvents, workspaces } from "../schema";
import type { ScopedTx } from "../scope";

export type AiUsageRow = typeof aiUsage.$inferSelect;
export type AiRunRow = typeof aiRuns.$inferSelect;

/* ---------- meter ---------- */

export type ReserveInput = {
  id: string;
  memberId: string | null;
  task: string;
  provider: string;
  model: string;
  estimateMicros: number;
  at: Date;
  /** Start of the workspace's local day and month (the caps' periods). */
  dayStart: Date;
  monthStart: Date;
  /** UTC "YYYY-MM": the global cap's month. */
  globalPeriod: string;
  caps: { dayMicros: number; monthMicros: number; globalMicros: number };
  /** (B11a) The free trial's hidden cap: everything spent since the trial started (reported as the month's cap). */
  trial?: { since: Date; micros: number } | null;
  runId?: string | null;
  jobId?: string | null;
  requestId?: string | null;
};

export type ReserveResult = { ok: true } | { ok: false; reason: "day" | "month" | "global"; spentMicros: number; capMicros: number };

/** What counts against a cap: the real cost of recorded calls, the estimate of calls still running. */
const counted = sql<number>`case when ${aiUsage.status} = 'reserved' then ${aiUsage.estimateMicros} else ${aiUsage.costMicros} end`;

/** Spend of the workspace since `dayStart` and since `monthStart` (reservations included). */
export async function spend(s: ScopedTx, dayStart: Date, monthStart: Date): Promise<{ day: number; month: number }> {
  const from = dayStart < monthStart ? dayStart : monthStart;
  const [r] = await s.tx
    .select({
      day: sql<string>`coalesce(sum(${counted}) filter (where ${aiUsage.at} >= ${dayStart.toISOString()}::timestamptz), 0)`,
      month: sql<string>`coalesce(sum(${counted}) filter (where ${aiUsage.at} >= ${monthStart.toISOString()}::timestamptz), 0)`,
    })
    .from(aiUsage)
    .where(and(eq(aiUsage.workspaceId, s.workspaceId), sql`${aiUsage.at} >= ${from.toISOString()}::timestamptz`));
  return { day: Number(r?.day ?? 0), month: Number(r?.month ?? 0) };
}

/** Holds an estimate if it fits under the day, month and global caps. Serialized per workspace (an advisory lock for
 *  the transaction) and, for the global total, by the conditional update of its row; so two parallel calls can never
 *  both pass a cap that only one of them fits. The reservation is visible to others once the transaction commits. */
export async function reserve(s: ScopedTx, r: ReserveInput): Promise<ReserveResult> {
  await s.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"cb-ai-meter:" + s.workspaceId}, 0))`);
  const now = await spend(s, r.dayStart, r.monthStart);
  if (now.day + r.estimateMicros > r.caps.dayMicros) return { ok: false, reason: "day", spentMicros: now.day, capMicros: r.caps.dayMicros };
  if (now.month + r.estimateMicros > r.caps.monthMicros) return { ok: false, reason: "month", spentMicros: now.month, capMicros: r.caps.monthMicros };
  if (r.trial) {
    const spent = (await spend(s, r.trial.since, r.trial.since)).month;
    if (spent + r.estimateMicros > r.trial.micros) return { ok: false, reason: "month", spentMicros: spent, capMicros: r.trial.micros };
  }

  await s.tx.insert(aiSpendGlobal).values({ period: r.globalPeriod, micros: 0 }).onConflictDoNothing();
  const held = await s.tx
    .update(aiSpendGlobal)
    .set({ micros: sql`${aiSpendGlobal.micros} + ${r.estimateMicros}`, updatedAt: r.at })
    .where(and(eq(aiSpendGlobal.period, r.globalPeriod), sql`${aiSpendGlobal.micros} + ${r.estimateMicros} <= ${r.caps.globalMicros}`))
    .returning({ micros: aiSpendGlobal.micros });
  if (!held.length) {
    const [g] = await s.tx.select({ micros: aiSpendGlobal.micros }).from(aiSpendGlobal).where(eq(aiSpendGlobal.period, r.globalPeriod));
    return { ok: false, reason: "global", spentMicros: g?.micros ?? 0, capMicros: r.caps.globalMicros };
  }

  await s.tx.insert(aiUsage).values({
    id: r.id,
    workspaceId: s.workspaceId,
    memberId: r.memberId,
    task: r.task,
    provider: r.provider,
    model: r.model,
    status: "reserved",
    estimateMicros: r.estimateMicros,
    globalPeriod: r.globalPeriod,
    runId: r.runId ?? null,
    jobId: r.jobId ?? null,
    requestId: r.requestId ?? null,
    at: r.at,
  });
  return { ok: true };
}

export type RecordInput = {
  model: string;
  costMicros: number;
  inputTokens?: number;
  cachedTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  searches?: number;
  images?: number;
  renders?: number;
  at: Date;
};

/** Replaces a reservation's estimate with the real cost (once; a second call changes nothing). */
export async function record(s: ScopedTx, id: string, u: RecordInput): Promise<AiUsageRow | null> {
  const [before] = await s.tx.select().from(aiUsage).where(and(eq(aiUsage.id, id), eq(aiUsage.status, "reserved"))).for("update");
  if (!before) return null;
  const [row] = await s.tx
    .update(aiUsage)
    .set({
      status: "recorded",
      model: u.model,
      costMicros: Math.max(0, Math.round(u.costMicros)),
      inputTokens: u.inputTokens ?? 0,
      cachedTokens: u.cachedTokens ?? 0,
      cacheWriteTokens: u.cacheWriteTokens ?? 0,
      outputTokens: u.outputTokens ?? 0,
      searches: u.searches ?? 0,
      images: u.images ?? 0,
      renders: u.renders ?? 0,
      recordedAt: u.at,
    })
    .where(eq(aiUsage.id, id))
    .returning();
  await adjustGlobal(s, before.globalPeriod, Math.max(0, Math.round(u.costMicros)) - before.estimateMicros, u.at);
  return row ?? null;
}

/** The call never reached the provider: its estimate is given back. */
export async function release(s: ScopedTx, id: string, at: Date): Promise<boolean> {
  const [before] = await s.tx.select().from(aiUsage).where(and(eq(aiUsage.id, id), eq(aiUsage.status, "reserved"))).for("update");
  if (!before) return false;
  await s.tx.update(aiUsage).set({ status: "released", costMicros: 0, recordedAt: at }).where(eq(aiUsage.id, id));
  await adjustGlobal(s, before.globalPeriod, -before.estimateMicros, at);
  return true;
}

/** (A8 re-test 3) Gives back what a run's calls still hold: a try that died mid-call (a worker killed during a render)
 *  never records or releases its reservation, which would count against the caps for ever. Called when the run is
 *  taken over, finished or failed (also by the sweeper). Returns how many were released. */
export async function releaseRunReservations(s: ScopedTx, runId: string, at: Date): Promise<number> {
  const held = await s.tx.select().from(aiUsage).where(and(eq(aiUsage.workspaceId, s.workspaceId), eq(aiUsage.runId, runId), eq(aiUsage.status, "reserved"))).for("update");
  for (const r of held) {
    await s.tx.update(aiUsage).set({ status: "released", costMicros: 0, recordedAt: at }).where(eq(aiUsage.id, r.id));
    await adjustGlobal(s, r.globalPeriod, -r.estimateMicros, at);
  }
  return held.length;
}

async function adjustGlobal(s: ScopedTx, period: string, delta: number, at: Date) {
  if (!delta) return;
  await s.tx
    .update(aiSpendGlobal)
    .set({ micros: sql`greatest(0, ${aiSpendGlobal.micros} + ${delta})`, updatedAt: at })
    .where(eq(aiSpendGlobal.period, period));
}

/** This period's recorded spend per task (for Settings → Billing). */
export async function byTask(s: ScopedTx, from: Date): Promise<{ task: string; calls: number; costMicros: number }[]> {
  const rows = await s.tx
    .select({ task: aiUsage.task, calls: sql<string>`count(*)`, cost: sql<string>`coalesce(sum(${counted}), 0)` })
    .from(aiUsage)
    .where(and(eq(aiUsage.workspaceId, s.workspaceId), sql`${aiUsage.at} >= ${from.toISOString()}::timestamptz`, inArray(aiUsage.status, ["reserved", "recorded"])))
    .groupBy(aiUsage.task)
    .orderBy(aiUsage.task);
  return rows.map((r) => ({ task: r.task, calls: Number(r.calls), costMicros: Number(r.cost) }));
}

export function usageRows(s: ScopedTx, limit = 100): Promise<AiUsageRow[]> {
  return s.tx.select().from(aiUsage).where(eq(aiUsage.workspaceId, s.workspaceId)).orderBy(desc(aiUsage.at), desc(aiUsage.id)).limit(limit);
}

/** The global total of a month (sums only). */
export async function globalSpend(s: ScopedTx, period: string): Promise<number> {
  const [g] = await s.tx.select({ micros: aiSpendGlobal.micros }).from(aiSpendGlobal).where(eq(aiSpendGlobal.period, period));
  return g?.micros ?? 0;
}

/** True the first time a key/ref pair is seen in this workspace (notices go out once per period). */
export async function once(s: ScopedTx, key: string, ref: string, at: Date): Promise<boolean> {
  const rows = await s.tx.insert(usageEvents).values({ id: uuidv7(), workspaceId: s.workspaceId, key, amount: 1, ref, at }).onConflictDoNothing().returning({ id: usageEvents.id });
  return rows.length > 0;
}

/* ---------- runs (results and the ai queue's jobs) ---------- */

export type RunInput = {
  id?: string;
  memberId: string | null;
  task: string;
  promptVersion?: string;
  provider?: string;
  model?: string;
  inputHash?: string;
  idemKey?: string | null;
  status?: AiRunRow["status"];
  input?: unknown;
  output?: unknown;
  error?: string | null;
  at: Date;
};

export async function createRun(s: ScopedTx, r: RunInput): Promise<AiRunRow> {
  const [row] = await s.tx
    .insert(aiRuns)
    .values({
      id: r.id ?? uuidv7(),
      workspaceId: s.workspaceId,
      memberId: r.memberId,
      task: r.task,
      promptVersion: r.promptVersion ?? "",
      provider: r.provider ?? "",
      model: r.model ?? "",
      inputHash: r.inputHash ?? "",
      idemKey: r.idemKey ?? null,
      status: r.status ?? "queued",
      input: r.input ?? {},
      output: r.output ?? null,
      error: r.error ?? null,
      createdAt: r.at,
      finishedAt: r.status === "done" || r.status === "failed" ? r.at : null,
    })
    .returning();
  return row;
}

/** A queued or running job with this idempotency key (a repeat returns it instead of starting another). */
export async function activeByIdem(s: ScopedTx, idemKey: string): Promise<AiRunRow | null> {
  const [row] = await s.tx.select().from(aiRuns).where(and(eq(aiRuns.workspaceId, s.workspaceId), eq(aiRuns.idemKey, idemKey), inArray(aiRuns.status, ["queued", "running"])));
  return row ?? null;
}

/** (AWP) The week plans (`plan.week`) for any date from `from` to `to` (dates, inclusive) that are queued, running or
 *  done, newest first: a week is planned once, whoever started it (the button or ContentBee). */
export async function weekPlanRuns(s: ScopedTx, from: string, to: string): Promise<AiRunRow[]> {
  return s.tx
    .select()
    .from(aiRuns)
    .where(and(eq(aiRuns.workspaceId, s.workspaceId), eq(aiRuns.task, "plan.week"), inArray(aiRuns.status, ["queued", "running", "done"]), sql`${aiRuns.input}->>'date' between ${from} and ${to}`))
    .orderBy(desc(aiRuns.createdAt));
}

export async function getRun(s: ScopedTx, id: string): Promise<AiRunRow | null> {
  const [row] = await s.tx.select().from(aiRuns).where(and(eq(aiRuns.workspaceId, s.workspaceId), eq(aiRuns.id, id)));
  return row ?? null;
}

export async function countRunning(s: ScopedTx): Promise<number> {
  const [r] = await s.tx.select({ n: sql<string>`count(*)` }).from(aiRuns).where(and(eq(aiRuns.workspaceId, s.workspaceId), eq(aiRuns.status, "running")));
  return Number(r?.n ?? 0);
}

/** queued → running (only one worker wins), with this try as its owner and a lease. (A8 fix) A run still `running`
 *  whose lease ran out (its worker died) is taken over the same way. */
export async function startRun(s: ScopedTx, id: string, lease: { owner: string; until: Date; now: Date }): Promise<AiRunRow | null> {
  const [row] = await s.tx
    .update(aiRuns)
    .set({ status: "running", progress: sql`greatest(${aiRuns.progress}, 5)`, owner: lease.owner, leaseUntil: lease.until, starts: sql`${aiRuns.starts} + 1` })
    .where(and(eq(aiRuns.id, id), or(eq(aiRuns.status, "queued"), and(eq(aiRuns.status, "running"), or(isNull(aiRuns.leaseUntil), lt(aiRuns.leaseUntil, lease.now))))))
    .returning();
  // (A8 re-test 3) a later try (a takeover or a retry): what the earlier try still holds is given back
  if (row && row.starts > 1) await releaseRunReservations(s, id, lease.now);
  return row ?? null;
}

/** Keeps a running run's lease (false: it isn't this try's any more). */
export async function renewLease(s: ScopedTx, id: string, owner: string, until: Date): Promise<boolean> {
  const rows = await s.tx.update(aiRuns).set({ leaseUntil: until }).where(and(eq(aiRuns.id, id), eq(aiRuns.status, "running"), eq(aiRuns.owner, owner))).returning({ id: aiRuns.id });
  return rows.length > 0;
}

/** Only the try that owns a running run may change it (when `owner` is given). */
const owned = (owner?: string) => (owner ? or(eq(aiRuns.status, "queued"), eq(aiRuns.owner, owner)) : undefined);

/** (A8 re-test 3) Progress never goes back within one run: a later try (after a worker died) starts its steps again,
 *  but the run keeps the highest share reached. Returns the run's progress now (null: not this try's). */
export async function progressRun(s: ScopedTx, id: string, progress: number, owner?: string): Promise<number | null> {
  const pct = Math.max(0, Math.min(100, Math.round(progress)));
  const [row] = await s.tx
    .update(aiRuns)
    .set({ progress: sql`greatest(${aiRuns.progress}, ${pct})` })
    .where(and(eq(aiRuns.id, id), eq(aiRuns.status, "running"), owner ? eq(aiRuns.owner, owner) : undefined))
    .returning({ progress: aiRuns.progress });
  return row ? row.progress : null;
}

export async function finishRun(s: ScopedTx, id: string, r: { output: unknown; provider?: string; model?: string; promptVersion?: string; at: Date; owner?: string }): Promise<AiRunRow | null> {
  const [row] = await s.tx
    .update(aiRuns)
    .set({ status: "done", output: r.output, progress: 100, finishedAt: r.at, leaseUntil: null, ...(r.provider ? { provider: r.provider } : {}), ...(r.model ? { model: r.model } : {}), ...(r.promptVersion ? { promptVersion: r.promptVersion } : {}) })
    .where(and(eq(aiRuns.id, id), inArray(aiRuns.status, ["queued", "running"]), owned(r.owner)))
    .returning();
  if (row) await releaseRunReservations(s, id, r.at);
  return row ?? null;
}

export async function failRun(s: ScopedTx, id: string, error: string, at: Date, owner?: string): Promise<AiRunRow | null> {
  const [row] = await s.tx
    .update(aiRuns)
    .set({ status: "failed", error: error.slice(0, 500), finishedAt: at, leaseUntil: null })
    .where(and(eq(aiRuns.id, id), inArray(aiRuns.status, ["queued", "running"]), owned(owner)))
    .returning();
  if (row) await releaseRunReservations(s, id, at);
  return row ?? null;
}

/** (A8 fix) Fails a running run whose lease ran out before `before` (the sweeper; its worker is gone). */
export async function failStaleRun(s: ScopedTx, id: string, error: string, before: Date, at: Date): Promise<AiRunRow | null> {
  const [row] = await s.tx
    .update(aiRuns)
    .set({ status: "failed", error: error.slice(0, 500), finishedAt: at, leaseUntil: null })
    .where(and(eq(aiRuns.id, id), eq(aiRuns.status, "running"), or(isNull(aiRuns.leaseUntil), lt(aiRuns.leaseUntil, before))))
    .returning();
  if (row) await releaseRunReservations(s, id, at);
  return row ?? null;
}

/** Back to queued (a job retried by the queue after a passing failure). */
export async function requeueRun(s: ScopedTx, id: string, owner?: string): Promise<void> {
  // (A8 re-test 3) the progress reached stays (it never goes back within one run)
  await s.tx.update(aiRuns).set({ status: "queued", owner: null, leaseUntil: null }).where(and(eq(aiRuns.id, id), eq(aiRuns.status, "running"), owner ? eq(aiRuns.owner, owner) : undefined));
}

/* ---------- result cache ---------- */

export async function cacheGet<T = unknown>(s: ScopedTx, key: string, now: Date): Promise<T | null> {
  const [row] = await s.tx.select({ value: aiCache.value }).from(aiCache).where(and(eq(aiCache.workspaceId, s.workspaceId), eq(aiCache.key, key), gt(aiCache.expiresAt, now)));
  return (row?.value as T) ?? null;
}

export async function cachePut(s: ScopedTx, key: string, value: unknown, expiresAt: Date, at: Date): Promise<void> {
  await s.tx
    .insert(aiCache)
    .values({ workspaceId: s.workspaceId, key, value, expiresAt, createdAt: at })
    .onConflictDoUpdate({ target: [aiCache.workspaceId, aiCache.key], set: { value, expiresAt, createdAt: at } });
}

/** The workspace's brain version (part of cache keys). */
export async function brainVersion(s: ScopedTx): Promise<number> {
  const [r] = await s.tx.select({ v: workspaces.brainVersion }).from(workspaces).where(eq(workspaces.id, s.workspaceId));
  return r?.v ?? 0;
}
