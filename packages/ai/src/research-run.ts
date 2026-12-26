/* The weekly research (A4, ROADMAP A4, specs/ai/architecture.md §9): `research.run` as a job, started by "Run again"
   or by the weekly sweep on the region's week-start day. It loads the inputs (the business brain, the region, the
   market pack's holidays, the business's own results (B10 insights), products that may be promoted, active campaigns
   and any offer they set), runs the research agent and saves the report. When the AI is off, over budget or failing,
   the code-made simple version stands in (shared/rules/research.ts `standInResearch`); a report the AI already wrote
   this week stays, marked with why this run couldn't. */
import { analyticsRepo, billingRepo, auditRepo, campaignsRepo, researchRepo, systemRepo, trendsRepo, withSystem, withWorkspace, workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { researchWaitsForSignals } from "@contentbee/shared/rules/trends";
import { isBrowserInsightKey } from "@contentbee/shared/rules/insights";
import { countryCode, holidaysBetween } from "@contentbee/shared/markets/holidays";
import { markets } from "@contentbee/shared/markets/registry";
import { dayKey, formatCaptionDate, instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { addDays } from "@contentbee/shared/rules/region";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { CAMPAIGN_LOOKAHEAD_DAYS, campaignOffers, liveCampaigns, offSeasonProduct, researchWeek, seasonOn, standInResearch, type ResearchDraft, type StandInInput } from "@contentbee/shared/rules/research";
import type { ResearchFallback, ResearchLabel } from "@contentbee/shared/types";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import { softwareFacts } from "@contentbee/shared/rules/facts";
import { productKindOf } from "@contentbee/shared/rules/business-kind";
import { runResearch, type ResearchFacts } from "./agents/research";
import { uiLanguage } from "./agents/text";
import { loadBrain } from "./brain";
import { softwareBusiness } from "./post-facts";
import { startJob } from "./jobs";
import type { AiRuntime } from "./runtime";
import { AiError } from "./types";

export type ResearchOutcome = { by: "ai" | "stand-in"; fallback: ResearchFallback | null; searches: number; week: number; findings: number; model: string; provider: string };

/** Days of holidays the research looks ahead. */
export const RESEARCH_DAYS_AHEAD = 60;

type Loaded = { facts: ResearchFacts; brain: string; region: WorkspaceRegion; standIn: StandInInput; last: Awaited<ReturnType<typeof researchRepo.latest>> };

export async function loadResearch(s: ScopedTx, now: Date): Promise<Loaded> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new Error("research: the workspace is gone");
  const region = regionOfStored(w, markets.regions());
  const today = dayKey(now, region.timezone);
  const brain = await loadBrain(s);
  const d = brain.data;
  const ui = uiLanguage();
  const cc = countryCode(region);
  // (BT1) what the business sells: software has its own holidays' ideas, topics and rules
  const software = softwareFacts(softwareBusiness(d), d.products);
  const kind = productKindOf(d.category);
  const holidays = holidaysBetween(region, today, addDays(today, RESEARCH_DAYS_AHEAD), kind).map((h) => ({ id: h.id, name: h.name, date: h.date, idea: h.idea }));
  // (R3) insights made from the page's own insights read in the business's browser (R2) are marked: ESTIMATED at most,
  // shown "from your browser", and they make the research the trend analyst (research-6)
  const insights = (await analyticsRepo.listInsights(s)).filter((i) => !i.undone).map((i) => ({ id: i.id, label: i.label as ResearchLabel, title: i.title, evidence: i.evidence, ...(isBrowserInsightKey((i.source as { key?: string } | null)?.key) ? { browser: true } : {}) }));
  // Products that may be promoted: not out of stock (unknown stock is fine), and not switched off for the AI. (A5 fix)
  // Out-of-season ones only when nothing else is (a summer dress in a northern December).
  const seasonsHere = markets.seasonsFor(region.country);
  const promo = d.products.filter((p) => p.stock !== 0 && p.promote !== false);
  const inSeason = promo.filter((p) => !offSeasonProduct({ name: p.name, tags: p.tags, category: p.category }, today, seasonsHere));
  const products = (inSeason.length ? inSeason : promo).map((p) => p.name);
  // (A4 fix) Campaigns running now or starting within CAMPAIGN_LOOKAHEAD_DAYS (status from their dates), not paused;
  // the offer one of them sets is the only offer research may use.
  const live = liveCampaigns(
    (await campaignsRepo.list(s)).map((c) => ({ id: c.id, name: c.name, goal: c.goal, status: c.status, start: c.startDate, end: c.endDate, paused: c.paused })),
    today,
    addDays(today, CAMPAIGN_LOOKAHEAD_DAYS),
  );
  const fmtLong = (date: string) => formatCaptionDate(date, ui, cc, { day: "numeric", month: "long" });
  const campaigns = live.map((c) => ({ name: c.name, goal: c.goal, when: c.start > today ? `starts ${fmtLong(c.start)}` : `until ${fmtLong(c.end)}` }));
  // (A5 fix) Only explicit offers count, every one of them (in a fixed order).
  const offers = campaignOffers(live);
  // (A4 fix) The season where the market is (the pack's region), and the calendar's holidays outside the look-ahead.
  const seasons = markets.seasonsFor(region.country);
  const season = seasonOn(today, seasons);
  const near = new Set(holidays.map((h) => h.id));
  const farHolidays = [...new Set(holidaysBetween(region, today, addDays(today, 366), kind).filter((h) => !near.has(h.id)).map((h) => h.name))];
  const last = await researchRepo.latest(s);
  // (R1) What the business's own browser read on the platforms this week (public posts' counts), newest first.
  const { groups: signals } = await trendsRepo.weekSignals(s, now);
  const lastMix = ((last?.mix as { pillar: string; percent: number }[] | undefined) ?? []).filter((m) => m && typeof m.pillar === "string");
  const facts: ResearchFacts = {
    today,
    country: region.country,
    ...(cc ? { countryCode: cc } : {}),
    timezone: region.timezone,
    uiLanguage: ui,
    language: d.defaultLanguage || d.captionLanguages[0] || ui,
    business: [d.category, d.about.slice(0, 300), d.city ? `Based in ${d.city}.` : ""].filter(Boolean).join(". ").replace(/\.\./g, "."),
    insights,
    holidays,
    products,
    campaigns,
    offer: offers.length ? offers.map((o) => o.text).join("; ") : null,
    offers: offers.map((o) => o.text),
    lastMix,
    seasons,
    season,
    farHolidays,
    fmtDate: (date) => formatCaptionDate(date, ui, cc, { day: "numeric", month: "long", year: "numeric" }),
    signals,
    ...(software ? { businessType: d.category, software, audience: d.audience } : {}),
  };
  const standIn: StandInInput = { country: region.country, today, holidays, insights, products, lastMix, fmtDate: (date) => formatCaptionDate(date, ui, cc), signals, ...(software ? { businessType: d.category, software } : {}) };
  return { facts, brain: brain.text, region, standIn, last };
}

async function saveDraft(s: ScopedTx, draft: ResearchDraft, meta: { by: "ai" | "stand-in"; fallback: ResearchFallback | null; searches: number; runId: string | null; at: Date }): Promise<void> {
  const { evidence: _e, ...top } = draft.top;
  await researchRepo.save(s, {
    week: draft.week,
    region: draft.region,
    top,
    mix: draft.mix,
    madeBy: meta.by,
    fallback: meta.fallback,
    searches: meta.searches,
    runId: meta.runId,
    sources: draft.sources,
    findings: draft.findings.map((f) => ({ label: f.label, topic: f.topic, title: f.title, detail: f.detail, source: f.source, confidence: f.confidence, sources: f.sources ?? [], basis: f.basis ?? "", rejected: f.rejected ?? [] })),
    competitors: draft.competitors.map((c) => ({ name: c.name, handle: c.handle, postsPerWeek: c.postsPerWeek, formats: c.formats, themes: c.themes, followers: c.followers, engagementRate: c.engagementRate, label: c.label ?? "estimated", basis: c.basis ?? "", url: c.url ?? "" })),
    at: meta.at,
  });
}

/** The simple version (AI off, over budget or failing). A report the AI wrote this week stays and is marked; else the
 *  code-made report is saved. */
export async function researchFallback(s: ScopedTx, l: Loaded, fallback: ResearchFallback, now: Date, runId: string | null): Promise<ResearchOutcome> {
  const week = researchWeek(l.facts.today);
  if (l.last && l.last.madeBy === "ai" && l.last.week === week) {
    await researchRepo.markFallback(s, l.last.id, fallback);
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "ai", action: "research.ran", targetType: "research", targetId: l.last.id, detail: { what: "Ran this week's research again: the AI couldn't, so this week's report stays" } });
    return { by: "ai", fallback, searches: 0, week, findings: l.last.findings.length, model: "", provider: "stand-in" };
  }
  const draft = standInResearch(l.standIn);
  await saveDraft(s, draft, { by: "stand-in", fallback, searches: 0, runId, at: now });
  await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "ai", action: "research.ran", detail: { what: "Ran this week's research (simple version)" } });
  return { by: "stand-in", fallback, searches: 0, week, findings: draft.findings.length, model: "", provider: "stand-in" };
}

/** AI off: the simple version right away (the API answers with an already finished job). */
export async function researchSimple(db: Db, now: Date, workspaceId: string): Promise<ResearchOutcome> {
  return withWorkspace(db, workspaceId, async (s) => researchFallback(s, await loadResearch(s, now), "off", now, null));
}

/** The `research.run` job. Never throws for an AI problem: the simple version stands in and says why. */
export async function researchJob(rt: AiRuntime, ref: { workspaceId: string; memberId: string | null; runId: string }, progress: (pct: number) => Promise<void>): Promise<ResearchOutcome> {
  const loaded = await withWorkspace(rt.db, ref.workspaceId, (s) => loadResearch(s, rt.clock.now()));
  await progress(15);
  const cref = { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId, jobId: ref.runId };
  try {
    const run = await runResearch(rt, cref, loaded.facts, loaded.brain);
    await progress(85);
    const now = rt.clock.now();
    await withWorkspace(rt.db, ref.workspaceId, async (s) => {
      await saveDraft(s, run.draft, { by: "ai", fallback: null, searches: run.searches, runId: ref.runId, at: now });
      await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "ai", action: "research.ran", detail: { what: `Ran this week's research (${run.searches} web ${run.searches === 1 ? "search" : "searches"})` } });
    });
    return { by: "ai", fallback: null, searches: run.searches, week: run.draft.week, findings: run.draft.findings.length, model: run.model, provider: run.provider };
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    const now = rt.clock.now();
    return withWorkspace(rt.db, ref.workspaceId, (s) => researchFallback(s, loaded, e.kind === "cap" ? "cap" : "failed", now, ref.runId));
  }
}

/* ---------- the weekly schedule ---------- */

const WEEKDAY: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
/** The local hour from which the weekly research runs on the week-start day. */
export const RESEARCH_HOUR = 5;

/** The start of the local week (midnight of the region's week-start day) that `now` falls in, as an instant. */
export function weekStartInstant(now: Date, timezone: string, weekStart: string): Date {
  const wall = instantToWallTime(now, timezone);
  const day = new Date(`${wall.slice(0, 10)}T00:00:00Z`).getUTCDay();
  const back = (day - (WEEKDAY[weekStart] ?? 1) + 7) % 7;
  return wallTimeToInstant(`${addDays(wall.slice(0, 10), -back)}T00:00`, timezone);
}

/** Whether a workspace is due its weekly research: it's past RESEARCH_HOUR in its own week, and no report was made
 *  since its week started. (A missed week-start day still runs later that week.) */
export function researchDue(now: Date, w: { timezone: string | null; weekStart: string | null; lastAt: Date | null }): boolean {
  const tz = w.timezone || "UTC";
  const start = weekStartInstant(now, tz, w.weekStart || "monday");
  if (now.getTime() < start.getTime() + RESEARCH_HOUR * 3_600_000) return false;
  return !w.lastAt || w.lastAt.getTime() < start.getTime();
}

/** (R0 → R1 catch-up) A due workspace that reads trends waits (at most TREND_DEFAULTS.researchWaitMs after its research
 *  hour) while pages are still due this week, so this week's platform signals are in the report; then the research runs
 *  with what it has (never blocks the plan). */
export async function waitsForSignals(db: Db, workspaceId: string, now: Date, w: { timezone: string | null; weekStart: string | null }): Promise<boolean> {
  const { on, pending } = await withWorkspace(db, workspaceId, (s) => trendsRepo.pendingReads(s, now));
  const dueAt = weekStartInstant(now, w.timezone || "UTC", w.weekStart || "monday").getTime() + RESEARCH_HOUR * 3_600_000;
  return researchWaitsForSignals({ on, pending, now: now.getTime(), dueAt });
}

/** The weekly sweep (the worker's hourly maintenance): one `research.run` job per due workspace, as ContentBee. Only
 *  workspaces a member visited lately (or new ones) are caught up (A4 fix: a dormant workspace spends nothing); the
 *  worker runs it only with AI_RESEARCH_AUTORUN on (default in production). */
export async function researchSweep(rt: AiRuntime, systemDb: Db, opts: { limit?: number } = {}): Promise<{ started: number; waiting?: number }> {
  const now = rt.clock.now();
  const all = await withSystem(systemDb, (s) => systemRepo.researchCandidates(s, now, opts.limit ?? 500));
  let started = 0;
  let waiting = 0;
  for (const w of all) {
    if (!w.active || !researchDue(now, w)) continue;
    if (await waitsForSignals(rt.db, w.workspaceId, now, w)) {
      waiting++;
      continue;
    }
    const week = dayKey(weekStartInstant(now, w.timezone || "UTC", w.weekStart || "monday"), w.timezone || "UTC");
    // (B11a) the free trial includes 2 research runs
    if ((await withWorkspace(rt.db, w.workspaceId, (s) => billingRepo.trialRunsLeft(s, "research.run"))) === 0) continue;
    await startJob(rt, { workspaceId: w.workspaceId, memberId: null }, "research.run", { week, via: "schedule" }, `week:${week}`);
    started++;
  }
  return waiting ? { started, waiting } : { started };
}

/** The weekly sweep when the AI is off: the simple version for each due workspace, right away. */
export async function researchSweepOff(db: Db, systemDb: Db, now: Date, opts: { limit?: number } = {}): Promise<{ made: number; waiting?: number }> {
  const all = await withSystem(systemDb, (s) => systemRepo.researchCandidates(s, now, opts.limit ?? 500));
  let made = 0;
  let waiting = 0;
  for (const w of all) {
    if (!w.active || !researchDue(now, w)) continue;
    if (await waitsForSignals(db, w.workspaceId, now, w)) {
      waiting++;
      continue;
    }
    await researchSimple(db, now, w.workspaceId);
    made++;
  }
  return waiting ? { made, waiting } : { made };
}
