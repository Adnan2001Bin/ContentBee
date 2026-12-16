/* Planning with the strategy agent (A5, ROADMAP A5, specs/ai/architecture.md §19): "Generate next week"
   (`plan.week`), a new campaign's proposal and "Fill empty slots" (`plan.campaign`) as AI jobs. Each loads the inputs
   inside the workspace (the business brain, the region and its season, this week's research, the business's own
   results, the best-time grids, products that may be promoted and fit the season, live campaigns and the offers they
   set, connected platforms, the posting pause and the week's posts), asks the strategy agent and lets code decide; the
   rule planner (shared/rules/posts.ts, campaign-plan.ts) stands in when the AI is off, over budget, failing or plans
   nothing usable, and says why. Planned posts are idea posts (a person approves every post); the team gets the
   "new posts planned" notice (Telegram through the notifier, in the app for members who keep that alert on). */
import { accountsRepo, analyticsRepo, auditRepo, automationRepo, campaignsRepo, membersRepo, notificationsRepo, postsRepo, prefsRepo, productsRepo, researchRepo, withWorkspace, workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
type PostRow = postsRepo.PostWithVersions;
import { countryCode, holidaysBetween } from "@contentbee/shared/markets/holidays";
import { markets } from "@contentbee/shared/markets/registry";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { promotable } from "@contentbee/shared/rules/brand-kit";
import { proposeSequence, type ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import { explicitOffer, giveawaySet } from "@contentbee/shared/rules/facts";
import { formatCaptionDate, instantToWallTime, wallTimeToInstant, dayKey } from "@contentbee/shared/rules/format";
import { campaignGiveaway, combinedGrid, fillSlotIdeas, ideaFields, inStock, planWeek, type CampaignInput, type IdeaSpec } from "@contentbee/shared/rules/posts";
import { addDays, weekDates } from "@contentbee/shared/rules/region";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { CAMPAIGN_LOOKAHEAD_DAYS, campaignOffers, liveCampaigns, offSeasonProduct, seasonOn } from "@contentbee/shared/rules/research";
import { PLAN_MAX_PER_DAY, PLAN_MAX_PER_WEEK, PLAN_LAST_HOUR, type PlanBy, type PlanFallback } from "@contentbee/shared/rules/strategy";
import { can } from "@contentbee/shared/rules/roles";
import { mergeNotify } from "@contentbee/shared/rules/notify";
import type { Giveaway, ResearchLabel, Role, SequenceStep, WallTime } from "@contentbee/shared/types";
import { fallbackOfPlan, planCampaignAi, planWeekAi, type CampaignFacts, type StrategyFacts, type WeekFacts } from "./agents/strategy";
import { uiLanguage } from "./agents/text";
import { loadBrain } from "./brain";
import type { AiNotifier } from "./meter";
import type { AiRuntime } from "./runtime";
import { AiError } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");

export type PlanDeps = { db: Db; now: () => Date; rt: AiRuntime | null; notifier: AiNotifier | null };
export type PlanRef = { workspaceId: string; memberId: string | null; runId?: string | null };

export type WeekOutcome = { by: PlanBy; fallback: PlanFallback | null; postIds: string[]; count: number; paused: boolean; model: string; provider: string };
export type ProposeOutcome = { by: PlanBy; fallback: PlanFallback | null; proposals: ProposedPost[]; model: string; provider: string };
export type FillOutcome = { by: PlanBy; fallback: PlanFallback | null; postIds: string[]; count: number; model: string; provider: string };

/** Days research findings stay fresh enough for planning. */
const RESEARCH_FRESH_DAYS = 14;

type Loaded = {
  facts: StrategyFacts;
  brain: string;
  region: WorkspaceRegion;
  tz: string;
  captionLanguages: string[];
  /** Every product (the campaign's own may be picked by the owner even when out of season). */
  products: Awaited<ReturnType<typeof productsRepo.list>>;
  grid: number[][] | undefined;
  /** The posting pause: until this wall time, or for good. */
  pausedUntil: WallTime | null;
  pausedForever: boolean;
  fmtShort: (date: string) => string;
};

export async function loadStrategy(s: ScopedTx, now: Date): Promise<Loaded> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new Error("planning: the workspace is gone");
  const region = regionOfStored(w, markets.regions());
  const tz = region.timezone;
  const today = dayKey(now, tz);
  const nowWall = instantToWallTime(now, tz);
  const ui = uiLanguage();
  const cc = countryCode(region);
  const brain = await loadBrain(s);
  const seasons = markets.seasonsFor(region.country);
  const products = await productsRepo.list(s);
  // Products that may be promoted (stock not 0, promote not off); (A5 fix) out-of-season ones only when nothing else is.
  const promo = products.filter((p) => promotable({ stock: p.stock, promote: p.promote }));
  const inSeason = promo.filter((p) => !offSeasonProduct({ name: p.name, tags: p.tags, category: p.category }, today, seasons));
  const pick = (inSeason.length ? inSeason : promo).map((p) => ({ id: p.id, name: p.name, category: p.category }));
  const grids = await automationRepo.bestTimes(s);
  const accounts = (await accountsRepo.list(s)).map((a) => a.platform);
  const enabled = registry.enabled().map((m) => m.id);
  const connected = enabled.filter((id) => accounts.includes(id));
  const platforms = (connected.length ? connected : enabled) as PlatformId[];
  // This week's research: only VERIFIED and ESTIMATED findings are evidence; AI suggestions are unproven ideas; a
  // finding whose quote wasn't on the cited page is never used (A5 fix).
  const last = await researchRepo.latest(s);
  const fresh = last && now.getTime() - last.updatedAt.getTime() < RESEARCH_FRESH_DAYS * 864e5 ? last : null;
  const rows = (fresh?.findings ?? []).filter((f) => !f.hidden && !(Array.isArray(f.rejected) && f.rejected.length));
  const top = fresh?.top as { label?: ResearchLabel; title?: string; ideas?: string[] } | undefined;
  const findings = [
    ...(top?.title && top.label && top.label !== "ai" ? [{ id: "top", label: top.label, title: top.title, detail: "" }] : []),
    ...rows.filter((f) => f.label === "verified" || f.label === "estimated").map((f) => ({ id: f.id, label: f.label as ResearchLabel, title: f.title, detail: f.detail })),
  ];
  const ideas = [...(top?.ideas ?? []), ...rows.filter((f) => f.label === "ai").map((f) => f.title)].slice(0, 6);
  const insights = (await analyticsRepo.listInsights(s)).filter((i) => !i.undone).map((i) => ({ id: i.id, label: i.label as ResearchLabel, title: i.title, evidence: i.evidence }));
  const holidays = holidaysBetween(region, today, addDays(today, 30)).map((h) => ({ id: h.id, name: h.name, date: h.date }));
  const near = new Set(holidays.map((h) => h.id));
  const farHolidays = [...new Set(holidaysBetween(region, today, addDays(today, 366)).filter((h) => !near.has(h.id)).map((h) => h.name))];
  // Campaigns running now or starting soon, not paused; only explicit offers count (A5 fix).
  const live = liveCampaigns(
    (await campaignsRepo.list(s)).map((c) => ({ id: c.id, name: c.name, goal: c.goal, status: c.status, start: c.startDate, end: c.endDate, paused: c.paused })),
    today,
    addDays(today, CAMPAIGN_LOOKAHEAD_DAYS),
  );
  const offers = campaignOffers(live);
  const fmtDate = (date: string) => formatCaptionDate(date, ui, cc, { weekday: "long", day: "numeric", month: "long" });
  const weekdays = Array.from({ length: 7 }, (_, d) => formatCaptionDate(`2026-01-${pad(5 + d)}`, ui, cc, { weekday: "long" }));
  const mix = ((fresh?.mix as { pillar: string; percent: number }[] | undefined) ?? []).filter((m) => m && typeof m.pillar === "string");
  const pausedUntil = w.pausedForever ? null : w.pausedUntil && w.pausedUntil.getTime() > now.getTime() ? instantToWallTime(w.pausedUntil, tz) : null;
  const season = seasonOn(today, seasons);
  return {
    facts: {
      today,
      nowWall,
      uiLanguage: ui,
      country: region.country,
      seasons,
      season,
      fmtDate,
      weekdays,
      platforms,
      grids,
      mix,
      products: pick,
      insights,
      findings,
      ideas,
      holidays,
      farHolidays,
      campaigns: live.map((c) => ({ id: c.id, name: c.name, start: c.start, end: c.end, offer: offers.find((o) => o.campaignId === c.id)?.text ?? null })),
      offers,
    },
    brain: brain.text,
    region,
    tz,
    captionLanguages: w.captionLanguages?.length ? w.captionLanguages : [brain.data.defaultLanguage],
    products,
    grid: combinedGrid(grids as Partial<Record<PlatformId, number[][]>>),
    pausedUntil,
    pausedForever: !!w.pausedForever,
    fmtShort: (date: string) => formatCaptionDate(date, ui, cc, { day: "numeric", month: "long" }),
  };
}

/** Idea posts from planner specs (the one way planned posts are made: the API's planning and research use it too). */
export async function insertIdeas(s: ScopedTx, at: { tz: string; captionLanguages: string[] }, specs: IdeaSpec[], createdBy: string | null): Promise<PostRow[]> {
  const enabled = registry.enabled().map((m) => m.id);
  const out: PostRow[] = [];
  for (const spec of specs) {
    const f = ideaFields(spec, at.captionLanguages, enabled);
    out.push(
      await postsRepo.create(
        s,
        { title: f.title, productId: f.productId, format: f.format, status: f.status, scheduledAt: wallTimeToInstant(f.scheduledAt, at.tz), pillar: f.pillar, campaignId: f.campaignId, step: f.step, createdBy, ...(f.giveaway ? { giveaway: f.giveaway } : {}), ...(f.plan ? { plan: f.plan } : {}) },
        f.platforms.map((platform) => ({ platform, captions: f.captions, hashtags: [], ratio: "" })),
      ),
    );
  }
  return out;
}

/** The "new posts planned" notice in the app, for active members who may edit and keep that alert on in the app. */
export async function plannedInApp(s: ScopedTx, n: { count: number; what: string; link: string; exceptMemberId: string | null }, now: Date): Promise<number> {
  if (n.count < 1) return 0;
  let sent = 0;
  for (const m of await membersRepo.list(s)) {
    if (m.status !== "active" || m.id === n.exceptMemberId || !can(m.role as Role, "edit")) continue;
    const prefs = await prefsRepo.get(s, m.id);
    if (!mergeNotify(prefs?.notify as Parameters<typeof mergeNotify>[0]).posts_planned?.inapp) continue;
    await notificationsRepo.add(s, { kind: "posts_planned", memberId: m.id, text: `ContentBee planned ${n.count === 1 ? "a new post" : `${n.count} new posts`} ${n.what}. They're ideas for now: open them to write and send for approval.`, link: n.link, at: now });
    sent++;
  }
  return sent;
}

async function tellPlanned(d: PlanDeps, ref: PlanRef, n: { count: number; what: string; link: string }): Promise<void> {
  if (n.count < 1 || !d.notifier) return;
  await d.notifier.notify(ref.workspaceId, { kind: "posts_planned", count: n.count, what: n.what, by: "ContentBee", link: n.link, exceptMemberId: ref.memberId }).catch(() => {});
}

/* ---------- the week ---------- */

type WeekCtx = { l: Loaded; days: WeekFacts["days"]; existing: WeekFacts["existing"]; rules: IdeaSpec[]; paused: boolean; first: string };

async function weekContext(s: ScopedTx, now: Date, date: string): Promise<WeekCtx> {
  const l = await loadStrategy(s, now);
  const dates = weekDates(date, l.region.weekStart);
  const rows = await postsRepo.list(s, { from: wallTimeToInstant(`${dates[0]}T00:00`, l.tz), to: wallTimeToInstant(`${addDays(dates[6], 1)}T00:00`, l.tz) });
  const existing = rows.filter((p) => p.scheduledAt).map((p) => {
    const wall = instantToWallTime(p.scheduledAt!, l.tz);
    return { date: wall.slice(0, 10), hour: Number(wall.slice(11, 13)), title: p.title, pillar: p.pillar, format: p.format };
  });
  // Paused: no post before the pause ends (for good: none at all).
  const blocked = (wall: string) => l.pausedForever || (!!l.pausedUntil && wall < l.pausedUntil);
  const days = dates.map((d) => {
    const taken = existing.filter((e) => e.date === d).length;
    if (d < l.facts.today || `${d}T${pad(PLAN_LAST_HOUR)}:00` <= l.facts.nowWall) return { date: d, room: 0, why: "in the past" };
    if (blocked(`${d}T${pad(PLAN_LAST_HOUR)}:00`)) return { date: d, room: 0, why: "posting is paused" };
    return { date: d, room: Math.max(0, PLAN_MAX_PER_DAY - taken), ...(taken >= PLAN_MAX_PER_DAY ? { why: "full" } : {}) };
  });
  const promo = l.facts.products.map((p) => ({ id: p.id, name: p.name, stock: null, promote: true }));
  const rules = planWeek({ date, weekStart: l.region.weekStart, now: l.facts.nowWall, posts: existing.map((e) => ({ scheduledAt: `${e.date}T${pad(e.hour)}:00` })), products: promo, grid: l.grid }).filter((x) => !blocked(x.at));
  return { l, days, existing, rules, paused: l.pausedForever || days.some((d) => d.why === "posting is paused"), first: dates[0] };
}

/** "Generate next week": idea posts for the week holding `date`, planned by the strategy agent (or the rule planner
 *  when the AI is off, over budget, failing or plans nothing usable). */
export async function planWeekRun(d: PlanDeps, ref: PlanRef, date: string, progress: (pct: number) => Promise<void> = async () => {}): Promise<WeekOutcome> {
  const ctx = await withWorkspace(d.db, ref.workspaceId, (s) => weekContext(s, d.now(), date));
  await progress(15);
  let specs = ctx.rules;
  let by: PlanBy = "rules";
  let fallback: PlanFallback | null = d.rt ? null : "off";
  let model = "";
  let provider = "stand-in";
  const room = ctx.days.reduce((n, x) => n + x.room, 0);
  if (d.rt && room > 0) {
    try {
      const facts: WeekFacts = { ...ctx.l.facts, days: ctx.days, existing: ctx.existing, maxNew: Math.min(PLAN_MAX_PER_WEEK, room) };
      const res = await planWeekAi(d.rt, { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId ?? null, jobId: ref.runId ?? null }, facts, ctx.l.brain);
      model = res.model;
      provider = res.provider;
      if (res.value.length || !ctx.rules.length) {
        specs = res.value;
        by = "ai";
      } else fallback = "failed";
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      fallback = fallbackOfPlan(e.kind);
    }
  }
  if (by === "rules") specs = specs.map((x) => ({ ...x, plan: { why: x.plan?.why ?? "", by: "rules", fallback } }));
  await progress(80);
  const what = `for the week of ${ctx.l.fmtShort(ctx.first)}`;
  const now = d.now();
  const made = await withWorkspace(d.db, ref.workspaceId, async (s) => {
    const rows = await insertIdeas(s, { tz: ctx.l.tz, captionLanguages: ctx.l.captionLanguages }, specs, ref.memberId);
    await auditRepo.append(s, { actorMemberId: null, actorLabel: "ContentBee", via: "ai", action: "posts.planned", detail: { what: `Planned ${rows.length} posts for the week of ${ctx.first}${by === "ai" ? " with the AI" : fallback ? ` (simple plan: ${fallback})` : ""}` } });
    await plannedInApp(s, { count: rows.length, what, link: "/app/calendar", exceptMemberId: ref.memberId }, now);
    return rows;
  });
  await tellPlanned(d, ref, { count: made.length, what, link: "/app/calendar" });
  return { by, fallback, postIds: made.map((r) => r.id), count: made.length, paused: ctx.paused && made.length === 0, model, provider };
}

/* ---------- campaigns ---------- */

const offerOf = (name: string, goal: string) => (explicitOffer(`${name} · ${goal}`) ? `${name}${goal ? `: ${goal}` : ""}` : null);

/** The campaign's products for the agent: the owner's picks that aren't out of stock, in-season ones first. */
function campaignProducts(l: Loaded, ids: string[]): StrategyFacts["products"] {
  const list = inStock(ids, l.products).map((p) => l.products.find((x) => x.id === p.id)!);
  const off = (p: (typeof list)[number]) => offSeasonProduct({ name: p.name, tags: p.tags, category: p.category }, l.facts.today, l.facts.seasons);
  return [...list.filter((p) => !off(p)), ...list.filter(off)].map((p) => ({ id: p.id, name: p.name, category: p.category }));
}

async function fillCampaign(d: PlanDeps, ref: PlanRef, l: Loaded, c: CampaignFacts["campaign"], productIds: string[], slots: ProposedPost[]): Promise<{ plan: ProposedPost[]; by: PlanBy; fallback: PlanFallback | null; model: string; provider: string }> {
  const rules = (fallback: PlanFallback | null) => slots.map((x) => ({ ...x, by: "rules" as const, fallback }));
  if (!d.rt) return { plan: rules("off"), by: "rules", fallback: "off", model: "", provider: "stand-in" };
  if (!slots.length) return { plan: [], by: "rules", fallback: null, model: "", provider: "stand-in" };
  try {
    const facts: CampaignFacts = { ...l.facts, products: campaignProducts(l, productIds), campaign: c, slots };
    const res = await planCampaignAi(d.rt, { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId ?? null, jobId: ref.runId ?? null }, facts, l.brain);
    const ai = res.value.some((x) => x.by === "ai");
    // Slots the AI's answer didn't pass keep the rule planner's version (and say so).
    return { plan: res.value.map((x) => (x.by === "ai" ? x : { ...x, by: "rules" as const, fallback: "failed" as const })), by: ai ? "ai" : "rules", fallback: ai ? null : "failed", model: res.model, provider: res.provider };
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    const f = fallbackOfPlan(e.kind);
    return { plan: rules(f), by: "rules", fallback: f, model: "", provider: "stand-in" };
  }
}

/** A new campaign's plan (nothing saved): code lays out the slots (steps lined up with the dates, best free hours), the
 *  strategy agent fills what each is about. The API checked the input before the job started. */
export async function proposeRun(d: PlanDeps, ref: PlanRef, input: CampaignInput, progress: (pct: number) => Promise<void> = async () => {}): Promise<ProposeOutcome> {
  const l = await withWorkspace(d.db, ref.workspaceId, (s) => loadStrategy(s, d.now()));
  await progress(15);
  const products = campaignProducts(l, input.productIds);
  const slots = proposeSequence({ type: input.type, name: input.name.trim(), start: input.start, end: input.end, products, today: l.facts.today }, l.grid);
  const campaign = { id: null, name: input.name.trim(), type: input.type, goal: input.goal, start: input.start, end: input.end, platforms: input.platforms, offer: offerOf(input.name, input.goal), giveaway: campaignGiveaway(input), notes: input.notes ?? "" };
  const r = await fillCampaign(d, ref, l, campaign, input.productIds, slots);
  return { by: r.by, fallback: r.fallback, proposals: r.plan, model: r.model, provider: r.provider };
}

/** "Fill empty slots": an idea post for every slot of the campaign's sequence without one (the rule planner's slots,
 *  lined up with the campaign's dates), made by the strategy agent when it can. */
export async function fillRun(d: PlanDeps, ref: PlanRef, campaignId: string, progress: (pct: number) => Promise<void> = async () => {}): Promise<FillOutcome> {
  const loaded = await withWorkspace(d.db, ref.workspaceId, async (s) => {
    const l = await loadStrategy(s, d.now());
    const c = await campaignsRepo.get(s, campaignId);
    if (!c) return null;
    const posts = await postsRepo.list(s, { campaignId });
    const giveaway = (posts.find((p) => p.giveaway)?.giveaway as Giveaway | null | undefined) ?? null;
    const ideas = fillSlotIdeas(
      { id: c.id, name: c.name, start: c.startDate, end: c.endDate, sequence: c.sequence as SequenceStep[], platforms: c.platforms as PlatformId[], productIds: c.productIds },
      posts.map((p) => ({ step: p.step as SequenceStep | null })),
      l.products.map((p) => ({ id: p.id, name: p.name, stock: p.stock })),
      l.facts.today,
      l.grid,
      giveaway,
    );
    return { l, c, ideas, giveaway };
  });
  if (!loaded) throw new AiError("invalid", "That campaign no longer exists.", { retryable: false });
  await progress(15);
  const { l, c, ideas, giveaway } = loaded;
  const slots: ProposedPost[] = ideas.map((x) => ({ step: x.step!, date: x.at.slice(0, 10), hour: Number(x.at.slice(11, 13)), productId: x.productId, title: x.title, format: x.format, why: x.plan?.why ?? "" }));
  const campaign = { id: c.id, name: c.name, type: "Something else", goal: c.goal, start: c.startDate, end: c.endDate, platforms: c.platforms as PlatformId[], offer: offerOf(c.name, c.goal), giveaway: giveawaySet(giveaway) ? giveaway : null, notes: "" };
  const r = await fillCampaign(d, ref, l, campaign, c.productIds, slots);
  const specs: IdeaSpec[] = ideas.map((x, i) => {
    const p = r.plan[i] ?? slots[i];
    return { ...x, title: p.title, productId: p.productId, format: p.format, at: `${p.date}T${pad(p.hour)}:00`, plan: { why: p.why ?? x.plan?.why ?? "", by: p.by ?? "rules", fallback: p.by === "ai" ? null : r.fallback } };
  });
  await progress(80);
  const now = d.now();
  const what = `for the campaign “${c.name}”`;
  const made = await withWorkspace(d.db, ref.workspaceId, async (s) => {
    const rows = await insertIdeas(s, { tz: l.tz, captionLanguages: l.captionLanguages }, specs, ref.memberId);
    await auditRepo.append(s, { actorMemberId: null, actorLabel: "ContentBee", via: "ai", action: "campaign.filled", targetType: "campaign", targetId: c.id, detail: { what: `Drafted ${rows.length} posts for “${c.name}”${r.by === "ai" ? " with the AI" : ""}` } });
    await plannedInApp(s, { count: rows.length, what, link: `/app/campaigns/${c.id}`, exceptMemberId: ref.memberId }, now);
    return rows;
  });
  await tellPlanned(d, ref, { count: made.length, what, link: `/app/campaigns/${c.id}` });
  return { by: r.by, fallback: r.fallback, postIds: made.map((x) => x.id), count: made.length, model: r.model, provider: r.provider };
}
