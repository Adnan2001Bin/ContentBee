/* Mock planning API (F7): research actions, rescheduling, "generate next week" and campaign creation.
   Campaign posts come from lib/campaign-plan, so the drawer's proposal and the saved slots always agree. */
import { BRAND } from "@contentbee/shared/brand";
import { avoidHours, pickExperiment, weekNumber } from "@contentbee/shared/rules/learning";
import { applyPlaybook } from "@contentbee/shared/rules/playbook";
import { mondayIndex } from "@contentbee/shared/rules/campaign-plan";
import { regionFmt } from "@contentbee/shared/rules/region";
import { hourText } from "./analytics";
import { countText, type PlanBy, type PlanFallback } from "@contentbee/shared/rules/strategy";
import { announcesOffer, businessWords, ideaOfferProblem, plannable, softwareFacts, type SoftwareFacts } from "@contentbee/shared/rules/facts";
import { isSoftware } from "@contentbee/shared/rules/business-kind";
import { formatMoney } from "@contentbee/shared/rules/format";
import type { StandInPost } from "@contentbee/shared/rules/captions";
import { addDays } from "@contentbee/shared/rules/region";
import { CAMPAIGN_LOOKAHEAD_DAYS, campaignOffers, campaignStatusOn, findingOfferProblem, liveCampaigns, offerForIdea, offerIdeaFitsAny } from "@contentbee/shared/rules/research";
import { proposeSequence, type BusySlot, type ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import {
  bestFreeHour, campaignIdeas, campaignProblem, duplicateDates, fillSlotIdeas, ideaFields, inStock as sharedInStock, planWeek, researchSlot, softwareStandIn,
  withEvents as sharedWithEvents, type CampaignInput, type IdeaSpec,
} from "@contentbee/shared/rules/posts";
import { weekDates } from "@contentbee/shared/rules/region";
import { planFormats } from "@contentbee/shared/platforms/formats";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import { workspacePlatforms } from "@contentbee/shared/rules/workspace-platforms";
import { addAudit, getDb, nextId, nowWall, me } from "../state";
import type { Campaign, ContentItem, Product, ResearchReport, WallTime } from "@contentbee/shared/types";
import { ApiError, authWrite, read, write } from "./core";
import { mockCheckView } from "./trends";

export const bestGrid = () => {
  const bt = getDb().analytics.bestTime;
  return bt.instagram ?? Object.values(bt)[0];
};
const findPost = (id: string): ContentItem => {
  const p = getDb().posts.find((x) => x.id === id);
  if (!p) throw new ApiError("That post no longer exists.", "not_found");
  return p;
};
const findCampaign = (id: string): Campaign => {
  const c = getDb().campaigns.find((x) => x.id === id);
  if (!c) throw new ApiError("That campaign no longer exists.", "not_found");
  return c;
};
/** Every platform a campaign may name; a new post or a plan starts with the workspace's own (`workIds`). */
const enabledIds = () => registry.enabled().map((m) => m.id);
export const workIds = () => workspacePlatforms(getDb().accounts.map((a) => a.platform));
const planTakes = (platforms: readonly PlatformId[] | undefined, f: Format) => planFormats((platforms?.length ? platforms : workIds()).map((id) => registry.manifest(id))).includes(f);

/** An AI idea post: the caption is written later (2 days before), so every caption language starts empty. */
export function ideaPost(p: IdeaSpec): ContentItem {
  const post: ContentItem = { id: nextId("c"), ...ideaFields(p, getDb().workspace.languages.captions, workIds()) };
  // (BT1) a Reel or video post about a plan or feature gets its own short video, when no other post uses it yet
  if (p.productId && (post.format === "reel" || post.format === "video")) {
    const used = new Set(getDb().posts.flatMap((x) => (x.media ?? []).map((m) => m.id)));
    const clip = (getDb().products.find((x) => x.id === p.productId)?.images ?? []).find((x) => x.kind === "video" && !used.has(x.id));
    if (clip) post.media = [clip];
    return post;
  }
  // (I1) the planner attaches the product's own photos (the best fit first), like the server; ContentBee never makes one
  const photos = p.productId ? (getDb().products.find((x) => x.id === p.productId)?.images ?? []).filter((x) => x.kind !== "video") : [];
  const facts = photos.filter((x) => x.width && x.height).map((x) => ({ id: x.id, width: x.width!, height: x.height!, bytes: x.bytes ?? 0, mime: x.mime ?? "image/jpeg" }));
  const picked = pickPhotos(facts, post.format, post.platforms.map((id) => registry.manifest(id)));
  if (picked.length) post.media = photos.filter((x) => picked.some((y) => y.id === x.id));
  return post;
}

export { bestFreeHour };
import { pickPhotos } from "@contentbee/shared/rules/own-photo";

/** The next free best-time slot from tomorrow, so research ideas land in the coming days. */
const nextSlot = (offset: number): WallTime => researchSlot(nowWall(), offset, bestGrid());

/** Seasonal events come from the region's holiday calendar; research links them to campaigns by name. */
const withEvents = (r: ResearchReport): ResearchReport => sharedWithEvents(r, getDb().workspace.region, nowWall().slice(0, 10), getDb().workspace.category);

/** (BT1) What a software business's own words back in its plan (null: it sells goods). */
const softwareIn = (): SoftwareFacts | null => softwareFacts(businessWords(getDb().workspace), getDb().products);

/** What the simple version writes about a post (the demo never calls a model). (BT1) A software business's has the
 *  plan's link, its billing period and its own call to action. */
export function simpleFacts(title: string, product: Product | undefined): StandInPost {
  const ws = getDb().workspace;
  if (isSoftware(ws.category)) return softwareStandIn(businessWords(ws), title, product ?? null, ws.region);
  const money = product && product.priceKnown !== false ? formatMoney(product.price, ws.region) : null;
  return { title, product: product ? { name: product.name, sizes: product.sizes, names: product.names, tags: product.tags, category: product.category } : null, money, cta: ws.brand.ctas[0] ?? "", ctas: ws.brand.ctas };
}

/** (A4 fix) A campaign's status follows its dates, like the real API (`campaignStatusOn`). */
export const withStatus = (c: Campaign): Campaign => ({ ...c, status: campaignStatusOn(c, nowWall().slice(0, 10)) });

/** The offers campaigns running now or starting soon (not paused) set: (A5 fix) explicit ones only, in a fixed order.
 *  (BT1) A software business's own free trial isn't one. */
const setOffers = (software: SoftwareFacts | null) => {
  const today = nowWall().slice(0, 10);
  return campaignOffers(liveCampaigns(getDb().campaigns, today, addDays(today, CAMPAIGN_LOOKAHEAD_DAYS))).filter((o) => !software || announcesOffer(o.text, software));
};

function togglePlan(key: string, title: string, productId: string | null = null, format: Format = "carousel", finding = false): boolean {
  const db = getDb();
  const plan = (db.research.inPlan ??= {});
  const existing = plan[key];
  if (existing) {
    const i = db.posts.findIndex((p) => p.id === existing && p.status === "idea");
    if (i >= 0) db.posts.splice(i, 1);
    delete plan[key];
    addAudit(me().name, "web", `Removed “${title}” from the plan`);
    return false;
  }
  // A3 fix: research never plans an offer or a giveaway nobody set.
  // (A4) A finding's figure ("searches rose 40%") is a statistic, not an offer.
  // (A4 fix) The offer a live campaign sets backs ideas that use it (only it); the idea joins that campaign.
  const software = softwareIn();
  const offers = setOffers(software);
  const all = offers.map((o) => o.text).join(" · ");
  const problem = finding ? findingOfferProblem(title, all, software) : (ideaOfferProblem(title, { offers: all, software }) ?? (offerIdeaFitsAny(title, offers.map((o) => o.text), software) ? null : "This idea is a different offer from the one you set. Set that offer in a campaign first."));
  if (problem) throw new ApiError(problem, "invalid");
  const campaignId = !finding && announcesOffer(title, software) ? (offerForIdea(title, offers, software)?.campaignId ?? null) : null;
  const post = ideaPost({ title, at: nextSlot(Object.keys(plan).length % 6), productId, format, pillar: "Research", ...(campaignId ? { campaignId } : {}) });
  db.posts.push(post);
  plan[key] = post.id;
  addAudit(me().name, "web", `Added “${title}” to the plan`);
  return true;
}

export const researchApi = {
  get: () =>
    read("page", (): ResearchReport => ({ ...withEvents(getDb().research), trendCheck: mockCheckView() }), (): ResearchReport => ({ ...getDb().research, week: 0, findings: [], competitors: [], events: [], inPlan: {} })),
  /** Run the weekly research again (the AI). A forced error leaves last week's results. */
  run: (opts?: { onProgress?: (pct: number) => void }) =>
    authWrite(() => {
      opts?.onProgress?.(100);
      const db = getDb();
      db.research.updatedAt = nowWall();
      addAudit(BRAND.name, "web", "Ran this week's research again");
      return { ...withEvents(db.research), trendCheck: mockCheckView() } as ResearchReport;
    }, "This week's research couldn't finish. Your plan still uses last week's research."),
  /** "Use in plan" on a finding: adds (or removes) an idea post for next week. Returns whether it is now in the plan. */
  toggleFinding: (id: string) =>
    write(() => {
      const f = getDb().research.findings.find((x) => x.id === id);
      if (!f) throw new ApiError("That finding no longer exists.", "not_found");
      return togglePlan(id, f.title, null, "carousel", true);
    }),
  /** An idea chip of the top opportunity. */
  toggleIdea: (idea: string) => write(() => togglePlan(`idea:${idea}`, idea)),
  /** "Add 3 posts to the plan": every idea of the top opportunity. Returns how many were added. */
  addTopIdeas: () =>
    write(() => {
      const plan = (getDb().research.inPlan ??= {});
      const software = softwareIn();
      const offers = setOffers(software).map((o) => o.text);
      const todo = getDb().research.top.ideas.filter((i) => !plan[`idea:${i}`] && plannable(i, { offers: offers.join(" · "), software }) && offerIdeaFitsAny(i, offers, software));
      todo.forEach((i) => togglePlan(`idea:${i}`, i));
      return todo.length;
    }),
};

export const postPlanApi = {
  /** Move a post to a new wall time (drag on the calendar). Posts that went out can't move; the time must be in the future. */
  reschedule: (id: string, at: WallTime) =>
    write(() => {
      const p = findPost(id);
      if (p.status === "published" || p.status === "publishing") throw new ApiError("This post has already gone out, so it can't move.", "conflict");
      if (at < nowWall()) throw new ApiError("Pick a time in the future.", "invalid");
      p.scheduledAt = at;
      addAudit(me().name, "web", `Moved “${p.title}” to ${at.replace("T", " ")}`);
      return p;
    }),
  remove: (id: string) =>
    write(() => {
      const db = getDb();
      const index = db.posts.findIndex((p) => p.id === id);
      if (index < 0) throw new ApiError("That post no longer exists.", "not_found");
      const [post] = db.posts.splice(index, 1);
      addAudit(me().name, "web", `Deleted “${post.title}”`);
      return { post, index };
    }),
  restore: (post: ContentItem, index: number) =>
    write(() => {
      const db = getDb();
      if (!db.posts.some((p) => p.id === post.id)) db.posts.splice(Math.min(index, db.posts.length), 0, structuredClone(post));
      addAudit(me().name, "web", `Restored “${post.title}”`);
      return post;
    }),
  /** "Generate next week": idea posts for the week holding `date` at the best times. The mock plans with the rule
   *  planner (the real API runs the strategy agent, A5), and says who planned them. */
  generateWeek: (date: string) =>
    authWrite((): { posts: ContentItem[]; by: PlanBy; fallback: PlanFallback | null; paused: boolean } => {
      const db = getDb();
      // (A9) active lessons and insights keep the planner off the hours they say to avoid (an undone one changes nothing)
      const avoid = avoidHours(db.analytics.lessons ?? [], db.analytics.insights);
      const first = weekDates(date, db.workspace.region.weekStart)[0];
      const specs = planWeek({ date, weekStart: db.workspace.region.weekStart, now: nowWall(), posts: db.posts, products: db.products, grid: bestGrid(), avoid, business: businessWords(db.workspace) });
      // (A9) one post of the week is a small experiment, labelled as one
      const exp = pickExperiment(specs, { week: weekNumber(first), grid: bestGrid(), avoid, fmt: { hour: hourText }, dow: mondayIndex, accepts: (p, f) => planTakes(p.platforms, f) });
      if (exp && exp.post.at > nowWall()) specs[exp.index] = exp.post;
      // (R4) the reach playbook: formats by evidence (the demo's insights and platform signals), a carousel for saves
      // where a product has 3+ photos, and every post's choices with their reasons and labels
      const insights = db.analytics.insights.filter((i) => !i.undone && i.key).map((i) => ({ key: i.key!, label: i.label, title: i.title, evidence: i.evidence }));
      const audienceHours = Object.fromEntries(insights.filter((i) => i.key.startsWith("audience:hours:")).map((i) => [i.key.split(":")[2], { title: i.title, evidence: i.evidence }]));
      const played = applyPlaybook(specs, {
        insights,
        signals: (db.research.signals ?? []).map((g) => ({ platform: g.platform, title: g.title, posts: g.posts, formats: g.formats, readAt: g.readAt })),
        ownVideos: 0,
        platforms: workIds(),
        accepts: planTakes,
        photos: Object.fromEntries(db.products.map((p) => [p.id, (p.images ?? []).filter((x) => x.kind !== "video").length])),
        audienceHours,
        timeNote: null,
        fmt: { hour: hourText },
        lang: db.workspace.languages.default,
      });
      const made = played.posts.map(ideaPost);
      db.posts.push(...made);
      // (A9 follow-up) the week's date as the workspace writes dates, never ISO
      const week = regionFmt(db.workspace.region, nowWall()).date(first, { day: "numeric", month: "long" });
      addAudit(BRAND.name, "web", `Planned ${countText(made.length, { one: "post", other: "posts" })} for the week of ${week}`);
      return { posts: made, by: "rules", fallback: null, paused: false };
    }, "The AI couldn't plan the week right now. Nothing was changed."),
};

export type { CampaignInput };

function checkInput(input: CampaignInput) {
  const problem = campaignProblem(input, nowWall().slice(0, 10), enabledIds(), { ...businessWords(getDb().workspace), products: getDb().products });
  if (problem) throw new ApiError(problem, "invalid");
}

const inStock = (ids: string[]) => sharedInStock(ids, getDb().products);
/** (A5 re-test) Every post on the calendar as the limits count it (day, hour, platforms). */
const busySlots = (): BusySlot[] => getDb().posts.filter((p) => p.scheduledAt).map((p) => ({ date: p.scheduledAt.slice(0, 10), hour: Number(p.scheduledAt.slice(11, 13)), platforms: p.platforms }));

export const campaignPlanApi = {
  /** The AI's proposed sequence for a new campaign (step 3 of the drawer). */
  propose: (input: CampaignInput) =>
    authWrite(() => {
      checkInput(input);
      return proposeSequence({ ...input, businessType: getDb().workspace.category, products: inStock(input.productIds), today: nowWall().slice(0, 10), nowWall: nowWall(), busy: busySlots(), platforms: input.platforms }, bestGrid());
    }, "The AI couldn't plan this campaign right now. Try again."),
  /** Saves the campaign as a draft with one idea post per slot (the owner may have removed or reordered proposals). */
  create: (input: CampaignInput, proposals?: ProposedPost[]) =>
    write(() => {
      checkInput(input);
      const db = getDb();
      const plan = proposals?.length ? proposals : proposeSequence({ ...input, businessType: db.workspace.category, products: inStock(input.productIds), today: nowWall().slice(0, 10), nowWall: nowWall(), busy: busySlots(), platforms: input.platforms }, bestGrid());
      const id = nextId("camp");
      const campaign: Campaign = {
        id,
        name: input.name.trim(),
        status: "draft",
        start: input.start,
        end: input.end,
        goal: input.goal,
        platforms: input.platforms,
        productIds: input.productIds,
        slots: plan.length,
        published: 0,
        reach: 0,
        clicks: 0,
        coverProductId: input.productIds[0],
        sequence: plan.map((p) => p.step),
      };
      db.campaigns.unshift(campaign);
      db.posts.push(...campaignIdeas(input, id, plan).map(ideaPost));
      addAudit(me().name, "web", `Created campaign “${campaign.name}” with ${countText(plan.length, { one: "post", other: "posts" })}`);
      return withStatus(campaign);
    }),
  update: (id: string, patch: Partial<Pick<Campaign, "name" | "goal" | "start" | "end" | "paused">>) =>
    write(() => {
      const c = findCampaign(id);
      if (patch.name != null && !patch.name.trim()) throw new ApiError("Give the campaign a name.", "invalid");
      const start = patch.start ?? c.start;
      const end = patch.end ?? c.end;
      if (end < start) throw new ApiError("The end date must be on or after the start date.", "invalid");
      Object.assign(c, patch);
      addAudit(me().name, "web", patch.paused != null ? `${patch.paused ? "Paused" : "Resumed"} campaign “${c.name}”` : `Edited campaign “${c.name}”`);
      return withStatus(c);
    }),
  duplicate: (id: string) =>
    write(() => {
      const c = findCampaign(id);
      const copy: Campaign = { ...structuredClone(c), id: nextId("camp"), name: `${c.name} (copy)`, status: "draft", ...duplicateDates(c, nowWall().slice(0, 10)), published: 0, reach: 0, clicks: 0, paused: false };
      getDb().campaigns.unshift(copy);
      addAudit(me().name, "web", `Duplicated campaign “${c.name}”`);
      return withStatus(copy);
    }),
  /** "Fill empty slots with AI": writes an idea post for every slot that has none. Returns how many were added. */
  fillSlots: (id: string) =>
    authWrite(() => {
      const db = getDb();
      const c = findCampaign(id);
      const made = fillSlotIdeas(c, db.posts.filter((p) => p.campaignId === id), db.products, nowWall().slice(0, 10), bestGrid(), db.posts.find((p) => p.campaignId === id && p.giveaway)?.giveaway ?? null, { busy: busySlots(), business: businessWords(db.workspace) }).map(ideaPost);
      db.posts.push(...made);
      addAudit(BRAND.name, "web", `Drafted ${countText(made.length, { one: "post", other: "posts" })} for “${c.name}”`);
      return made.length;
    }, "The AI couldn't write the posts right now. Try again."),
};
