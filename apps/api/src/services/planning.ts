/* Planning (api.md §2.4): campaigns with the rule-based planner, "generate next week", and research with its plan items.
   The planner is the shared stand-in (shared/rules/campaign-plan.ts, posts.ts) until its Phase 4 agent; research runs
   the A4 research agent as a job (packages/ai research-run.ts), with the code-made simple version when the AI can't. */
import { campaignsRepo, postsRepo, productsRepo, researchRepo, withWorkspace } from "@contentbee/db";
import { proposeSequence, type ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import { ideaOfferProblem, isOfferText, plannable } from "@contentbee/shared/rules/facts";
import { CAMPAIGN_LOOKAHEAD_DAYS, campaignOffer, campaignStatusOn, findingOfferProblem, liveCampaigns, offerIdeaFits } from "@contentbee/shared/rules/research";
import { campaignIdeas, campaignProblem, duplicateDates, fillSlotIdeas, inStock, planWeek, researchSlot, withEvents, type CampaignInput } from "@contentbee/shared/rules/posts";
import { addDays, weekDates } from "@contentbee/shared/rules/region";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import type { Campaign, ContentItem, Giveaway, ResearchFallback, ResearchFinding, ResearchLabel, ResearchReport, ResearchSource, SequenceStep } from "@contentbee/shared/types";
import { finishedJob, researchSimple, startJob } from "@contentbee/ai";
import { aiOn } from "./ai";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";
import { regionFmt } from "@contentbee/shared/rules/region";
import { tell } from "./telegram";
import { createIdeas, enabledIds, here, one, planningGrid, slots, toWall, type Here } from "./posts";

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

async function checkCampaign(h: Here, input: CampaignInput) {
  const problem = campaignProblem(input, h.nowWall.slice(0, 10), enabledIds());
  if (problem) throw new HttpError("invalid", problem);
  const products = await productsRepo.list(h.s);
  if (input.productIds.some((id) => !products.some((p) => p.id === id))) throw new HttpError("invalid", "One of these products no longer exists.", { productIds: "unknown" });
  return products;
}

/** The planner's proposal for a new campaign (nothing saved). */
export function propose(deps: ServiceDeps, ctx: WorkspaceCtx, input: CampaignInput): Promise<ProposedPost[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const products = await checkCampaign(h, input);
    return proposeSequence({ ...input, products: inStock(input.productIds, products) }, await planningGrid(s));
  });
}

/** The campaign as a draft with one idea post per slot, in one transaction. */
export async function createCampaign(deps: ServiceDeps, ctx: WorkspaceCtx, input: CampaignInput & { proposals?: ProposedPost[] }): Promise<Campaign> {
  let made = 0;
  const camp = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const products = await checkCampaign(h, input);
    const plan = input.proposals?.length ? input.proposals : proposeSequence({ ...input, products: inStock(input.productIds, products) }, await planningGrid(s));
    if (plan.some((p) => p.productId && !products.some((x) => x.id === p.productId))) throw new HttpError("invalid", "One of these products no longer exists.", { proposals: "unknown" });
    if (plan.some((p) => p.date < h.nowWall.slice(0, 10))) throw new HttpError("invalid", "The campaign can't start in the past.", { proposals: "past" });
    const c = await campaignsRepo.create(
      s,
      { name: input.name.trim(), status: "draft", startDate: input.start, endDate: input.end, goal: input.goal, platforms: input.platforms, sequence: plan.map((p) => p.step), coverProductId: input.productIds[0] },
      input.productIds,
    );
    made = (await createIdeas(h, campaignIdeas(input, c.id, plan), ctx.member.id)).length;
    await audit(s, ctx, "campaign.created", `Created campaign “${c.name}” with ${plan.length} posts`, { type: "campaign", id: c.id });
    return campaignView(h, c.id);
  });
  tell(deps, ctx.workspaceId, { kind: "posts_planned", count: made, what: `for the campaign “${camp.name}”`, by: ctx.member.label, link: `/app/campaigns/${camp.id}`, exceptMemberId: ctx.member.id });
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

/** "Fill empty slots with AI": an idea post for every slot without one. Answers how many were added. */
export async function fillSlots(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<number> {
  let name = "";
  const n = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const c = await campaignsRepo.get(s, id);
    if (!c) throw new HttpError("not_found", CAMPAIGN_GONE);
    const posts = await postsRepo.list(s, { campaignId: id });
    const products = (await productsRepo.list(s)).map((p) => ({ id: p.id, name: p.name, stock: p.stock }));
    const ideas = fillSlotIdeas(
      { id, name: c.name, start: c.startDate, end: c.endDate, sequence: c.sequence as SequenceStep[], platforms: c.platforms as PlatformId[], productIds: c.productIds },
      posts.map((p) => ({ step: p.step as SequenceStep | null })),
      products,
      h.nowWall.slice(0, 10),
      await planningGrid(s),
      // A3 fix: new slots carry the giveaway the campaign's other posts have (a giveaway slot without one stays empty).
      (posts.find((p) => p.giveaway)?.giveaway as Giveaway | null | undefined) ?? null,
    );
    await createIdeas(h, ideas, ctx.member.id);
    await audit(s, {}, "campaign.filled", `Drafted ${ideas.length} posts for “${c.name}”`, { type: "campaign", id }, "ai");
    name = c.name;
    return ideas.length;
  });
  tell(deps, ctx.workspaceId, { kind: "posts_planned", count: n, what: `for the campaign “${name}”`, by: "ContentBee", link: `/app/campaigns/${id}`, exceptMemberId: ctx.member.id });
  return n;
}

/* ---------- the week planner ---------- */

/** "Generate next week": idea posts at the best free hours of the week holding `date`. */
export async function generateWeek(deps: ServiceDeps, ctx: WorkspaceCtx, date: string): Promise<ContentItem[]> {
  let week = "";
  const out = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const h = await here(s, deps);
    const products = (await productsRepo.list(s)).map((p) => ({ id: p.id, name: p.name, stock: p.stock, promote: p.promote }));
    const specs = planWeek({ date, weekStart: h.ws.region.weekStart, now: h.nowWall, posts: await slots(h), products, grid: await planningGrid(s) });
    const made = await createIdeas(h, specs, ctx.member.id);
    const first = weekDates(date, h.ws.region.weekStart)[0];
    await audit(s, {}, "posts.planned", `Planned ${made.length} posts for the week of ${first}`, undefined, "ai");
    week = regionFmt(h.ws.region, h.nowWall).date(`${first}T12:00`, { day: "numeric", month: "long" });
    return Promise.all(made.map((r) => one(h, r)));
  });
  tell(deps, ctx.workspaceId, { kind: "posts_planned", count: out.length, what: `for the week of ${week}`, by: "ContentBee", link: "/app/calendar", exceptMemberId: ctx.member.id });
  return out;
}

/* ---------- research ---------- */

/** Seasonal events link to a campaign whose name holds the event's name (e.g. Mother's Day → "Mother's Day Gift Edit"). */
const norm = (t: string) => t.toLowerCase().replace(/[’']/g, "'");

async function report(h: Here): Promise<ResearchReport> {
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
  const withLinks = withEvents(base, h.ws.region, today);
  const events = withLinks.events.map((e) => {
    const c = campaigns.find((x) => norm(x.name).includes(norm(e.name)) && x.endDate >= today && x.startDate <= addDays(e.date, 1));
    return c ? { ...e, campaignId: c.id } : e;
  });
  return { ...withLinks, events, inPlan };
}

export function research(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<ResearchReport> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => report(await here(s, deps)));
}

/** (A4) Runs this week's research again as a job (202 + its id; the page follows it and then reads the report).
 *  AI off: the simple version is made right away and the job is already finished. A repeat while one runs returns it. */
export async function runResearch(deps: ServiceDeps, ctx: WorkspaceCtx) {
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  if (!aiOn(deps)) {
    const out = await researchSimple(deps.db, deps.clock.now(), ctx.workspaceId);
    return finishedJob({ db: deps.db, clock: deps.clock }, ref, "research.run", { via: "manual" }, out);
  }
  return startJob(deps.ai, ref, "research.run", { via: "manual" }, "run");
}

const OTHER_OFFER = "This idea is a different offer from the one you set. Set that offer in a campaign first.";

/** (A4 fix) The offer the owner set through a campaign running now or starting soon (not paused), or null. */
async function setOffer(h: Here): Promise<{ text: string; campaignId: string } | null> {
  const today = h.nowWall.slice(0, 10);
  const live = liveCampaigns(
    (await campaignsRepo.list(h.s)).map((c) => ({ id: c.id, name: c.name, goal: c.goal, status: c.status, start: c.startDate, end: c.endDate, paused: c.paused })),
    today,
    addDays(today, CAMPAIGN_LOOKAHEAD_DAYS),
  );
  return campaignOffer(live);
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
  const offer = await setOffer(h);
  const problem = opts.finding ? findingOfferProblem(title, offer?.text ?? "") : (ideaOfferProblem(title, { offers: offer?.text ?? "" }) ?? (offerIdeaFits(title, offer?.text) ? null : OTHER_OFFER));
  if (problem) throw new HttpError("invalid", problem, { idea: "offer" });
  const at = researchSlot(h.nowWall, Object.keys(plan).length % 6, await planningGrid(h.s));
  const campaignId = offer && !opts.finding && isOfferText(title) ? offer.campaignId : null;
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
    const offer = (await setOffer(h))?.text ?? "";
    const todo = (top?.ideas ?? []).filter((i) => !plan[`idea:${i}`] && plannable(i, { offers: offer }) && offerIdeaFits(i, offer));
    for (const i of todo) await togglePlan(h, ctx, `idea:${i}`, i);
    return todo.length;
  });
}


