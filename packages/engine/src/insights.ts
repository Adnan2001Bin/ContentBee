/* (R2, owner decision 2026-12-22) The business's own insights on the server side: which own accounts are due a read
   (shared/rules/insights.ts decides, at trend reading's pace and inside its budget and stops), the read-only
   `readInsights` job for one of them, and what happens with an answer: cleaned again, the online hours moved into the
   workspace's time zone, stored as a snapshot "from your browser", the followers count added to the account's day (for
   accounts linked through the browser, which have no API numbers), and analytics rebuilt so the best-time grid and the
   insights take it in at once. */
import { accountsRepo, analyticsRepo, browserRepo, insightsRepo, type ScopedTx } from "@contentbee/db";
import { parseResult, type JobBody, type InsightsData } from "@contentbee/shared/rules/browser-protocol";
import { dayKey } from "@contentbee/shared/rules/format";
import { cleanInsights, hasNumbers, INSIGHTS_DEFAULTS, insightsPlatforms, planNextInsights, refreshMsOf, shiftHours, type InsightsPlan, type InsightsTarget } from "@contentbee/shared/rules/insights";
import type { TrendPace } from "@contentbee/shared/rules/trends";
import { scannedAssetId } from "./browser";
import type { Engine } from "./deps";
import { rebuildIn } from "./analytics";

export type OnlineDevice = { id: string; loggedIn: Record<string, boolean>; accounts: { platform: string; id: string }[] };

export type InsightsState = { on: boolean; targets: (InsightsTarget & { name: string })[]; refreshMs: number; plan: InsightsPlan };

/** The own accounts that can be read, when each was last tried, and the planner's answer. `online`: the browsers of
 *  the workspace that are online and know `readInsights`. */
export async function insightsState(
  e: Engine,
  s: ScopedTx,
  base: { now: Date; hour: number; on: boolean; stopped: string[]; pagesToday: Record<string, number>; pace: TrendPace; nextAt: Date | null; openJob: boolean; publishSoon: boolean; online: OnlineDevice[] },
): Promise<InsightsState> {
  const fast = !!e.browser?.config.trends?.fast;
  const refreshMs = refreshMsOf(fast);
  const tried = await insightsRepo.lastAttempts(s);
  const targets: (InsightsTarget & { name: string })[] = [];
  for (const p of insightsPlatforms()) {
    const a = await accountsRepo.forPlatform(s, p);
    if (!a || !/^[\w.:-]+$/.test(a.externalId) || a.externalId.length > 100) continue;
    const inBrowser = base.online.some((d) => d.accounts.some((x) => x.platform === p && x.id === a.externalId));
    targets.push({ platform: p, accountId: a.id, externalId: a.externalId, name: a.name, lastAttemptAt: tried.get(p)?.getTime() ?? null, inBrowser });
  }
  const plan = planNextInsights({
    now: base.now.getTime(),
    hour: base.hour,
    on: base.on,
    targets,
    stopped: base.stopped,
    pagesToday: base.pagesToday,
    pace: base.pace,
    refreshMs,
    nextAt: base.nextAt?.getTime() ?? null,
    openJob: base.openJob,
    publishSoon: base.publishSoon,
    browserOnline: base.online.length > 0,
  });
  return { on: base.on, targets, refreshMs, plan };
}

/** The job body for one own account: its ids from the workspace, the Facebook Page's asset id from the browser's scan. */
export async function insightsJob(s: ScopedTx, read: InsightsTarget, deviceId: string, o: { maxPages: number; pace: TrendPace; resumedAt?: string; day: string }): Promise<JobBody | null> {
  const a = await accountsRepo.forPlatform(s, read.platform);
  if (!a || a.externalId !== read.externalId) return null;
  const assetId = await scannedAssetId(s, read.platform, a.externalId, deviceId);
  return {
    kind: "readInsights",
    platform: read.platform as "facebook",
    account: { id: a.externalId, name: a.name.slice(0, 200), handle: (a.handle ?? "").slice(0, 100), ...(assetId && /^[\w.:-]+$/.test(assetId) ? { assetId } : {}) },
    maxPages: o.maxPages,
    pauseMs: { min: o.pace.pauseMinMs, max: o.pace.pauseMaxMs },
    dailyPages: o.pace.dailyPages,
    day: o.day,
    ...(o.resumedAt ? { resumedAt: o.resumedAt } : {}),
  };
}

/** A finished insights read: cleaned again and stored (nothing when it found no numbers), the followers count on the
 *  account's day for a browser-linked account, old snapshots pruned, analytics rebuilt. */
export async function storeInsights(s: ScopedTx, job: browserRepo.JobRow, now: Date, tz: string): Promise<{ stored: boolean }> {
  const body = job.body as Extract<JobBody, { kind: "readInsights" }>;
  const raw = parseResult("readInsights", job.result) as InsightsData | null;
  if (!raw) return { stored: false };
  const d = cleanInsights(raw, body.platform);
  if (!hasNumbers(d)) return { stored: false };
  const hours = d.activeHours ? shiftHours(d.activeHours.hours, d.activeHours.tz, tz, now) : null;
  await insightsRepo.add(s, {
    jobId: job.id,
    platform: body.platform,
    periodDays: d.periodDays ?? null,
    reach: d.reach ?? null,
    engaged: d.engaged ?? null,
    followers: d.followers ?? null,
    followersChange: d.followersChange ?? null,
    profileVisits: d.profileVisits ?? null,
    activeHours: hours,
    activeDays: d.activeHours?.days ?? null,
    formats: d.formats ?? [],
    topPosts: d.topPosts ?? [],
    sources: d.sources,
    notes: d.notes ?? [],
    readAt: now,
  });
  // the followers count on today's account row, only for an account linked through the browser (an API-linked
  // account's day rows come from the platform's API and are never overwritten)
  const acc = await accountsRepo.forPlatform(s, body.platform);
  if (acc?.link === "browser" && d.followers !== undefined) {
    const day = dayKey(now, tz);
    const old = (await analyticsRepo.accountDays(s, day)).find((r) => r.platform === body.platform && r.day === day);
    await analyticsRepo.upsertAccountDay(s, { platform: body.platform, day, followers: d.followers, reach: old?.reach ?? 0, engagement: old?.engagement ?? 0, linkClicks: old?.linkClicks ?? 0 });
  }
  await insightsRepo.prune(s, new Date(now.getTime() - INSIGHTS_DEFAULTS.keepMs));
  await rebuildIn(s, now);
  return { stored: true };
}
