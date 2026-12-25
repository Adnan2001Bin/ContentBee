/* (AD2) The admin's AI usage and cost page and the cost alerts: plain names for the agents (the `task` of a usage
   record), the date range, and which alerts a day's spend passed. Pure. Money is in US dollars, the unit the usage
   records are kept in (rules/ai.ts AI_COST_CURRENCY); days are UTC days, like the cost-report command. */
import type { AiAlerts } from "./system-settings";

/** What each AI task is, in plain words (packages/ai `AiTask`; its test checks none is missing). A task not listed shows
 *  its own id. */
export const AI_TASK_LABELS = {
  "post.generate": "Writer: posts",
  "post.rewrite": "Writer: rewrites and translations",
  "post.review": "Reviewer",
  "research.run": "Research",
  "trend.check": "Trend check",
  "trends.suggest": "Trend sources",
  "plan.week": "Planner: weeks",
  "plan.campaign": "Planner: campaigns",
  "chat.reply": "Telegram assistant",
  "comment.reply": "Comment replies",
  "learn.lessons": "Learning report",
  "photo.read": "Photo reading",
  "website.read": "Website reading",
  "image.analyze": "Product photo analysis",
  "image.cutout": "Background removal",
  "image.scene": "Image scenes",
  "video.storyboard": "Video storyboards",
  "video.render": "Video rendering",
} as const satisfies Record<string, string>;
export const aiTaskLabel = (task: string): string => (AI_TASK_LABELS as Record<string, string>)[task] ?? task;

export const AI_RANGE_MAX_DAYS = 366;
const DAY = 864e5;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** The page's range: the days asked for (both included), else the last 30 days up to today. A text says what is wrong. */
export function aiRange(input: { from?: string; to?: string }, now: Date): { from: string; to: string; days: number } | { problem: string } {
  const to = input.to ?? utcDay(now);
  if (!isDay(to)) return { problem: "Pick a real end date." };
  const from = input.from ?? utcDay(new Date(Date.parse(`${to}T00:00:00Z`) - 29 * DAY));
  if (!isDay(from)) return { problem: "Pick a real start date." };
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
  if (days < 1) return { problem: "The start must be before the end." };
  if (days > AI_RANGE_MAX_DAYS) return { problem: `At most ${AI_RANGE_MAX_DAYS} days at once.` };
  return { from, to, days };
}

/** Every day of the range, a missing one as 0 (so a chart never skips a quiet day). */
export function fillDays(from: string, to: string, have: readonly { day: string; cost: number }[]): { day: string; cost: number }[] {
  const by = new Map(have.map((d) => [d.day, d.cost]));
  const out: { day: string; cost: number }[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY) {
    const day = utcDay(new Date(t));
    out.push({ day, cost: by.get(day) ?? 0 });
  }
  return out;
}

/* ---------- cost alerts ---------- */

export type AiCostAlert = { scope: "total" | "workspace"; workspaceId: string | null; name: string; day: string; spentUsd: number; limitUsd: number };

/** The alerts a day's spend passed: the total first, then the workspaces, the biggest first. Reaching a limit counts. */
export function aiCostAlerts(limits: AiAlerts, day: string, spend: { totalUsd: number; workspaces: readonly { id: string; name: string; usd: number }[] }): AiCostAlert[] {
  const out: AiCostAlert[] = [];
  if (limits.totalDailyUsd !== null && spend.totalUsd >= limits.totalDailyUsd) out.push({ scope: "total", workspaceId: null, name: "All workspaces together", day, spentUsd: spend.totalUsd, limitUsd: limits.totalDailyUsd });
  if (limits.workspaceDailyUsd !== null) {
    const limit = limits.workspaceDailyUsd;
    for (const w of [...spend.workspaces].filter((x) => x.usd >= limit).sort((a, b) => b.usd - a.usd)) out.push({ scope: "workspace", workspaceId: w.id, name: w.name, day, spentUsd: w.usd, limitUsd: limit });
  }
  return out;
}
