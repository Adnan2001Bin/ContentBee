/* Planning (api.md §2.4): campaigns, "generate next week", and research with its plan items.
   (A5) "Generate next week", a new campaign's proposal and "Fill empty slots" run the strategy agent as AI jobs
   (packages/ai plan-run.ts); the rule planner (shared/rules/campaign-plan.ts, posts.ts) stands in when the AI is off
   (an already finished job), over budget or failing. Research runs the A4 research agent as a job (research-run.ts),
   with the code-made simple version when the AI can't. */
import { campaignsRepo, postsRepo, productsRepo, researchRepo, trendsRepo, withWorkspace } from "@contentbee/db";
import { proposeSequence, type ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import { announcesOffer, businessWords, ideaOfferProblem, plannable, shopWordIn, shopWordNote, softwareFacts, type SoftwareFacts } from "@contentbee/shared/rules/facts";
import { isSoftware } from "@contentbee/shared/rules/business-kind";
import { CAMPAIGN_LOOKAHEAD_DAYS, campaignOffers, campaignStatusOn, findingOfferProblem, liveCampaigns, offerForIdea, offerIdeaFits, offerIdeaFitsAny, type SetOffer } from "@contentbee/shared/rules/research";
import { campaignGiveaway, campaignIdeas, campaignProblem, duplicateDates, inStock, researchSlot, withEvents, type CampaignInput } from "@contentbee/shared/rules/posts";
import { countText, stepFitsDate } from "@contentbee/shared/rules/strategy";
import { weekKey } from "@contentbee/shared/rules/auto-plan";
import { addDays } from "@contentbee/shared/rules/region";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import type { Campaign, PlatformSignal, ResearchFallback, ResearchFinding, ResearchLabel, ResearchReport, ResearchSource, SequenceStep } from "@contentbee/shared/types";
import { fillRun, finishedJob, inlineJob, plannedInApp, planWeekRun, proposeRun, researchSimple, startJob, type JobView } from "@contentbee/ai";
import { aiOn } from "./ai";
import { HttpError } from "../errors";
import { needGateIn, needPosts, needTrialRun, usageNotice } from "./billing";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";
import { tell } from "./telegram";
import { createIdeas, enabledIds, here, planningGrid, toInstant, toWall, type Here } from "./posts";
import { toProduct } from "./products";
import { checkView } from "./trends";

const CAMPAIGN_GONE = "That campaign no longer exists.";

/* ---------- campaigns ---------- */

/** (A4 fix) The status follows the dates (`campaignStatusOn`): a draft until it starts, active while it runs, then
 *  finished. */
function toCampaign(r: campaignsRepo.CampaignWithProducts, today: string, stats?: campaignsRepo.CampaignStats): Campaign {
  return {
    id: r.id,
    name: r.name,
    status: campaignStatusOn({ status: r.status, start: r.startDate, end: r.endDate }, today),
    start: r.startDate,
    end: r.endDate,
    goal: r.goal,
    platforms: r.platforms as PlatformId[],
    productIds: r.productIds,
    slots: Math.max(r.sequence.length, stats?.posts ?? 0),
    published: stats?.published ?? 0,
    reach: stats?.reach ?? 0,
    clicks: stats?.clicks ?? 0,
    coverProductId: r.coverProductId ?? r.productIds[0] ?? "",
    sequence: r.sequence as SequenceStep[],
    ...(r.paused ? { paused: true } : {}),
  };
}

async function campaignView(h: Here, id: string): Promise<Campaign> {
  const c = await campaignsRepo.get(h.s, id);
  if (!c) throw new HttpError("not_found", CAMPAIGN_GONE);
  return toCampaign(c, h.nowWall.slice(0, 10), (await campaignsRepo.stats(h.s)).get(id));
}

export function listCampaigns(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Campaign[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const today = (await here(s, deps)).nowWall.slice(0, 10);
    const stats = await campaignsRepo.stats(s);
    return (await campaignsRepo.list(s)).map((c) => toCampaign(c, today, stats.get(c.id)));
  });
}

export function getCampaign(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<Campaign> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => campaignView(await here(s, deps), id));
}

/** The input's problem as 422, or the workspace's products. (BT1) The type must be one of the business type's own. */
async function checkCampaign(h: Here, input: CampaignInput) {
  const products = await productsRepo.list(h.s);
  const problem = campaignProblem(input, h.nowWall.slice(0, 10), enabledIds(), { ...businessWords(h.ws), products: products.map((p) => toProduct(p)) });
  if (problem) throw new HttpError("invalid", problem);
  if (input.productIds.some((id) => !products.some((p) => p.id === id))) throw new HttpError("invalid", "One of these products no longer exists.", { productIds: "unknown" });
  return products;
}

const planDeps = (deps: ServiceDeps) => ({ db: deps.db, now: () => deps.clock.now(), rt: deps.ai ?? null, notifier: deps.bot ?? null });

/** (A5) A new campaign's plan by the strategy agent (nothing saved), as an AI job: the input is checked first (422
 *  right away); AI off: the rule planner's plan as an already finished job. */
export async function propose(deps: ServiceDeps, ctx: WorkspaceCtx, input: CampaignInput): Promise<JobView> {
  await needGateIn(deps, ctx.workspaceId, "campaigns");
  await needPosts(deps, ctx.workspaceId);
  await withWorkspace(deps.db, ctx.workspaceId, async (s) => checkCampaign(await here(s, deps), input));
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  const job = { mode: "propose", campaign: input };
  if (!aiOn(deps)) return finishedJob({ db: deps.db, clock: deps.clock }, ref, "plan.campaign", job, await proposeRun(planDeps(deps), ref, input));
  return startJob(deps.ai, ref, "plan.campaign", job, "propose");
}

/** (A5 fix) What's wrong with the plan a client sends back for a new campaign, or null. Code decides: each step on a
 *  date that fits it (launch on the start date, last chance on the end date, teaser just before), not in the past, at
 *  a planned hour; products of the campaign that aren't out of stock; no offer the campaign doesn't set. `software`
 *  (BT1): what a software business's own words back (its trial is no offer; a shop's words are out). */
export function proposalProblem(plan: ProposedPost[], input: CampaignInput, products: { id: string; stock: number | null }[], today: string, software: SoftwareFacts | null = null): string | null {
  // The campaign's own name and goal back its posts' words (A3's gate reads them the same way); nothing else does.
  const offer = `${input.name} · ${input.goal}`;
  const giveaway = campaignGiveaway(input);
  for (const p of plan) {
    if (p.date < today) return "The campaign can't start in the past.";
    if (!stepFitsDate(p.step, p.date, input.start, input.end)) return `The ${p.step.toLowerCase()} post must be on a day that fits the campaign's dates.`;
    if (p.hour < 6 || p.hour > 23) return "Pick a time between 06:00 and 23:00.";
    if (p.productId && (!input.productIds.includes(p.productId) || products.find((x) => x.id === p.productId)?.stock === 0)) return software ? "A post uses a plan or feature that isn't in this campaign." : "A post uses a product that isn't in this campaign or is out of stock.";
    if (!plannable(p.title, { offers: offer, giveaway, software }) || (!giveaway && !offerIdeaFits(p.title, offer, software))) {
      const shop = software ? shopWordIn(p.title, software.own) : null;
      return ideaOfferProblem(p.title, { offers: offer, giveaway, software }) ?? (shop ? shopWordNote(shop) : "A post announces an offer this campaign doesn't set.");
    }
  }
  return null;
}

/** The campaign as a draft with one idea post per slot, in one transaction. */
export async function createCampaign(deps: ServiceDeps, ctx: WorkspaceCtx, input: CampaignInput & { proposals?: ProposedPost[] }): Promise<Campaign> {
  await needGateIn(deps, ctx.workspaceId, "campaigns");
  await needPosts(deps, ctx.workspaceId);
  let made = 0;
  const camp = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const products = await checkCampaign(h, input);
    const today = h.nowWall.slice(0, 10);
    // (A5 re-test) Without a plan from the client, the rule planner's, with the posts already planned counted.
    const busy = input.proposals?.length ? [] : (await postsRepo.list(s, { from: toInstant(h, `${addDays(input.start, -3)}T00:00`), to: toInstant(h, `${addDays(input.end, 1)}T00:00`) })).filter((p) => p.scheduledAt).map((p) => { const w = toWall(h, p.scheduledAt!); return { date: w.slice(0, 10), hour: Number(w.slice(11, 13)), platforms: p.versions.map((v) => v.platform) }; });
    const plan = input.proposals?.length ? input.proposals : proposeSequence({ ...input, businessType: h.ws.category, products: inStock(input.productIds, products), today, nowWall: h.nowWall, busy, platforms: input.platforms }, await planningGrid(s));
    if (plan.some((p) => p.productId && !products.some((x) => x.id === p.productId))) throw new HttpError("invalid", "One of these products no longer exists.", { proposals: "unknown" });
    const problem = proposalProblem(plan, input, products, today, softwareFacts(businessWords(h.ws), products.map((p) => toProduct(p)), input));
    if (problem) throw new HttpError("invalid", problem, { proposals: "invalid" });
    const c = await campaignsRepo.create(
      s,
      { name: input.name.trim(), status: "draft", startDate: input.start, endDate: input.end, goal: input.goal, platforms: input.platforms, sequence: plan.map((p) => p.step), coverProductId: input.productIds[0] },
      input.productIds,
    );
    made = (await createIdeas(h, campaignIdeas(input, c.id, plan), ctx.member.id)).length;
    await audit(s, ctx, "campaign.created", `Created campaign “${c.name}” with ${countText(plan.length, { one: "post", other: "posts" })}`, { type: "campaign", id: c.id });
    await plannedInApp(s, { count: made, what: `for the campaign “${c.name}”`, link: `/app/campaigns/${c.id}`, exceptMemberId: ctx.member.id }, deps.clock.now());
    return campaignView(h, c.id);
  });
  tell(deps, ctx.workspaceId, { kind: "posts_planned", count: made, what: `for the campaign “${camp.name}”`, by: ctx.member.label, link: `/app/campaigns/${camp.id}`, exceptMemberId: ctx.member.id });
  await usageNotice(deps, ctx.workspaceId);
  return camp;
}

export type CampaignPatch = Partial<Pick<Campaign, "name" | "goal" | "start" | "end" | "paused">>;

/** Edits a campaign. `paused` keeps its posts but none go out (the scheduler skips them, B7). */
export function updateCampaign(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, patch: CampaignPatch): Promise<Campaign> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const c = await campaignsRepo.get(s, id);
    if (!c) throw new HttpError("not_found", CAMPAIGN_GONE);
    if (patch.name !== undefined && !patch.name.trim()) throw new HttpError("invalid", "Give the campaign a name.", { name: "required" });
    if ((patch.end ?? c.endDate) < (patch.start ?? c.startDate)) throw new HttpError("invalid", "The end date must be on or after the start date.", { end: "before_start" });
    await campaignsRepo.update(s, id, {
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.goal !== undefined ? { goal: patch.goal } : {}),
      ...(patch.start !== undefined ? { startDate: patch.start } : {}),
      ...(patch.end !== undefined ? { endDate: patch.end } : {}),
      ...(patch.paused !== undefined ? { paused: patch.paused } : {}),
    });
    const name = patch.name?.trim() || c.name;
    await audit(s, ctx, "campaign.updated", patch.paused !== undefined ? `${patch.paused ? "Paused" : "Resumed"} campaign “${name}”` : `Edited campaign “${name}”`, { type: "campaign", id });
    return campaignView(h, id);
  });
}

/** A draft copy with the same products and sequence (no posts), from a week ahead if the original has started. */
export function duplicateCampaign(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<Campaign> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const c = await campaignsRepo.get(s, id);
    if (!c) throw new HttpError("not_found", CAMPAIGN_GONE);
    const dates = duplicateDates({ start: c.startDate, end: c.endDate }, h.nowWall.slice(0, 10));
    const copy = await campaignsRepo.create(
      s,
      { name: `${c.name} (copy)`, status: "draft", startDate: dates.start, endDate: dates.end, goal: c.goal, platforms: c.platforms, sequence: c.sequence, coverProductId: c.coverProductId },
      c.productIds,
    );
    await audit(s, ctx, "campaign.duplicated", `Duplicated campaign “${c.name}”`, { type: "campaign", id: copy.id });
    return campaignView(h, copy.id);
  });
}

/** (A5) "Fill empty slots with AI": the strategy agent drafts an idea post for every slot without one, as an AI job
 *  (its result says how many were added). AI off: the rule planner's posts as an already finished job. */
export async function fillSlots(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<JobView> {
  await needGateIn(deps, ctx.workspaceId, "campaigns");
  await needPosts(deps, ctx.workspaceId);
  await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    if (!(await campaignsRepo.get(s, id))) throw new HttpError("not_found", CAMPAIGN_GONE);
  });
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  const job = { mode: "fill", campaignId: id };
  if (!aiOn(deps)) return finishedJob({ db: deps.db, clock: deps.clock }, ref, "plan.campaign", job, await fillRun(planDeps(deps), ref, id));
  return startJob(deps.ai, ref, "plan.campaign", job, `fill:${id}`);
}

/* ---------- the week planner ---------- */

/** (A5) "Generate next week": the strategy agent plans idea posts for the week holding `date`, as an AI job (its result
 *  holds the new posts' ids). AI off: the rule planner's posts as an already finished job. The team gets the
 *  "new posts planned" notice either way. */
export async function generateWeek(deps: ServiceDeps, ctx: WorkspaceCtx, date: string): Promise<JobView> {
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  // (AWP) A week is known by its first day (the region's week start), whatever day of it was sent: the button and
  // ContentBee's automatic weekly plan start the same job with the same key, so they never plan one week twice.
  const week = await withWorkspace(deps.db, ctx.workspaceId, async (s) => weekKey(date, (await here(s, deps)).ws.region.weekStart));
  // (B11a) posts left this period, and the trial's 2 week plans
  await needPosts(deps, ctx.workspaceId);
  await needTrialRun(deps, ctx.workspaceId, "plan.week");
  if (!aiOn(deps)) return inlineJob({ db: deps.db, clock: deps.clock }, ref, "plan.week", { date: week }, `week:${week}`, (runId) => planWeekRun(planDeps(deps), { ...ref, runId }, week));
  return startJob(deps.ai, ref, "plan.week", { date: week }, `week:${week}`);
}

/* ---------- research ---------- */

/** Seasonal events link to a campaign whose name holds the event's name (e.g. Mother's Day → "Mother's Day Gift Edit"). */
const norm = (t: string) => t.toLowerCase().replace(/[’']/g, "'");

async function report(h: Here, deps: ServiceDeps): Promise<ResearchReport> {
  const r = await researchRepo.latest(h.s);
  const inPlan = await researchRepo.planItems(h.s);
  const campaigns = await campaignsRepo.list(h.s);
  const today = h.nowWall.slice(0, 10);
  const base: ResearchReport = r
    ? {
        week: r.week,
        updatedAt: toWall(h, r.updatedAt),
        region: r.region,
        top: r.top as ResearchReport["top"],
        findings: r.findings
          .filter((f) => !f.hidden)
          .map((f) => {
            // A4 rows always have a basis: their (possibly empty) source list is shown as checked.
            const sources = (f.sources as ResearchSource[] | null) ?? [];
            return { id: f.id, label: f.label as ResearchLabel, topic: f.topic as ResearchFinding["topic"], title: f.title, detail: f.detail, source: f.source, confidence: f.confidence as ResearchFinding["confidence"], ...(sources.length || f.basis ? { sources } : {}), ...(f.basis ? { basis: f.basis } : {}) };
          }),
        competitors: r.competitors.map((c) => ({ name: c.name, handle: c.handle, postsPerWeek: c.postsPerWeek, formats: c.formats, themes: c.themes, followers: c.followers, engagementRate: c.engagementRate, label: c.label as ResearchLabel, ...(c.basis ? { basis: c.basis } : {}), ...(c.url ? { url: c.url } : {}) })),
        events: [],
        mix: r.mix as ResearchReport["mix"],
        by: r.madeBy === "ai" ? "ai" : "stand-in",
        fallback: (r.fallback as ResearchFallback | null) ?? null,
        searches: r.searches,
      }
    : { week: 0, updatedAt: h.nowWall, region: h.ws.region.country, top: { label: "ai", title: "", ideas: [], source: "" }, findings: [], competitors: [], events: [], mix: [] };
  const withLinks = withEvents(base, h.ws.region, today, h.ws.category);
  const events = withLinks.events.map((e) => {
    const c = campaigns.find((x) => norm(x.name).includes(norm(e.name)) && x.endDate >= today && x.startDate <= addDays(e.date, 1));
    return c ? { ...e, campaignId: c.id } : e;
  });
  // (R1) What the business's own browser read on the platforms this week (counts of public top posts), with dates
  const { groups } = await trendsRepo.weekSignals(h.s, h.now);
  const signals: PlatformSignal[] = groups.map((g) => ({ platform: g.platform as PlatformId, kind: g.kind, target: g.target, title: g.title, posts: g.posts, formats: g.formats, medianLikes: g.medianLikes, medianComments: g.medianComments, medianViews: g.medianViews, hooks: g.hooks, sounds: g.sounds, readAt: toWall(h, new Date(g.readAt)), url: g.url }));
  // (R3) the twice-weekly trend check: its newest result (an extra post for approval, or why none) and the next check
  const settings = await trendsRepo.settings(h.s);
  const trendCheck = await checkView(deps, h.s, settings.checkOn);
  return { ...withLinks, events, inPlan, ...(signals.length ? { signals } : {}), trendCheck };
}

export function research(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<ResearchReport> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => report(await here(s, deps), deps));
}

/** (A4) Runs this week's research again as a job (202 + its id; the page follows it and then reads the report).
 *  AI off: the simple version is made right away and the job is already finished. A repeat while one runs returns it. */
export async function runResearch(deps: ServiceDeps, ctx: WorkspaceCtx) {
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  // (B11a) the trial's 2 research runs
  await needTrialRun(deps, ctx.workspaceId, "research.run");
  if (!aiOn(deps)) {
    const out = await researchSimple(deps.db, deps.clock.now(), ctx.workspaceId);
    return finishedJob({ db: deps.db, clock: deps.clock }, ref, "research.run", { via: "manual" }, out);
  }
  return startJob(deps.ai, ref, "research.run", { via: "manual" }, "run");
}

const OTHER_OFFER = "This idea is a different offer from the one you set. Set that offer in a campaign first.";

/** (BT1) What a software business's own words back in the plan (null: it sells goods). */
const softwareIn = async (h: Here): Promise<SoftwareFacts | null> =>
  isSoftware(h.ws.category) ? softwareFacts(businessWords(h.ws), (await productsRepo.list(h.s)).map((p) => toProduct(p))) : null;

/** (A4 fix) The offers the owner set through campaigns running now or starting soon (not paused). (A5 fix) Only
 *  explicit offers count ("20% off coats", not "Holiday Sale"), all of them, in a fixed order. (BT1) A software
 *  business's own free trial isn't one. */
async function setOffers(h: Here, software: SoftwareFacts | null): Promise<SetOffer[]> {
  const today = h.nowWall.slice(0, 10);
  const live = liveCampaigns(
    (await campaignsRepo.list(h.s)).map((c) => ({ id: c.id, name: c.name, goal: c.goal, status: c.status, start: c.startDate, end: c.endDate, paused: c.paused })),
    today,
    addDays(today, CAMPAIGN_LOOKAHEAD_DAYS),
  );
  return campaignOffers(live).filter((o) => !software || announcesOffer(o.text, software));
}

/** Adds (or takes back) the idea post for a finding or an idea chip. Answers whether it is in the plan now. */
async function togglePlan(h: Here, ctx: WorkspaceCtx, key: string, title: string, opts: { finding?: boolean } = {}): Promise<boolean> {
  const plan = await researchRepo.planItems(h.s);
  const existing = plan[key];
  if (existing) {
    const p = await postsRepo.get(h.s, existing);
    if (p?.status === "idea") await postsRepo.softDelete(h.s, existing, h.now);
    await researchRepo.removePlanItem(h.s, key);
    await audit(h.s, ctx, "research.unplanned", `Removed “${title}” from the plan`);
    return false;
  }
  // A3 fix: research never plans an offer or a giveaway nobody set.
  // (A4) A finding's figure ("searches rose 40%") is a statistic, not an offer.
  // (A4 fix) An offer the owner set in a live campaign backs ideas that use that offer (only it); the idea post joins
  // that campaign, so the writer gets the offer's facts.
  const software = await softwareIn(h);
  const offers = await setOffers(h, software);
  const all = offers.map((o) => o.text).join(" · ");
  const problem = opts.finding ? findingOfferProblem(title, all, software) : (ideaOfferProblem(title, { offers: all, software }) ?? (offerIdeaFitsAny(title, offers.map((o) => o.text), software) ? null : OTHER_OFFER));
  if (problem) throw new HttpError("invalid", problem, { idea: "offer" });
  const at = researchSlot(h.nowWall, Object.keys(plan).length % 6, await planningGrid(h.s));
  // The idea joins the campaign whose offer it uses (the first that backs it, in a fixed order).
  const campaignId = !opts.finding && announcesOffer(title, software) ? (offerForIdea(title, offers, software)?.campaignId ?? null) : null;
  const [post] = await createIdeas(h, [{ title, at, productId: null, format: "carousel", pillar: "Research", ...(campaignId ? { campaignId } : {}) }], ctx.member.id);
  await researchRepo.addPlanItem(h.s, key, post.id);
  await audit(h.s, ctx, "research.planned", `Added “${title}” to the plan`, { type: "post", id: post.id });
  return true;
}

export function toggleFinding(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<boolean> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const f = (await researchRepo.latest(s))?.findings.find((x) => x.id === id && !x.hidden);
    if (!f) throw new HttpError("not_found", "That finding no longer exists.");
    return togglePlan(h, ctx, id, f.title, { finding: true });
  });
}

export function toggleIdea(deps: ServiceDeps, ctx: WorkspaceCtx, idea: string): Promise<boolean> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const top = (await researchRepo.latest(s))?.top as ResearchReport["top"] | undefined;
    if (!top?.ideas.includes(idea)) throw new HttpError("not_found", "That idea is no longer in this week's research.");
    return togglePlan(h, ctx, `idea:${idea}`, idea);
  });
}

/** "Add the posts to the plan": every idea of the top opportunity not in the plan yet. Answers how many were added. */
export function addTopIdeas(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<number> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const top = (await researchRepo.latest(s))?.top as ResearchReport["top"] | undefined;
    const plan = await researchRepo.planItems(s);
    const software = await softwareIn(h);
    const offers = (await setOffers(h, software)).map((o) => o.text);
    const todo = (top?.ideas ?? []).filter((i) => !plan[`idea:${i}`] && plannable(i, { offers: offers.join(" · "), software }) && offerIdeaFitsAny(i, offers, software));
    for (const i of todo) await togglePlan(h, ctx, `idea:${i}`, i);
    return todo.length;
  });
}


