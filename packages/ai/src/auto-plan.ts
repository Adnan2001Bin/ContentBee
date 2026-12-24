/* The automatic weekly plan (AWP, DECISIONS 2026-12-21): after a workspace's weekly research, ContentBee plans NEXT
   week by itself with the same `plan.week` job and idempotency key as "Generate next week", so a click and the
   automatic run never make two plans for one week (and a week that already has a plan is never planned again).
   It skips, and says why, when the workspace's "Plan next week automatically" setting is off, posting is paused for
   all of next week, no platform is connected, the workspace's plan has no posts left this month, next week already has
   a plan, or it already has enough posts (shared/rules/auto-plan.ts decides). With the AI on it is an AI job (the
   strategy agent, metered and capped like the button's), started only where the weekly research runs by itself
   (AI_RESEARCH_AUTORUN: a local worker never spends AI money on its own); with the AI off the rule planner plans at
   once. The planned posts are idea posts like the button's: the quality gate, the per-platform Autopilot/Approval
   rules and Autopilot's pre-write apply as usual; they are marked "Planned by ContentBee" (`plan.auto`), the audit
   log says so, and the approvers get a Telegram summary with a link to that week (the `week_planned` notice). */
import type { Clock } from "@contentbee/config";
import { accountsRepo, billingRepo, automationRepo, postsRepo, systemRepo, withSystem, withWorkspace, workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { markets } from "@contentbee/shared/markets/registry";
import { registry } from "@contentbee/shared/platforms/registry";
import { autoPlanDecision, nextWeekStart, type AutoPlanFacts, type AutoPlanSkip } from "@contentbee/shared/rules/auto-plan";
import { dayKey, instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { addDays, weekDates } from "@contentbee/shared/rules/region";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { inlineJob, startJob } from "./jobs";
import type { AiNotifier } from "./meter";
import { planWeekRun, weekHasPlan, type WeekOutcome } from "./plan-run";
import { RESEARCH_HOUR, researchSweep, researchSweepOff, weekStartInstant } from "./research-run";
import type { AiRuntime } from "./runtime";
import { trendCheckSweep, type TrendCheckSweepResult } from "./trend-check-run";

export type AutoPlanDeps = { db: Db; clock: Clock; rt: AiRuntime | null; notifier: AiNotifier | null };

/** One workspace's automatic plan: started (an AI job), planned (the rule planner, done), skipped (with why), or
 *  failed (an unexpected error; the next sweep tries again). */
export type AutoPlanResult = { workspaceId: string; week: string; outcome: "started" | "planned" | "skipped" | "failed"; skip?: AutoPlanSkip; why?: string; jobId?: string; count?: number };

const firstOfNextMonth = (date: string) => {
  const [y, m] = date.slice(0, 7).split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

/** What the decision needs, read inside the workspace: next week (from the region's week start), its posts, whether it
 *  has a plan, the setting, the pause, connected platforms (from the registry) and the posts the plan still allows
 *  this month (the month next week starts in; posts on the calendar count until B11's usage meter replaces it). */
export async function autoPlanFacts(s: ScopedTx, now: Date): Promise<{ week: string; facts: AutoPlanFacts }> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new Error("auto plan: the workspace is gone");
  const region = regionOfStored(w, markets.regions());
  const tz = region.timezone;
  const week = nextWeekStart(dayKey(now, tz), region.weekStart);
  const days = weekDates(week, region.weekStart);
  const at = (date: string) => wallTimeToInstant(`${date}T00:00`, tz);
  const rows = await postsRepo.list(s, { from: at(days[0]), to: at(addDays(days[6], 1)) });
  const existing = rows.filter((r) => r.scheduledAt).map((r) => dayKey(r.scheduledAt!, tz));
  const planned = await weekHasPlan(s, days, new Set(rows.map((r) => r.id)));
  const rules = await automationRepo.rules(s);
  const accounts = new Set((await accountsRepo.list(s)).map((a) => a.platform));
  const connected = registry.enabled().filter((m) => accounts.has(m.id)).length;
  const limit = (await workspacesRepo.planLimits(s)).posts;
  const month = `${days[0].slice(0, 7)}-01`;
  // (B11a) a billed workspace: posts left this period (plan credits, then top-ups), and during the trial its week plans
  const allowance = await billingRepo.allowance(s);
  const trialPlans = await billingRepo.trialRunsLeft(s, "plan.week");
  const used = allowance.enforce ? 0 : typeof limit === "number" ? (await postsRepo.list(s, { from: at(month), to: at(firstOfNextMonth(month)) })).length : 0;
  const pausedUntil = !w.pausedForever && w.pausedUntil && w.pausedUntil.getTime() > now.getTime() ? instantToWallTime(w.pausedUntil, tz) : null;
  return { week, facts: { on: rules?.planNextWeek ?? true, days, existing, planned, pausedForever: !!w.pausedForever, pausedUntil, connected, postsLeft: trialPlans === 0 ? 0 : allowance.enforce ? allowance.posts.left : typeof limit === "number" ? limit - used : null } };
}

/** Plans next week for one workspace when the decision allows: the AI job (joined when the button's is running), or
 *  the rule planner right away (AI off). The job's input and key are the button's: `{date: <week's first day>}`. */
export async function autoPlanOne(d: AutoPlanDeps, workspaceId: string): Promise<AutoPlanResult> {
  const now = d.clock.now();
  const { week, facts } = await withWorkspace(d.db, workspaceId, (s) => autoPlanFacts(s, now));
  const decision = autoPlanDecision(facts);
  if (!decision.go) return { workspaceId, week, outcome: "skipped", skip: decision.skip, why: decision.why };
  const ref = { workspaceId, memberId: null };
  if (d.rt) {
    const job = await startJob(d.rt, ref, "plan.week", { date: week }, `week:${week}`);
    return { workspaceId, week, outcome: "started", jobId: job.id };
  }
  const job = await inlineJob({ db: d.db, clock: d.clock }, ref, "plan.week", { date: week }, `week:${week}`, (runId) => planWeekRun({ db: d.db, now: () => d.clock.now(), rt: null, notifier: d.notifier }, { ...ref, runId, auto: true }, week));
  return { workspaceId, week, outcome: "planned", jobId: job.id, count: (job.result as WeekOutcome | null)?.count ?? 0 };
}

/** This week's research is done: it's past RESEARCH_HOUR on the region's week-start day (or later that week) and a
 *  report was made since the week started. */
export function researchDoneThisWeek(now: Date, w: { timezone: string | null; weekStart: string | null; lastAt: Date | null }): boolean {
  const start = weekStartInstant(now, w.timezone || "UTC", w.weekStart || "monday");
  if (now.getTime() < start.getTime() + RESEARCH_HOUR * 3_600_000) return false;
  return !!w.lastAt && w.lastAt.getTime() >= start.getTime();
}

/** The worker's hourly catch-up: every active workspace whose weekly research is done this week gets its automatic
 *  plan (each is idempotent: a planned week skips as "planned"). Results say what happened, skips say why. */
export async function autoPlanSweep(d: AutoPlanDeps, systemDb: Db, opts: { limit?: number } = {}): Promise<AutoPlanResult[]> {
  const now = d.clock.now();
  const all = await withSystem(systemDb, (s) => systemRepo.autoPlanCandidates(s, now, opts.limit ?? 500));
  const out: AutoPlanResult[] = [];
  for (const w of all) {
    if (!w.active || !researchDoneThisWeek(now, w)) continue;
    out.push(await autoPlanOne(d, w.workspaceId).catch((e: unknown): AutoPlanResult => ({ workspaceId: w.workspaceId, week: "", outcome: "failed", why: e instanceof Error ? e.message : String(e) })));
  }
  return out;
}

export type WeeklyTickResult = { research: { started?: number; made?: number; waiting?: number; off?: true; error?: string }; plans: AutoPlanResult[] | { error: string } | { off: true }; /** (R3) */ trendChecks: TrendCheckSweepResult[] | { error: string } | { off: true } };

/** The weekly part of the worker's hourly maintenance: the research on each region's week-start day (the AI's, only
 *  with `autorun`; else nothing that costs money; the simple version when the AI is off), then next week's plan where
 *  the research is done, then (R3) the twice-weekly trend check where its window is due (same autorun rule). The e2e
 *  server's test route runs the same. */
export async function weeklyTick(d: { ai: AiRuntime | null; db: Db; systemDb: Db; clock: Clock; notifier: AiNotifier | null; autorun: boolean; trendCheckFast?: boolean }): Promise<WeeklyTickResult> {
  if (d.ai && !d.autorun) return { research: { off: true }, plans: { off: true }, trendChecks: { off: true } };
  const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const research = d.ai
    ? await researchSweep(d.ai, d.systemDb).catch((e: unknown) => ({ error: msg(e) }))
    : await researchSweepOff(d.db, d.systemDb, d.clock.now()).catch((e: unknown) => ({ error: msg(e) }));
  const plans = await autoPlanSweep({ db: d.db, clock: d.clock, rt: d.ai, notifier: d.notifier }, d.systemDb).catch((e: unknown) => ({ error: msg(e) }));
  const trendChecks = await trendCheckSweep({ db: d.db, clock: d.clock, rt: d.ai, notifier: d.notifier }, d.systemDb, { fast: !!d.trendCheckFast }).catch((e: unknown) => ({ error: msg(e) }));
  return { research, plans, trendChecks };
}
