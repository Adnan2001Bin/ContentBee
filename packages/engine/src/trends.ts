/* (R1, owner decision 2026-12-22) Trend reading on the server side: the planner that spaces read-only trend jobs over
   hours for each workspace (shared/rules/trends.ts decides), what happens with an answer (signals stored, cleaned again;
   a checkpoint/warning/login wall/block stops that platform with a notice in the app and on Telegram), and the signals
   as research and the Research page use them.

   (R2) The same planner also starts the business's own insights reads (insights.ts) when one is due: they go first,
   share the one-job-at-a-time, the gap, the reading hours, the daily page budget and the stops.

   Pace is enforced here AND in the extension: one trend job at a time per workspace (and one job at a time per browser
   in the gateway, publishing first), a random gap between jobs, reading hours, a daily page limit per platform, no read
   close to a post's time, and a stop that holds until the owner presses Resume. */
import { accountsRepo, auditRepo, browserRepo, notificationsRepo, postsRepo, trendsRepo, withSystem, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { COMMENTS_MIN_VERSION, INSIGHTS_MIN_VERSION, parseResult, TRENDS_MIN_VERSION, versionAtLeast, type JobBody } from "@contentbee/shared/rules/browser-protocol";
import { commentsStopNoticeText } from "@contentbee/shared/rules/comments";
import { insightsStopNoticeText } from "@contentbee/shared/rules/insights";
import { deviceOnline, noticeAccepted } from "@contentbee/shared/rules/browser-route";
import { instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { addDays } from "@contentbee/shared/rules/region";
import { checkPicks, cleanTrendItem, hookOf, isTrendStop, jobGap, planNextRead, stopNoticeText, TREND_DEFAULTS, trendPace, trendTargets, type PlanResult, type PlanWait, type TrendPace, type TrendTarget } from "@contentbee/shared/rules/trends";
import type { Engine } from "./deps";
import { flush, outbox } from "./publish";
import { insightsJob, insightsState, storeInsights, type InsightsState, type OnlineDevice } from "./insights";
import { commentsJob, commentsState, storeComments, type CommentsState } from "./comments";

/** The audit action of a stop (one per stop) and the notification kind. */
export const TREND_STOP_ACTION = "trends.stopped";
export const TREND_NOTICE_KIND = "trends_stopped";

export function paceOf(e: Pick<Engine, "browser">): TrendPace {
  const t = e.browser?.config.trends;
  // TREND_FAST (dev tests only, refused in production): short pauses and gaps, any hour
  return trendPace({ dailyPages: t?.dailyPages, fast: !!t?.fast });
}

export type TrendState = {
  on: boolean;
  settings: trendsRepo.Settings;
  targets: (TrendTarget & { lastReadAt: number | null })[];
  pagesToday: Record<string, number>;
  dayStart: Date;
  /** (R2 fix) The workspace's local day (YYYY-MM-DD): the reading budget's day, sent in every read job. */
  day: string;
  hour: number;
  tz: string;
  openJob: boolean;
  publishSoon: boolean;
  online: { id: string; loggedIn: Record<string, boolean> }[];
  paired: boolean;
  pace: TrendPace;
  plan: PlanResult;
  /** (R2) The own insights' planner and accounts. */
  insights: InsightsState;
  /** (R2) Online browsers that know `readInsights`, with their scanned accounts. */
  insightsOnline: OnlineDevice[];
  /** (R4) The comment helper's planner (comments on the own recent posts). */
  comments: CommentsState;
  /** (R4) Online browsers that know `readComments`. */
  commentsOnline: OnlineDevice[];
};

/** Everything the planner and Settings need, read inside the workspace. */
export async function trendState(e: Engine, s: ScopedTx): Promise<TrendState> {
  const now = e.clock.now();
  const w = await workspacesRepo.getCurrent(s);
  const tz = w?.timezone || "UTC";
  const wall = instantToWallTime(now, tz);
  const hour = Number(wall.slice(11, 13));
  const dayStart = wallTimeToInstant(`${wall.slice(0, 10)}T00:00`, tz);
  const settings = await trendsRepo.settings(s);
  const picks = checkPicks(settings.picks).picks;
  const reads = await trendsRepo.lastReads(s);
  const targets = trendTargets(picks).map((t) => ({ ...t, lastReadAt: reads.get(t.key)?.getTime() ?? null }));
  const pagesToday = await trendsRepo.pagesSince(s, dayStart);
  const openJob = await trendsRepo.openJob(s);
  const guard = TREND_DEFAULTS.publishGuardMs;
  const soon = await postsRepo.list(s, { from: new Date(now.getTime() - 30 * 60_000), to: new Date(now.getTime() + guard), statuses: ["approved", "scheduled", "publishing"] });
  const leaseNow = e.leaseClock.now().getTime();
  const devices = await browserRepo.devices(s);
  const cfg = e.browser?.config;
  const usable = cfg?.enabled && !w?.browserPaused;
  // (LI1) and only with the notice that covers what it would open (a browser may be paired for another platform only)
  const covered = targets.every((t) => noticeAccepted(t.platform, w));
  const online = usable && covered ? devices.filter((d) => deviceOnline(d, leaseNow) && versionAtLeast(d.extVersion || "0.0.0", TRENDS_MIN_VERSION)).map((d) => ({ id: d.id, loggedIn: (d.loggedIn ?? {}) as Record<string, boolean> })) : [];
  const insightsOnline: OnlineDevice[] = usable
    ? devices
        .filter((d) => deviceOnline(d, leaseNow) && versionAtLeast(d.extVersion || "0.0.0", INSIGHTS_MIN_VERSION))
        .map((d) => ({ id: d.id, loggedIn: (d.loggedIn ?? {}) as Record<string, boolean>, accounts: ((d.accounts ?? []) as { platform: string; id: string }[]).map((a) => ({ platform: a.platform, id: a.id })) }))
    : [];
  const commentsOnline = insightsOnline.filter((d) => versionAtLeast(devices.find((x) => x.id === d.id)?.extVersion || "0.0.0", COMMENTS_MIN_VERSION));
  const pace = paceOf(e);
  const plan = planNextRead({
    now: now.getTime(),
    hour,
    on: settings.on,
    targets,
    stopped: Object.keys(settings.stops),
    pagesToday,
    pace,
    nextAt: settings.nextAt?.getTime() ?? null,
    openJob,
    publishSoon: soon.length > 0,
    browserOnline: online.length > 0,
  });
  const insights = await insightsState(e, s, { now, hour, on: settings.insightsOn, stopped: Object.keys(settings.stops), pagesToday, pace, nextAt: settings.nextAt, openJob, publishSoon: soon.length > 0, online: insightsOnline });
  const comments = await commentsState(e, s, { now, hour, on: settings.commentsOn, stopped: Object.keys(settings.stops), pagesToday, pace, nextAt: settings.nextAt, openJob, publishSoon: soon.length > 0, online: commentsOnline });
  return { on: settings.on, settings, targets, pagesToday, dayStart, day: wall.slice(0, 10), hour, tz, openJob, publishSoon: soon.length > 0, online, paired: devices.length > 0, pace, plan, insights, insightsOnline, comments, commentsOnline };
}

export type TrendPlanOutcome = { workspaceId: string; wait?: PlanWait; jobId?: string; target?: string; /** (R2) (R4) */ kind?: "readTrends" | "readInsights" | "readComments"; insightsWait?: string; commentsWait?: string };

/** Plans one workspace: (R2) an own-insights read when one is due, else a trend job for the stalest due page when the
 *  pace allows, else why not. */
export async function planTrendsFor(e: Engine, workspaceId: string): Promise<TrendPlanOutcome> {
  const out = await withWorkspace(e.db, workspaceId, async (s): Promise<TrendPlanOutcome> => {
    const st = await trendState(e, s);
    const ip = st.insights.plan;
    if ("read" in ip) {
      // the browser that has this account in its scan (the workspace's own account, never another one)
      const device = st.insightsOnline.find((d) => d.accounts.some((a) => a.platform === ip.read.platform && a.id === ip.read.externalId));
      const body = device ? await insightsJob(s, ip.read, device.id, { maxPages: ip.maxPages, pace: st.pace, resumedAt: st.settings.resumed[ip.read.platform], day: st.day }) : null;
      if (device && body) {
        const now = e.clock.now();
        const leaseNow = e.leaseClock.now().getTime();
        const { row } = await browserRepo.createJob(s, { kind: "readInsights", key: `insights:${ip.read.platform}:${Math.floor(now.getTime() / 60_000)}`, platform: ip.read.platform, socialAccountId: ip.read.accountId, deviceId: device.id, body, expiresAt: new Date(leaseNow + TREND_DEFAULTS.pickupMs) });
        await trendsRepo.save(s, { nextAt: new Date(now.getTime() + jobGap(Math.random(), st.pace)) });
        return { workspaceId, jobId: row.id, target: `${ip.read.platform}:insights`, kind: "readInsights" };
      }
    }
    const insightsWait = "wait" in ip ? ip.wait : undefined;
    // (R4) then comments on the own recent posts (same pace, budget, stops and one job at a time)
    const cp = st.comments.plan;
    if ("read" in cp) {
      const device = st.commentsOnline.find((d) => d.accounts.some((a) => a.platform === cp.read.platform && a.id === cp.read.externalId));
      const body = device ? await commentsJob(s, cp.read, { maxPages: cp.maxPages, pace: st.pace, resumedAt: st.settings.resumed[cp.read.platform], day: st.day }) : null;
      if (device && body) {
        const now = e.clock.now();
        const leaseNow = e.leaseClock.now().getTime();
        const { row } = await browserRepo.createJob(s, { kind: "readComments", key: `comments:${cp.read.platform}:${Math.floor(now.getTime() / 60_000)}`, platform: cp.read.platform, socialAccountId: cp.read.accountId, deviceId: device.id, body, expiresAt: new Date(leaseNow + TREND_DEFAULTS.pickupMs) });
        await trendsRepo.save(s, { nextAt: new Date(now.getTime() + jobGap(Math.random(), st.pace)) });
        return { workspaceId, jobId: row.id, target: `${cp.read.platform}:comments`, kind: "readComments" };
      }
    }
    const commentsWait = "wait" in cp ? cp.wait : undefined;
    if ("wait" in st.plan) return { workspaceId, wait: st.plan.wait, ...(insightsWait ? { insightsWait } : {}), ...(commentsWait ? { commentsWait } : {}) };
    const { read, maxPages } = st.plan;
    // a browser that says it is logged in to the platform (or hasn't said), the first such
    const device = st.online.find((d) => d.loggedIn[read.platform] !== false) ?? st.online[0];
    const now = e.clock.now();
    const account = await accountFor(s, read.platform);
    const resumedAt = st.settings.resumed[read.platform];
    const body: JobBody = {
      kind: "readTrends",
      platform: read.platform as "instagram",
      ...(account ? { account } : {}),
      target: { kind: read.kind, value: read.value },
      maxPages,
      pauseMs: { min: st.pace.pauseMinMs, max: st.pace.pauseMaxMs },
      dailyPages: st.pace.dailyPages,
      day: st.day,
      ...(resumedAt ? { resumedAt } : {}),
    };
    const leaseNow = e.leaseClock.now().getTime();
    const { row } = await browserRepo.createJob(s, { kind: "readTrends", key: `trends:${read.key}:${Math.floor(now.getTime() / 60_000)}`, platform: read.platform, socialAccountId: null, deviceId: device.id, body, expiresAt: new Date(leaseNow + TREND_DEFAULTS.pickupMs) });
    // the next job not before a random gap (spread over hours)
    await trendsRepo.save(s, { nextAt: new Date(now.getTime() + jobGap(Math.random(), st.pace)) });
    return { workspaceId, jobId: row.id, target: read.key, kind: "readTrends" };
  });
  if (out.jobId) e.browser?.wake?.(workspaceId);
  return out;
}

async function accountFor(s: ScopedTx, platform: string): Promise<{ id: string; name: string; handle: string } | null> {
  const a = await accountsRepo.forPlatform(s, platform);
  if (!a || !/^[\w.:-]+$/.test(a.externalId) || a.externalId.length > 100) return null;
  return { id: a.externalId, name: a.name.slice(0, 200), handle: (a.handle ?? "").slice(0, 100) };
}

/** The planner for every workspace that reads trends (the scheduler's tick and a browser connecting). */
export async function trendTick(e: Engine, only?: string[]): Promise<TrendPlanOutcome[]> {
  if (!e.browser?.config.enabled) return [];
  const all = only ? only.map((workspaceId) => ({ workspaceId })) : await withSystem(e.systemDb, (s) => trendsRepo.readingWorkspaces(s));
  const res: TrendPlanOutcome[] = [];
  for (const w of all) {
    try {
      res.push(await planTrendsFor(e, w.workspaceId));
    } catch (err) {
      e.log.error({ err, workspaceId: w.workspaceId }, "trend planner failed for a workspace");
    }
  }
  return res;
}

const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);

/** A browser answered a trend job (the gateway calls this after the answer is saved). Signals are cleaned again and
 *  stored; a stop code stops that platform (pending trend jobs withdrawn) with ONE notice in the app and on Telegram. */
export async function trendAnswer(e: Engine, job: browserRepo.JobRow): Promise<{ stored: number; stopped: boolean; /** (R4) new comments' ids */ comments?: string[] }> {
  if (job.kind !== "readTrends" && job.kind !== "readInsights" && job.kind !== "readComments") return { stored: 0, stopped: false };
  const own = job.kind === "readInsights";
  const comments = job.kind === "readComments";
  const body = job.body as Extract<JobBody, { kind: "readTrends" | "readInsights" | "readComments" }>;
  const out = outbox();
  const r = await withWorkspace(e.db, job.workspaceId, async (s): Promise<{ stored: number; stopped: boolean; comments?: string[] }> => {
    const now = e.clock.now();
    if (comments && job.state === "done") {
      // (R4) new comments on the own posts: stored once; their suggestions come next (the gateway's hook)
      const ids = await storeComments(s, job, now);
      return { stored: ids.length, stopped: false, comments: ids };
    }
    if (own && job.state === "done") {
      // (R2) the business's own insights: a snapshot, the best-time grid and insights rebuilt
      const w = await workspacesRepo.getCurrent(s);
      const { stored } = await storeInsights(s, job, now, w?.timezone || "UTC");
      return { stored: stored ? 1 : 0, stopped: false };
    }
    if (!own && !comments && job.state === "done") {
      const tb = body as Extract<JobBody, { kind: "readTrends" }>;
      const data = parseResult("readTrends", job.result);
      if (!data) return { stored: 0, stopped: false };
      const rows: trendsRepo.NewSignal[] = data.items.map((raw) => {
        const i = cleanTrendItem(raw);
        return { jobId: job.id, platform: tb.platform, kind: tb.target.kind, target: tb.target.value.toLowerCase(), url: i.url, format: i.format, likes: i.likes ?? null, comments: i.comments ?? null, views: i.views ?? null, snippet: i.snippet, hook: hookOf(i.snippet), hashtags: i.hashtags, sound: i.sound ?? null, postedAt: i.postedAt ? new Date(i.postedAt) : null, readAt: now };
      });
      const stored = await trendsRepo.addSignals(s, rows);
      await trendsRepo.pruneSignals(s, new Date(now.getTime() - TREND_DEFAULTS.keepMs));
      return { stored, stopped: false };
    }
    if (job.state === "failed" && job.errorCode === "daily_cap") {
      // (R2 fix) the browser's own page cap is used up: no more reads until the workspace's next day (never a tight
      // retry loop); the refusal opened no page and counts nothing
      const w = await workspacesRepo.getCurrent(s);
      const tz = w?.timezone || "UTC";
      const tomorrow = wallTimeToInstant(`${addDays(instantToWallTime(now, tz).slice(0, 10), 1)}T00:00`, tz);
      const cur = await trendsRepo.settings(s);
      if (!cur.nextAt || cur.nextAt < tomorrow) await trendsRepo.save(s, { nextAt: tomorrow });
      return { stored: 0, stopped: false };
    }
    if (job.state === "failed" && isTrendStop(job.errorCode)) {
      const fresh = await trendsRepo.stop(s, body.platform, { code: job.errorCode!, at: now.toISOString(), message: (job.errorMessage ?? "").slice(0, 300) });
      // a stop holds for every kind of reading on that platform (same account, same browser)
      await trendsRepo.cancelPending(s, now, body.platform, trendsRepo.READ_KINDS);
      if (!fresh) return { stored: 0, stopped: true };
      const w = await workspacesRepo.getCurrent(s);
      const text = own ? insightsStopNoticeText(body.platform, w?.defaultLanguage) : comments ? commentsStopNoticeText(body.platform, w?.defaultLanguage) : stopNoticeText(body.platform, w?.defaultLanguage);
      await notificationsRepo.add(s, { kind: TREND_NOTICE_KIND, text, link: "/app/settings?tab=trends", at: now });
      await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: TREND_STOP_ACTION, targetType: "browser_job", targetId: job.id, detail: { what: `Stopped reading ${own ? "insights" : comments ? "comments" : "trends"} on ${pname(body.platform)}: the page showed ${job.errorCode} (${(job.errorMessage ?? "").slice(0, 120)})` } });
      out.events.push({ type: "notification.created" });
      out.notices.push({ kind: "trends_stopped", platform: body.platform, code: job.errorCode!, ...(own ? { what: "insights" as const } : comments ? { what: "comments" as const } : {}) });
      return { stored: 0, stopped: true };
    }
    return { stored: 0, stopped: false };
  });
  await flush(e, job.workspaceId, out);
  return r;
}

/** Signals and pending reads live in the repository (research in @contentbee/ai reads them too). */
export const weekSignals = trendsRepo.weekSignals;
export const pendingReads = (s: ScopedTx, now: Date) => trendsRepo.pendingReads(s, now);
