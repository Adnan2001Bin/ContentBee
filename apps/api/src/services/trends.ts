/* (R1) Trend reading in Settings (and onboarding): the owner's picks (competitors and niche hashtags), on/off, today's
   pages against the limit, the last read, why nothing is read right now, stops with Resume, and suggestions (the AI
   behind the existing interface, or code's rule-based ones). The reads themselves are planned by the engine
   (engine/trends.ts) and done by the extension at a human pace. */
import { createHash } from "node:crypto";
import { accountsRepo, aiRepo, commentsRepo, insightsRepo, researchRepo, trendsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { commentsPlatforms, type CommentsWait } from "@contentbee/shared/rules/comments";
import { AiError, loadBrain, startTrendCheck, suggestTrends, trendCheckWindow, TRENDS_PROMPT_VERSION, type JobView } from "@contentbee/ai";
import { paceOf, trendState, trendTick } from "@contentbee/engine";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { checkPicks, competitorCandidates, pendingTargets, ruleSuggestions, trendPace, trendPlatforms, trendTargets, type PlanWait, type TrendPicks, type TrendTarget } from "@contentbee/shared/rules/trends";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { insightsPlatforms, nextReadAt, nextReadingTime, refreshMsOf, type InsightsWait } from "@contentbee/shared/rules/insights";
import type { TrendStatus } from "@contentbee/shared/contract";
import { trendCheckTexts, trendCheckViewOf, type TrendCheckView } from "@contentbee/shared/rules/trend-check";
import { HttpError } from "../errors";
import { needGate, needGateIn, needPosts } from "./billing";
import type { WorkspaceCtx } from "../plugins/contract";
import { aiOn } from "./ai";
import { audit, type ServiceDeps } from "./common";

const SUGGEST_CACHE_MS = 24 * 3600_000;

async function statusIn(d: ServiceDeps, s: ScopedTx): Promise<TrendStatus> {
  const w = await workspacesRepo.getCurrent(s);
  const tz = w?.timezone || "UTC";
  const wall = (x: Date) => instantToWallTime(x, tz);
  const recent = await trendsRepo.recentJobs(s, 8);
  let wait: PlanWait | null;
  let today: Record<string, number>;
  let settings: trendsRepo.Settings;
  let targets: (TrendTarget & { lastReadAt: number | null })[];
  let paired: boolean;
  let dailyLimit: number;
  // (R2) the own insights: why not now, and per own account the last try
  let insightsWait: InsightsWait | null;
  let insightTargets: { platform: string; name: string; lastAttemptAt: number | null }[];
  let refreshMs = refreshMsOf(false);
  let hours: readonly [number, number];
  // (R4) the comment helper: why nothing is read now
  let commentsWait: CommentsWait | null;
  if (d.engine) {
    const st = await trendState(d.engine, s);
    commentsWait = "wait" in st.comments.plan ? st.comments.plan.wait : null;
    wait = "wait" in st.plan ? st.plan.wait : null;
    insightsWait = "wait" in st.insights.plan ? st.insights.plan.wait : null;
    insightTargets = st.insights.targets;
    refreshMs = st.insights.refreshMs;
    today = st.pagesToday;
    settings = st.settings;
    targets = st.targets;
    paired = st.paired;
    dailyLimit = paceOf(d.engine).dailyPages;
    hours = paceOf(d.engine).hours;
  } else {
    settings = await trendsRepo.settings(s);
    const reads = await trendsRepo.lastReads(s);
    targets = trendTargets(checkPicks(settings.picks).picks).map((t) => ({ ...t, lastReadAt: reads.get(t.key)?.getTime() ?? null }));
    today = {};
    wait = settings.on ? "offline" : "off";
    paired = false;
    dailyLimit = trendPace({}).dailyPages;
    hours = trendPace({}).hours;
    insightsWait = settings.insightsOn ? "offline" : "off";
    commentsWait = settings.commentsOn ? "offline" : "off";
    insightTargets = [];
    for (const p of insightsPlatforms()) {
      const a = await accountsRepo.forPlatform(s, p);
      if (a) insightTargets.push({ platform: p, name: a.name, lastAttemptAt: null });
    }
  }
  const latest = new Map((await insightsRepo.latest(s)).map((r) => [r.platform, r.readAt]));
  const jobs = await insightsRepo.lastJobs(s);
  const now = d.clock.now().getTime();
  const pending = pendingTargets(targets, now, Object.keys(settings.stops));
  const reads = targets.map((t) => t.lastReadAt).filter((x): x is number => x != null);
  const lastDone = recent.find((j) => j.state === "done")?.finishedAt ?? null;
  const last = Math.max(reads.length ? Math.max(...reads) : 0, lastDone?.getTime() ?? 0);
  const platforms = { hashtag: trendPlatforms("hashtag"), explore: trendPlatforms("explore"), competitor: trendPlatforms("competitor") };
  const readers = [...new Set([...platforms.hashtag, ...platforms.explore, ...platforms.competitor])];
  return {
    on: settings.on,
    picks: checkPicks(settings.picks).picks,
    platforms,
    dailyLimit,
    today: readers.map((p) => ({ platform: p, pages: today[p] ?? 0 })),
    lastReadAt: last ? wall(new Date(last)) : null,
    stops: Object.entries(settings.stops)
      .filter(([p]) => registry.has(p))
      .map(([platform, st]) => ({ platform: platform as PlatformId, code: st.code, at: wall(new Date(st.at)), message: st.message })),
    wait,
    browser: paired,
    progress: { read: targets.length - pending, total: targets.length },
    recent: recent.map((j) => {
      const b = j.body as { target?: { kind: "hashtag" | "explore" | "competitor"; value: string } };
      const r = (j.result ?? null) as { items?: unknown[]; pages?: number } | null;
      return { platform: j.platform ?? "", kind: b.target?.kind ?? "hashtag", target: b.target?.value ?? "", state: j.state, pages: r?.pages ?? 0, items: r?.items?.length ?? 0, at: wall(j.finishedAt ?? j.createdAt) };
    }),
    check: await checkView(d, s, settings.checkOn),
    comments: { on: settings.commentsOn, wait: commentsWait, open: await commentsRepo.countOpen(s) },
    insights: {
      on: settings.insightsOn,
      wait: insightsWait,
      accounts: insightTargets.map((t) => {
        const last = latest.get(t.platform) ?? null;
        // (R2 fix) the real next time: never a time already past, after today's limit resets, inside reading hours
        const next = settings.insightsOn && !settings.stops[t.platform] ? nextReadAt(t.lastAttemptAt, refreshMs, settings.nextAt?.getTime() ?? null) : null;
        const j = jobs.get(t.platform);
        return { platform: t.platform as PlatformId, name: t.name, lastReadAt: last ? wall(last) : null, nextReadAt: next !== null ? wall(new Date(nextReadingTime(next, { now, tz, hours, limitReached: (today[t.platform] ?? 0) >= dailyLimit }))) : null, state: j ? (j.state === "failed" && j.errorCode ? `failed: ${j.errorCode}` : j.state) : null };
      }),
    },
  };
}

/** (R3) The trend check as Settings and the Research page show it: on/off, the newest result, the next check (the
 *  current window's when it hasn't been checked, else the next window's), in the workspace's time zone. */
export async function checkView(d: ServiceDeps, s: ScopedTx, on: boolean): Promise<TrendCheckView> {
  const now = d.clock.now();
  const win = await trendCheckWindow(s, now, d.trendCheckFast);
  const wall = (ms: number) => instantToWallTime(new Date(ms), win.tz);
  const last = await trendsRepo.latestCheck(s);
  const checked = await trendsRepo.checkFor(s, win.key);
  const next = checked ? win.nextDueAt : Math.max(win.dueAt, now.getTime());
  return trendCheckViewOf({ on, last: last ? { at: wall(last.at.getTime()), outcome: last.outcome, text: last.text, postId: last.postId, trend: last.trend as { title?: string } | null } : null, next: wall(next) });
}

export function status(d: ServiceDeps, ctx: WorkspaceCtx): Promise<TrendStatus> {
  return withWorkspace(d.db, ctx.workspaceId, (s) => statusIn(d, s));
}

const pnames = (ids: string[]) => ids.map((p) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p)).join(", ");

/** Saves picks and/or on/off. Turning on needs 5–10 hashtags and 2–5 competitors; off withdraws pending reads. */
export async function save(d: ServiceDeps, ctx: WorkspaceCtx, input: { on?: boolean; picks?: TrendPicks; insightsOn?: boolean; checkOn?: boolean; commentsOn?: boolean }): Promise<TrendStatus> {
  const res = await withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const cur = await trendsRepo.settings(s);
    const on = input.on ?? cur.on;
    const insightsOn = input.insightsOn ?? cur.insightsOn;
    const raw = input.picks ?? cur.picks;
    // the picks' minimum counts only matter for trend reading (insights need no picks)
    const { picks, problems } = checkPicks(raw, on && (input.on !== undefined || input.picks !== undefined));
    if (problems.length) throw new HttpError("invalid", problems.join(" "), { picks: "count" });
    if (on && !trendPlatforms().length) throw new HttpError("invalid", "No platform can read trends yet.");
    if (insightsOn && !insightsPlatforms().length) throw new HttpError("invalid", "No platform can read insights yet.");
    const now = d.clock.now();
    const checkOn = input.checkOn ?? cur.checkOn;
    // (B11a) the trend check and reading insights are Growth features
    if (input.checkOn && !cur.checkOn) await needGate(s, "trend_check");
    if (input.insightsOn && !cur.insightsOn) await needGate(s, "insights");
    const commentsOn = input.commentsOn ?? cur.commentsOn;
    if (commentsOn && !commentsPlatforms().length) throw new HttpError("invalid", "No platform can read comments yet.");
    await trendsRepo.save(s, { on, picks, insightsOn, checkOn, commentsOn });
    if (!commentsOn) await trendsRepo.cancelPending(s, now, undefined, ["readComments"]);
    if (input.commentsOn !== undefined && input.commentsOn !== cur.commentsOn) await audit(s, ctx, input.commentsOn ? "comments.on" : "comments.off", input.commentsOn ? `Turned on the comment helper (${pnames(commentsPlatforms())}): replies only after approval` : "Turned off the comment helper");
    if (input.checkOn !== undefined && input.checkOn !== cur.checkOn) await audit(s, ctx, input.checkOn ? "trends.check_on" : "trends.check_off", input.checkOn ? "Turned on the twice-weekly trend check" : "Turned off the twice-weekly trend check");
    if (!on) await trendsRepo.cancelPending(s, now);
    if (!insightsOn) await trendsRepo.cancelPending(s, now, undefined, ["readInsights"]);
    if (input.insightsOn !== undefined && input.insightsOn !== cur.insightsOn) await audit(s, ctx, input.insightsOn ? "insights.on" : "insights.off", input.insightsOn ? `Turned on reading your insights (${pnames(insightsPlatforms())})` : "Turned off reading your insights");
    if (input.picks) await audit(s, ctx, "trends.picks", `Changed trend reading picks: ${picks.hashtags.length} hashtags, ${picks.competitors.length} competitors`);
    if (input.on !== undefined && input.on !== cur.on) await audit(s, ctx, input.on ? "trends.on" : "trends.off", input.on ? `Turned on trend reading (${pnames(trendPlatforms())})` : "Turned off trend reading");
    return statusIn(d, s);
  });
  const reading = res.on || res.insights.on || res.comments.on;
  if (reading && d.engine) await trendTick(d.engine, [ctx.workspaceId]).catch(() => []);
  return reading && d.engine ? status(d, ctx) : res;
}

/** The owner checked the account in the browser and resumes reading on that platform. */
export async function resume(d: ServiceDeps, ctx: WorkspaceCtx, platform: PlatformId): Promise<TrendStatus> {
  if (!registry.has(platform)) throw new HttpError("invalid", "Unknown platform.");
  await withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const cur = await trendsRepo.settings(s);
    if (!cur.stops[platform]) return;
    await trendsRepo.resume(s, platform, d.clock.now());
    await audit(s, ctx, "trends.resumed", `Resumed trend reading on ${pnames([platform])}`);
  });
  if (d.engine) await trendTick(d.engine, [ctx.workspaceId]).catch(() => []);
  return status(d, ctx);
}

/** Suggested picks for the owner to confirm: the AI's (fast model, cached a day) or code's when the AI is off or fails. */
export async function suggest(d: ServiceDeps, ctx: WorkspaceCtx): Promise<TrendPicks & { by: "ai" | "rules" }> {
  const now = d.clock.now();
  const prep = await withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const brain = await loadBrain(s);
    const r = await researchRepo.latest(s);
    const candidates = competitorCandidates((r?.competitors ?? []).map((c) => ({ name: c.name, url: c.url, handle: c.handle })));
    const b = brain.data;
    const rules = ruleSuggestions({ brandHashtags: b.hashtags, category: b.category, products: b.products.map((p) => p.name), city: b.city, candidates });
    const facts = { business: [b.name, b.category, b.about].filter(Boolean).join(" · ").slice(0, 400), products: b.products.slice(0, 10).map((p) => p.name), city: b.city, country: b.country, language: b.defaultLanguage, brandHashtags: b.hashtags.slice(0, 10), candidates };
    const key = d.ai ? `trends:${createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, 32)}:${brain.version}:${TRENDS_PROMPT_VERSION}:${d.ai.provider.modelFor("fast")}` : "";
    const hit = key ? await aiRepo.cacheGet<TrendPicks>(s, key, now) : null;
    return { brain, rules, facts, key, hit };
  });
  if (prep.hit) return { ...prep.hit, by: "ai" };
  if (!aiOn(d) || !d.ai) return { ...prep.rules, by: "rules" };
  try {
    const r = await suggestTrends(d.ai, { workspaceId: ctx.workspaceId, memberId: ctx.member.id, requestId: String(ctx.req.id) }, prep.facts, prep.brain.text);
    // fill up with code's hashtags when the AI gave too few
    const hashtags = [...new Set([...r.picks.hashtags, ...prep.rules.hashtags])].slice(0, 10);
    const picks: TrendPicks = { hashtags, competitors: r.picks.competitors.length ? r.picks.competitors : prep.rules.competitors };
    const at = d.clock.now();
    await withWorkspace(d.db, ctx.workspaceId, (s) => aiRepo.cachePut(s, prep.key, picks, new Date(at.getTime() + SUGGEST_CACHE_MS), at));
    return { ...picks, by: "ai" };
  } catch (err) {
    if (err instanceof AiError) return { ...prep.rules, by: "rules" };
    throw err;
  }
}


/** (R3) "Check now": the trend check for the current window (a window already checked answers with its result, never a
 *  second extra post). With the AI on a job (202); with the AI off code's check, as an already finished job. */
export async function checkNow(d: ServiceDeps, ctx: WorkspaceCtx): Promise<JobView> {
  const on = await withWorkspace(d.db, ctx.workspaceId, async (s) => (await trendsRepo.settings(s)).checkOn);
  if (!on) throw new HttpError("invalid", trendCheckTexts.off);
  await needGateIn(d, ctx.workspaceId, "trend_check");
  await needPosts(d, ctx.workspaceId);
  const { job } = await startTrendCheck({ db: d.db, clock: d.clock, rt: aiOn(d) ? (d.ai ?? null) : null, notifier: d.ai?.notifier ?? d.bot ?? null }, { workspaceId: ctx.workspaceId, memberId: ctx.member.id }, { fast: !!d.trendCheckFast, via: "manual" });
  return job;
}
