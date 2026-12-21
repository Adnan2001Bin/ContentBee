/* (AWP, DECISIONS 2026-12-21) The automatic weekly plan: after a workspace's weekly research, ContentBee plans next
   week by itself with the same `plan.week` job as "Generate next week" (a click and the automatic run never make two
   plans for one week). Pure decisions shared by the worker, the API and the tests: which week is "next week" (from the
   region's week start, never a fixed weekday), whether the plan runs or why it skips, and the Telegram summary's
   platform counts. */
import type { WorkspaceRegion } from "../markets/types";
import type { WallTime } from "../types";
import { addDays, weekDates } from "./region";
import { PLAN_LAST_HOUR, PLAN_MAX_PER_DAY } from "./strategy";

/** Why the automatic plan didn't run (the worker's log says it). */
export type AutoPlanSkip = "off" | "paused" | "no_platform" | "no_posts_left" | "planned" | "enough_posts";

/** A post a day: a week that already holds this many posts needs no plan. */
export const AUTO_PLAN_ENOUGH = 7;

/** The first day of the week after the one holding `today`, from the region's week start. */
export const nextWeekStart = (today: string, weekStart: WorkspaceRegion["weekStart"]): string => addDays(weekDates(today, weekStart)[0], 7);

/** The first day of the week holding `date` (the key a week's plan is known by: the button and ContentBee use it). */
export const weekKey = (date: string, weekStart: WorkspaceRegion["weekStart"]): string => weekDates(date, weekStart)[0];

export type AutoPlanFacts = {
  /** The workspace's "Plan next week automatically" setting. */
  on: boolean;
  /** Next week's seven dates. */
  days: string[];
  /** The dates of the posts already on next week (one per post). */
  existing: string[];
  /** Next week already has a plan: one is being made, or a finished one's posts are still there. */
  planned: boolean;
  pausedForever: boolean;
  /** Posting is paused until this wall time (null: not paused). */
  pausedUntil: WallTime | null;
  /** Platforms from the registry with a connected account. */
  connected: number;
  /** Posts the workspace's plan still allows this month (null: no limit known). */
  postsLeft: number | null;
};

/** How many more posts the week takes under the planner's limit per day. */
export function weekRoom(days: string[], existing: string[]): number {
  return days.reduce((n, d) => n + Math.max(0, PLAN_MAX_PER_DAY - existing.filter((x) => x === d).length), 0);
}

export type AutoPlanDecision = { go: true } | { go: false; skip: AutoPlanSkip; why: string };

/** The log's words for each skip (logs are for the team running ContentBee, not shown to customers). */
export const AUTO_PLAN_WHY: Record<AutoPlanSkip, string> = {
  off: "the workspace turned “Plan next week automatically” off",
  paused: "posting is paused for all of next week",
  no_platform: "no platform is connected",
  no_posts_left: "the workspace's plan has no posts left this month",
  planned: "next week already has a plan",
  enough_posts: "next week already has enough posts",
};

const skip = (s: AutoPlanSkip): AutoPlanDecision => ({ go: false, skip: s, why: AUTO_PLAN_WHY[s] });

/** Whether ContentBee plans next week now, or why not. A pause that ends before next week's last posting hour still
 *  plans (the planner leaves the paused days empty). */
export function autoPlanDecision(f: AutoPlanFacts): AutoPlanDecision {
  if (!f.on) return skip("off");
  const last = `${f.days[f.days.length - 1]}T${String(PLAN_LAST_HOUR).padStart(2, "0")}:00`;
  if (f.pausedForever || (f.pausedUntil !== null && f.pausedUntil >= last)) return skip("paused");
  if (f.connected < 1) return skip("no_platform");
  if (f.postsLeft !== null && f.postsLeft <= 0) return skip("no_posts_left");
  if (f.planned) return skip("planned");
  if (f.existing.length >= AUTO_PLAN_ENOUGH || weekRoom(f.days, f.existing) === 0) return skip("enough_posts");
  return { go: true };
}

/** The summary's platform counts: how many planned posts go to each platform, in `order` (the registry's order). */
export function platformCounts(posts: { platforms: string[] }[], order: string[]): { id: string; count: number }[] {
  return order.map((id) => ({ id, count: posts.filter((p) => p.platforms.includes(id)).length })).filter((x) => x.count > 0);
}

/** The audit line when the workspace's "Plan next week automatically" setting changes (the API and the mock). */
export const planNextWeekAudit = (on: boolean) => (on ? "Turned on “Plan next week automatically”" : "Turned off “Plan next week automatically”");
