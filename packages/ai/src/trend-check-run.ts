/* (R3, owner decision 2026-12-22) The fast trend check, twice a week per workspace (shared/rules/trend-check.ts holds
   the rules): it claims the workspace's check window (one check per window: the unique row in `trend_checks`), reads the
   platform signals the business's own browser read this week, its own insights and this week's research, lets code
   find the strong, fresh trends and decide whether the check may suggest a post, then (with the AI on) asks the small
   AI call which one fits and for one idea; code checks that idea and picks the time. When everything passes it makes
   ONE extra idea post on the trend's platform (`plan.trend`, by ContentBee), writes it at once and sends it for approval
   (in the app and on Telegram: the `approval_waiting` card). It is never published by itself: Autopilot refuses trend
   posts (shared/rules/automation.ts), the Autopilot pre-write leaves them out, and the post goes draft → review. Every
   check is audited (`trends.check`) with what it decided and why. A run that fails unexpectedly gives its window back. */
import type { Clock } from "@contentbee/config";
import { accountsRepo, billingRepo, analyticsRepo, auditRepo, automationRepo, campaignsRepo, learningRepo, postsRepo, productsRepo, researchRepo, trendsRepo, withSystem, withWorkspace, workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { countryCode } from "@contentbee/shared/markets/holidays";
import { gridsWithStart } from "@contentbee/shared/markets/best-times";
import { markets } from "@contentbee/shared/markets/registry";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { promotable } from "@contentbee/shared/rules/brand-kit";
import { dayKey, formatCaptionDate, instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { avoidHours } from "@contentbee/shared/rules/learning";
import { addDays } from "@contentbee/shared/rules/region";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { CAMPAIGN_LOOKAHEAD_DAYS, campaignOffers, liveCampaigns, offSeasonProduct } from "@contentbee/shared/rules/research";
import { duplicatesPlan, ruleTrendIdea, TREND_CHECK, TREND_CHECK_WHY, trendCandidates, trendCheckDecision, trendIdeaProblem, trendPlanOf, trendSlot, trendWhy, trendWindow, type TrendCandidate, type TrendCheckSkip, type TrendIdea } from "@contentbee/shared/rules/trend-check";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import { softwareFacts, type SoftwareFacts } from "@contentbee/shared/rules/facts";
import type { ResearchLabel, WallTime } from "@contentbee/shared/types";
import { trendCheckAi } from "./agents/trend-check";
import { uiLanguage } from "./agents/text";
import { loadBrain } from "./brain";
import { softwareBusiness } from "./post-facts";
import { handOnAhead, writePostSimple } from "./post-text";
import { loadGate, reviewLoaded, ruleGate, storeGate } from "./gate";
import { inlineJob, startJob, type JobView } from "./jobs";
import type { AiNotifier } from "./meter";
import { insertIdeas, usageNotice } from "./plan-run";
import type { AiRuntime } from "./runtime";
import { AiError } from "./types";

export type TrendCheckDeps = { db: Db; clock: Clock; rt: AiRuntime | null; notifier: AiNotifier | null };
export type TrendCheckRef = { workspaceId: string; memberId: string | null; runId: string | null };

/** What one check did: `suggested` (one extra post for approval), `none` (with the skip and why), `already` (the
 *  window was checked: its result), `off` (the switch is off: nothing claimed). */
export type TrendCheckResult = { workspaceId: string; window: string; outcome: "suggested" | "none" | "already" | "off" | "failed"; skip?: TrendCheckSkip | null; text: string; postId?: string | null; by?: "ai" | "rules"; trend?: string | null; jobId?: string; writeJobId?: string };

/** Research findings are support for a trend only while this fresh. */
const RESEARCH_FRESH_MS = 7 * 864e5;
const firstOfNextMonth = (date: string) => {
  const [y, m] = date.slice(0, 7).split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};
const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);

/** The workspace's current check window (in its own time zone, from its region's week start). */
export async function currentWindow(s: ScopedTx, now: Date, fast = false): Promise<{ key: string; dueAt: number; nextDueAt: number; tz: string }> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new Error("trend check: the workspace is gone");
  const region = regionOfStored(w, markets.regions());
  return { ...trendWindow(now.getTime(), region.timezone, region.weekStart, { fast }), tz: region.timezone };
}

type CheckFacts = {
  on: boolean;
  tz: string;
  nowWall: WallTime;
  today: string;
  candidates: TrendCandidate[];
  signalCount: number;
  paused: boolean;
  pausedUntil: WallTime | null;
  postsLeft: number | null;
  recentTrendKeys: string[];
  planned: { title: string; at: WallTime }[];
  products: { id: string; name: string }[];
  offers: string[];
  avoid: number[];
  grids: Partial<Record<PlatformId, number[][]>>;
  captionLanguages: string[];
  business: string;
  brain: string;
  fmtDate: (isoDate: string) => string;
  /** (BT1) The business type (what it sells decides code's own idea) and a software business's own words. */
  businessType: string;
  software: SoftwareFacts | null;
};

/** Everything the check needs, read inside the workspace. */
export async function loadTrendCheck(s: ScopedTx, now: Date): Promise<CheckFacts> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new Error("trend check: the workspace is gone");
  const region = regionOfStored(w, markets.regions());
  const tz = region.timezone;
  const today = dayKey(now, tz);
  const nowWall = instantToWallTime(now, tz);
  const settings = await trendsRepo.settings(s);
  const { groups } = await trendsRepo.weekSignals(s, now);
  // the formats each CONNECTED platform can post (from the registry): a trend elsewhere is not plannable
  const connected = new Set((await accountsRepo.list(s)).map((a) => a.platform));
  const formats: Record<string, readonly string[]> = {};
  for (const m of registry.enabled()) if (connected.has(m.id)) formats[m.id] = m.formats;
  const last = await researchRepo.latest(s);
  const fresh = last && now.getTime() - last.updatedAt.getTime() < RESEARCH_FRESH_MS ? last : null;
  const findings = (fresh?.findings ?? []).filter((f) => !f.hidden && !(Array.isArray(f.rejected) && f.rejected.length) && f.label !== "ai").map((f) => ({ id: f.id, label: f.label as ResearchLabel, title: f.title, detail: f.detail }));
  const insightRows = await analyticsRepo.listInsights(s);
  const insights = insightRows.map((i) => ({ id: i.id, key: (i.source as { key?: string } | null)?.key ?? "", title: i.title, undone: i.undone }));
  const candidates = trendCandidates(groups, { now: now.getTime(), formats, name: pname, findings, insights });
  const pausedUntil = !w.pausedForever && w.pausedUntil && w.pausedUntil.getTime() > now.getTime() ? instantToWallTime(w.pausedUntil, tz) : null;
  // paused for good, or past the days the extra post could go out in
  const paused = !!w.pausedForever || (!!w.pausedUntil && w.pausedUntil.getTime() > now.getTime() + (TREND_CHECK.days + 1) * 864e5);
  const limit = (await workspacesRepo.planLimits(s)).posts;
  const month = `${today.slice(0, 7)}-01`;
  const at = (date: string) => wallTimeToInstant(`${date}T00:00`, tz);
  // (B11a) a billed workspace counts its posts per period (plan credits, then top-ups); an unbilled one as before
  const allowance = await billingRepo.allowance(s);
  const used = allowance.enforce ? 0 : typeof limit === "number" ? (await postsRepo.list(s, { from: at(month), to: at(firstOfNextMonth(month)) })).length : 0;
  const recentTrendKeys = await trendsRepo.recentTrendKeys(s, new Date(now.getTime() - TREND_CHECK.dedupeDays * 864e5));
  // the coming days' plan (what a trend post may not repeat, and the slots it may not take)
  const rows = await postsRepo.list(s, { from: at(addDays(today, -1)), to: at(addDays(today, TREND_CHECK.days + 2)) });
  const planned = rows.filter((r) => r.scheduledAt).map((r) => ({ title: r.title, at: instantToWallTime(r.scheduledAt!, tz) }));
  const brain = await loadBrain(s);
  const seasons = markets.seasonsFor(region.country);
  const promo = (await productsRepo.list(s)).filter((p) => promotable({ stock: p.stock, promote: p.promote }));
  const inSeason = promo.filter((p) => !offSeasonProduct({ name: p.name, tags: p.tags, category: p.category }, today, seasons));
  const products = (inSeason.length ? inSeason : promo).map((p) => ({ id: p.id, name: p.name }));
  const live = liveCampaigns(
    (await campaignsRepo.list(s)).map((c) => ({ id: c.id, name: c.name, goal: c.goal, status: c.status, start: c.startDate, end: c.endDate, paused: c.paused })),
    today,
    addDays(today, CAMPAIGN_LOOKAHEAD_DAYS),
  );
  const offers = campaignOffers(live).map((o) => o.text);
  const avoid = avoidHours(
    (await learningRepo.listLessons(s)).map((l) => ({ undone: l.undone, effect: (l.effect ?? null) as { kind: "avoid_hour"; hour: number } | null })),
    insightRows.map((i) => ({ undone: i.undone, key: (i.source as { key?: string } | null)?.key })),
  );
  const platforms = [...new Set(candidates.map((c) => c.platform))];
  const grids = gridsWithStart(await automationRepo.bestTimes(s), platforms, w.category ?? "", region.country).grids;
  const d = brain.data;
  const ui = uiLanguage();
  const cc = countryCode(region);
  return {
    on: settings.checkOn,
    tz,
    nowWall,
    today,
    candidates,
    signalCount: groups.length,
    paused,
    pausedUntil,
    postsLeft: allowance.enforce ? allowance.posts.left : typeof limit === "number" ? limit - used : null,
    recentTrendKeys,
    planned,
    products,
    offers,
    avoid,
    grids,
    captionLanguages: w.captionLanguages?.length ? w.captionLanguages : [d.defaultLanguage],
    business: [d.category, d.about.slice(0, 300)].filter(Boolean).join(". ").replace(/\.\./g, "."),
    brain: brain.text,
    fmtDate: (date) => formatCaptionDate(date, ui, cc, { day: "numeric", month: "long" }),
    businessType: d.category,
    software: softwareFacts(softwareBusiness(d), d.products),
  };
}

type Picked = { c: TrendCandidate; idea: TrendIdea; by: "ai" | "rules" } | { skip: TrendCheckSkip };

/** The idea: the AI's (checked by code), or code's own when the AI is off, can't answer, or its idea only fails on
 *  words (an offer, a bad title) or an unknown trend id. The AI saying nothing fits, or an idea that repeats the plan
 *  (also code's), means no extra post. */
async function pickIdea(d: TrendCheckDeps, ref: TrendCheckRef, f: CheckFacts, candidates: TrendCandidate[]): Promise<Picked & { model?: string }> {
  const rules = (c: TrendCandidate): Picked => {
    const r = ruleTrendIdea(c, f.products, f.planned, f.businessType);
    if (duplicatesPlan(r.title, f.planned)) return { skip: "duplicate" };
    return { c, idea: { key: c.key, title: r.title, productId: r.productId, reason: "", fitsBusiness: true }, by: "rules" };
  };
  if (!d.rt) return rules(candidates[0]);
  try {
    const r = await trendCheckAi(d.rt, { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId, jobId: ref.runId }, { uiLanguage: uiLanguage(), today: f.today, business: f.business, products: f.products, offer: f.offers.length ? f.offers.join("; ") : null, candidates, planned: f.planned, name: pname, fmtDate: f.fmtDate, software: f.software }, f.brain);
    if (!r.idea) return { skip: "off_brand", model: r.model };
    const problem = trendIdeaProblem(r.idea, { candidates, planned: f.planned, offers: f.offers, software: f.software });
    if (problem === "off_brand") return { skip: "off_brand", model: r.model };
    const c = candidates.find((x) => x.key === r.idea!.key) ?? candidates[0];
    if (problem === "duplicate") return { skip: "duplicate", model: r.model };
    if (problem) return { ...rules(c), model: r.model };
    return { c, idea: r.idea, by: "ai", model: r.model };
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    return rules(candidates[0]);
  }
}

/** One check for one window. `window`: the key the caller computed (the job's input), so a run never drifts into the
 *  next window. Never throws for an AI problem (code's idea stands in). */
export async function trendCheckRun(d: TrendCheckDeps, ref: TrendCheckRef, window: string, o: { via?: "schedule" | "manual" } = {}): Promise<TrendCheckResult> {
  const now = d.clock.now();
  const base = { workspaceId: ref.workspaceId, window };
  // (B11a) the trend check is a Growth feature (plan gate "trend_check"): without it the check is off
  const on = await withWorkspace(d.db, ref.workspaceId, async (s) => (await trendsRepo.settings(s)).checkOn && (await billingRepo.gateOn(s, "trend_check")));
  if (!on) return { ...base, outcome: "off", skip: "off", text: TREND_CHECK_WHY.off };
  const claim = await withWorkspace(d.db, ref.workspaceId, (s) => trendsRepo.claimCheck(s, window, now, ref.runId));
  if (!claim.fresh) return { ...base, outcome: "already", skip: (claim.row.skip as TrendCheckSkip | null) ?? null, text: claim.row.text, postId: claim.row.postId, by: claim.row.by as "ai" | "rules", trend: (claim.row.trend as { title?: string } | null)?.title ?? null };
  const checkId = claim.row.id;
  try {
    const f = await withWorkspace(d.db, ref.workspaceId, (s) => loadTrendCheck(s, now));
    const audit = (s: ScopedTx, what: string, postId?: string) => auditRepo.append(s, { actorMemberId: ref.memberId, actorLabel: BRAND.name, via: "ai", action: "trends.check", ...(postId ? { targetType: "post", targetId: postId } : {}), detail: { what, window, via: o.via ?? "schedule" } });
    const candidates = f.candidates.map((c) => ({ key: c.key, strength: c.strength, weak: c.weak, posts: c.posts, share: c.share, readAt: c.readAt }));
    const none = async (skip: TrendCheckSkip, by: "ai" | "rules" = "rules"): Promise<TrendCheckResult> => {
      const text = TREND_CHECK_WHY[skip];
      await withWorkspace(d.db, ref.workspaceId, async (s) => {
        await trendsRepo.finishCheck(s, checkId, { outcome: "none", skip, text, by, trend: null, candidates, postId: null, at: d.clock.now() });
        await audit(s, `Trend check: no extra post. ${text}`);
      });
      return { ...base, outcome: "none", skip, text, by };
    };
    const decision = trendCheckDecision({ on: f.on, candidates: f.candidates, signalCount: f.signalCount, paused: f.paused, postsLeft: f.postsLeft, recentTrendKeys: f.recentTrendKeys });
    if (!decision.go) return await none(decision.skip);
    const picked = await pickIdea(d, ref, f, decision.candidates);
    if ("skip" in picked) return await none(picked.skip, d.rt ? "ai" : "rules");
    const { c, idea, by } = picked;
    const slot = trendSlot(f.grids[c.platform], f.nowWall, f.planned.map((p) => p.at), { avoid: f.avoid, pausedUntil: f.pausedUntil });
    if (!slot) return await none("no_room", by);
    const { productPillars, pillars } = businessKind(f.businessType).planner;
    const pillar = idea.productId ? productPillars[0] : (pillars.find((p) => p === "Behind the scenes") ?? pillars[0]);
    const plan = { why: trendWhy(c, f.fmtDate, idea.reason), by, auto: true, trend: trendPlanOf(c, window, pname) };
    const made = await withWorkspace(d.db, ref.workspaceId, async (s) => {
      const [post] = await insertIdeas(s, { tz: f.tz, captionLanguages: f.captionLanguages, now }, [{ title: idea.title, at: slot, productId: idea.productId, format: c.format, platforms: [c.platform], pillar, plan }], null);
      const text = `Suggested an extra post for your approval: “${post.title}”.`;
      await trendsRepo.finishCheck(s, checkId, { outcome: "suggested", skip: null, text, by, trend: plan.trend, candidates, postId: post.id, at: d.clock.now() });
      await audit(s, `Trend check: suggested an extra post “${post.title}” for approval (${c.title} on ${pname(c.platform)})`, post.id);
      return { post, text };
    });
    // written at once and sent for approval (never Autopilot's): the AI's text job, or the simple version right here
    let writeJobId: string | undefined;
    if (d.rt) writeJobId = (await startJob(d.rt, { workspaceId: ref.workspaceId, memberId: null }, "post.generate", { postId: made.post.id, via: "ai", ahead: true }, made.post.id)).id;
    else await sendSimple(d, ref.workspaceId, made.post.id);
    await usageNotice({ db: d.db, now: () => d.clock.now(), notifier: d.notifier ?? null }, ref.workspaceId);
    return { ...base, outcome: "suggested", text: made.text, postId: made.post.id, by, trend: c.title, ...(writeJobId ? { writeJobId } : {}) };
  } catch (e) {
    // an unexpected failure gives the window back (the next sweep or "Check now" tries again)
    await withWorkspace(d.db, ref.workspaceId, (s) => trendsRepo.dropCheck(s, checkId)).catch(() => {});
    throw e;
  }
}

/** AI off: the simple version of the extra post, checked by code and sent for approval (app notice + Telegram). */
async function sendSimple(d: TrendCheckDeps, workspaceId: string, postId: string): Promise<void> {
  await writePostSimple(d.db, d.clock.now(), { workspaceId, memberId: null }, postId);
  const sent = await withWorkspace(d.db, workspaceId, async (s) => {
    const now = d.clock.now();
    const g = await loadGate(s, postId);
    const review = await reviewLoaded(null, { workspaceId, memberId: null }, g, { now, tries: 0 });
    await storeGate(s, postId, now, await ruleGate(s, postId), review);
    return handOnAhead(s, postId, review, now);
  });
  if (sent) await d.notifier?.notify(workspaceId, { kind: "approval_waiting", postId }).catch(() => {});
}

/** Starts (or joins) the check for the workspace's current window: with the AI on a `trend.check` job (its key is the
 *  window: one per window); with the AI off the code-only check right here, as an already finished job. */
export async function startTrendCheck(d: TrendCheckDeps, ref: { workspaceId: string; memberId: string | null }, o: { fast?: boolean; via: "schedule" | "manual" }): Promise<{ job: JobView; window: string }> {
  const w = await withWorkspace(d.db, ref.workspaceId, (s) => currentWindow(s, d.clock.now(), o.fast));
  const input = { window: w.key, via: o.via };
  if (d.rt) return { job: await startJob(d.rt, ref, "trend.check", input, `window:${w.key}`), window: w.key };
  const job = await inlineJob({ db: d.db, clock: d.clock }, ref, "trend.check", input, `window:${w.key}`, (runId) => trendCheckRun({ ...d, rt: null }, { ...ref, runId }, w.key, { via: o.via }));
  return { job, window: w.key };
}

export type TrendCheckSweepResult = { workspaceId: string; window: string; outcome: "started" | "done" | "failed"; jobId?: string; result?: TrendCheckResult; why?: string };

/** The worker's hourly sweep: every active workspace with the check on whose current window is due and not checked yet
 *  gets its check (idempotent per window). With the AI on only where the weekly research runs by itself
 *  (AI_RESEARCH_AUTORUN, decided by the caller); with the AI off code's check runs at once. */
export async function trendCheckSweep(d: TrendCheckDeps, systemDb: Db, o: { fast?: boolean; limit?: number } = {}): Promise<TrendCheckSweepResult[]> {
  const now = d.clock.now();
  const all = await withSystem(systemDb, (s) => trendsRepo.checkWorkspaces(s, new Date(now.getTime() - 14 * 864e5), o.limit ?? 500));
  const out: TrendCheckSweepResult[] = [];
  for (const w of all) {
    try {
      const due = await withWorkspace(d.db, w.workspaceId, async (s) => {
        const win = await currentWindow(s, now, o.fast);
        return now.getTime() >= win.dueAt && !(await trendsRepo.checkFor(s, win.key)) ? win.key : null;
      });
      if (!due) continue;
      const { job, window } = await startTrendCheck(d, { workspaceId: w.workspaceId, memberId: null }, { fast: !!o.fast, via: "schedule" });
      out.push(d.rt ? { workspaceId: w.workspaceId, window, outcome: "started", jobId: job.id } : { workspaceId: w.workspaceId, window, outcome: "done", jobId: job.id, result: job.result as TrendCheckResult });
    } catch (e) {
      out.push({ workspaceId: w.workspaceId, window: "", outcome: "failed", why: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
