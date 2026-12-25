/* (AD2) The admin AI usage and cost page: the usage records over a range of UTC days, by day, model, agent and
   workspace, with the cost per post (the same numbers as the cost-report command), and today against the daily alerts. */
import type { z } from "zod";
import { adminBusinessRepo, aiUsageBetween, withSystem } from "@contentbee/db";
import type { AdminAiSchema } from "@contentbee/shared/contract";
import { AI_COST_CURRENCY } from "@contentbee/shared/rules/ai";
import { aiRange, fillDays } from "@contentbee/shared/rules/ai-usage";
import { HttpError } from "../errors";
import type { AdminDeps } from "./gate";
import { aiAlertView } from "./services";

/** Workspaces in the "most expensive" list. */
export const TOP_WORKSPACES = 20;
/** Costs are shown to a tenth of a cent (one AI call can cost less than a cent). */
const usd = (v: number) => Math.round(v * 1e4) / 1e4;

export async function aiUsage(d: AdminDeps, q: { from?: string; to?: string }): Promise<z.infer<typeof AdminAiSchema>> {
  const now = d.clock.now();
  const range = aiRange(q, now);
  if ("problem" in range) throw new HttpError("invalid", range.problem, { range: range.problem });
  const { aiAlerts } = await d.services.settings.get();
  const { r, today } = await withSystem(d.db, async (s) => ({ r: await aiUsageBetween(s, range.from, range.to, TOP_WORKSPACES), today: await adminBusinessRepo.aiToday(s, aiAlerts, now) }));
  const per = (v: number | null) => (v === null ? null : usd(v));
  return {
    from: range.from,
    to: range.to,
    currency: AI_COST_CURRENCY,
    total: { ...r.total, cost: usd(r.total.cost), perPost: per(r.total.perPost) },
    daily: fillDays(range.from, range.to, r.daily.map((x) => ({ day: x.day, cost: usd(x.cost) }))),
    byModel: r.byModel.map((x) => ({ ...x, cost: usd(x.cost) })),
    byTask: r.byTask.map((x) => ({ ...x, cost: usd(x.cost) })),
    workspaces: r.workspaces.map((x) => ({ ...x, cost: usd(x.cost), perPost: per(x.perPost) })),
    workspaceCount: r.workspaceCount,
    today: { day: today.day, cost: usd(today.totalUsd), limits: aiAlerts, alerts: today.alerts.map(aiAlertView) },
  };
}
