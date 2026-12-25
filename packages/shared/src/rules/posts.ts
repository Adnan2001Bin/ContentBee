/* The post lifecycle as one state machine (roadmap B6), and the pure planning helpers the mock API and the real API
   share: idea posts, the best free hour, "generate next week", campaign slot filling, studio starts and the quality
   gate for every platform of a post. No I/O and no fixtures: callers pass the workspace, products and posts. */
import { ownVideoOf } from "./own-video";
import { ownPhotosOf } from "./own-photo";
import type { PostContent } from "./automation";
import { fitPlatforms } from "../platforms/formats";
import { registry } from "../platforms/registry";
import type { Format, PlatformId, PlatformManifest } from "../platforms/types";
import type { Campaign, Captions, ContentItem, Giveaway, PostStatus, Product, ResearchReport, SequenceStep, WallTime, Workspace } from "../types";
import type { WorkspaceRegion } from "../markets/types";
import { holidaysBetween } from "../markets/holidays";
import { gridsWithStart } from "../markets/best-times";
import { businessKind, campaignTypeProblem, isSoftware, pillarTitle, planMoney, productKindOf, withProduct } from "./business-kind";
import { bestHour, daysBetween, mondayIndex, placeNote, placeStep, productsForSteps, type BusySlot, type CampaignType, type ProposedPost } from "./campaign-plan";
import { postLink, simpleCaption, type StandInPost } from "./captions";
import { alignCampaignDates, stepWhy, weekWhy, PLAN_MAX_PER_DAY, type PostPlan } from "./strategy";
import { formatMoney } from "./format";
import { qualityChecks, qualityScore, type GateCheck } from "./quality";
import { factContext, fitTitleToFormat, giveawayProblem, plannable, softwareFacts, type BusinessWords } from "./facts";
import { aiToneFor } from "./review";
import { addDays, weekDates } from "./region";
import { versionFor } from "./studio";
import { isOutOfStock, promotable } from "./brand-kit";

const pad = (n: number) => String(n).padStart(2, "0");

/* =====================================================================================
   The state machine
   ===================================================================================== */

/** Something that happens to a post. Publishing events belong to the engine (B7); they are here so the whole
 *  lifecycle lives in one table. */
export type PostEvent =
  | "save" // the studio saves (an idea becomes a draft)
  | "submit" // sent for approval (passed the quality gate)
  | "autoApprove" // Autopilot passed it on submit
  | "approve"
  | "reject" // sent back with a reason
  | "unapprove" // Undo of an approval, before publishing starts
  | "reschedule"
  | "remove"
  | "publishStart"
  | "publishOk"
  | "publishFail"
  | "hold" // the login ended (on hold until reconnect)
  | "release" // reconnected or retried: back on the schedule
  | "offSchedule" // (V1 fix round 1) a saved change to an approved or scheduled post that the rules send to a person
  | "skip"; // (R0) a browser post that missed its time is skipped: off the schedule, kept as a draft

/** Posts that went out (or are going out) can't change. */
export const LOCKED_STATUSES: readonly PostStatus[] = ["publishing", "published"];

const EDITABLE: PostStatus[] = ["idea", "draft", "review", "approved", "scheduled", "failed", "reconnect"];

/** from → event → to. `same` keeps the status. Anything not listed is refused. */
const TABLE: Record<PostEvent, Partial<Record<PostStatus, PostStatus | "same">>> = {
  save: { idea: "draft", draft: "same", review: "same", approved: "same", scheduled: "same", failed: "same", reconnect: "same" },
  submit: Object.fromEntries(EDITABLE.map((s) => [s, "review"])),
  autoApprove: Object.fromEntries(EDITABLE.map((s) => [s, "scheduled"])),
  approve: { review: "scheduled" },
  reject: { review: "draft" },
  unapprove: { approved: "review", scheduled: "review" },
  reschedule: Object.fromEntries(EDITABLE.map((s) => [s, "same"])),
  remove: Object.fromEntries(EDITABLE.map((s) => [s, "same"])),
  publishStart: { approved: "publishing", scheduled: "publishing", failed: "publishing", reconnect: "publishing" },
  publishOk: { publishing: "published" },
  publishFail: { publishing: "failed" },
  hold: { approved: "reconnect", scheduled: "reconnect", publishing: "reconnect", failed: "reconnect" },
  release: { reconnect: "scheduled", failed: "scheduled" },
  offSchedule: { approved: "draft", scheduled: "draft" },
  skip: { failed: "draft" },
};

/** The status after an event, or null when the post can't take it from where it is. */
export function nextStatus(from: PostStatus, event: PostEvent): PostStatus | null {
  const to = TABLE[event][from];
  if (!to) return null;
  return to === "same" ? from : to;
}

export const canTake = (from: PostStatus, event: PostEvent) => nextStatus(from, event) !== null;

/** Every allowed (from, event, to), for tests and docs. */
export function transitions(): { from: PostStatus; event: PostEvent; to: PostStatus }[] {
  const out: { from: PostStatus; event: PostEvent; to: PostStatus }[] = [];
  for (const [event, row] of Object.entries(TABLE) as [PostEvent, Partial<Record<PostStatus, PostStatus | "same">>][]) {
    for (const [from, to] of Object.entries(row) as [PostStatus, PostStatus | "same"][]) out.push({ from, event, to: to === "same" ? from : to });
  }
  return out;
}

/** The sentence a refused event shows (the same words as the mock). */
export function refusal(from: PostStatus, event: PostEvent): string {
  if (event === "approve" || event === "reject") return "This post isn't waiting for approval any more.";
  if (event === "unapprove") return "It's already publishing, so it can't go back.";
  if (event === "reschedule") return "This post has already gone out, so it can't move.";
  if (event === "remove") return "This post has already gone out, so it can't be deleted.";
  if (LOCKED_STATUSES.includes(from)) return "This post is already out, so it can't be changed.";
  return "This post can't do that right now.";
}

/* =====================================================================================
   Planning helpers
   ===================================================================================== */

/** The best hour of a day (08–22) that has no post yet. */
export function bestFreeHour(grid: number[][] | undefined, date: string, taken: number[], avoid: readonly number[] = []): number {
  const row = grid?.[mondayIndex(date)] ?? [];
  const free = Array.from({ length: 15 }, (_, i) => i + 8).filter((h) => !taken.includes(h));
  // (A9) hours an active lesson or insight says to avoid are used only when no other hour is free
  const hours = free.filter((h) => !avoid.includes(h));
  return (hours.length ? hours : free).sort((a, b) => (row[b] ?? 0) - (row[a] ?? 0))[0] ?? 20;
}

/** (R0) "Move to the next good time" for a post that missed its time: the best free hour (08–22, by the planning grid)
 *  of the first day that has one, at least `leadMinutes` after now, never in an hour to avoid (A9) and never an hour
 *  that already has a post. Looks up to 8 days ahead; null when nothing fits (the person picks a time). */
export function nextGoodTime(grid: number[][] | undefined, nowWall: WallTime, taken: readonly WallTime[], avoid: readonly number[] = [], leadMinutes = 60): WallTime | null {
  const [d0, t0] = nowWall.split("T");
  const [hh, mm] = (t0 ?? "00:00").split(":").map(Number);
  const earliest = hh * 60 + mm + leadMinutes;
  for (let i = 0; i < 8; i++) {
    const date = addDays(d0, i);
    const minHour = i === 0 ? Math.ceil(earliest / 60) : Math.ceil(Math.max(0, earliest - 1440 * i) / 60);
    const busy = taken.filter((t) => t.slice(0, 10) === date).map((t) => Number(t.slice(11, 13)));
    const row = grid?.[mondayIndex(date)] ?? [];
    const hours = Array.from({ length: 15 }, (_, k) => k + 8).filter((h) => h >= minHour && !busy.includes(h) && !avoid.includes(h));
    if (!hours.length) continue;
    const best = hours.sort((a, b) => (row[b] ?? 0) - (row[a] ?? 0) || a - b)[0];
    return `${date}T${pad(best)}:00`;
  }
  return null;
}

/** One best-time grid for planning from the per-platform grids: the mean of every platform's grid ([Mon..Sun][0..23]). */
export function combinedGrid(grids: Partial<Record<PlatformId, number[][]>>): number[][] | undefined {
  const all = Object.values(grids).filter((g): g is number[][] => !!g?.length);
  if (!all.length) return undefined;
  if (all.length === 1) return all[0];
  return Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => all.reduce((s, g) => s + (g[d]?.[h] ?? 0), 0) / all.length));
}

/** (A6 fix) The one planning grid, used by the planner, the campaign planner and the calendar's "best" hour alike:
 *  the mean of the platforms' grids, each its own data or else the starting guess for the business's category and
 *  country. So the drawer's best hour and a planned post's reason can't disagree. */
export function planGrid(own: Partial<Record<string, number[][]>>, platforms: readonly PlatformId[], category: string, country: string): number[][] | undefined {
  return combinedGrid(gridsWithStart(own, platforms, category, country).grids);
}

export type IdeaSpec = { title: string; at: WallTime; productId: string | null; format: Format; platforms?: PlatformId[]; pillar?: string; campaignId?: string | null; step?: SequenceStep | null; giveaway?: Giveaway | null; plan?: PostPlan | null; /** (A5 re-test) Where code put a campaign slot (for the AI's reason). */ note?: string };

/** An AI idea post: the caption is written later (2 days before), so every caption language starts empty.
 *  `enabledPlatforms`: the ones the workspace works with (rules/workspace-platforms.ts). (LI1) The post goes to the
 *  platforms that take its format; when none does, it becomes the nearest format they take (`fitPlatforms`). */
export function ideaFields(p: IdeaSpec, captionLanguages: string[], enabledPlatforms: PlatformId[]): Omit<ContentItem, "id"> {
  const { format, platforms } = fitPlatforms(p.format, p.platforms?.length ? p.platforms : enabledPlatforms, (id) => registry.manifest(id));
  return {
    // (A9 follow-up) the title names only the format the post has ("… styling reel" on a carousel says carousel)
    title: fitTitleToFormat(p.title, format),
    productId: p.productId,
    platforms,
    format,
    status: "idea",
    scheduledAt: p.at,
    score: null,
    pillar: p.pillar ?? "Product",
    campaignId: p.campaignId ?? null,
    step: p.step ?? null,
    changesRequested: false,
    captions: Object.fromEntries(captionLanguages.map((l) => [l, ""])) as Captions,
    metrics: null,
    ...(p.giveaway ? { giveaway: p.giveaway } : {}),
    ...(p.plan ? { plan: p.plan } : {}),
  };
}

type Slotted = Pick<ContentItem, "scheduledAt">;
const hoursOn = (posts: Slotted[], date: string) => posts.filter((p) => p.scheduledAt.startsWith(date)).map((p) => Number(p.scheduledAt.slice(11, 13)));

/** The rule planner's pillar for each day of the week, Monday first (the research stand-in's content mix counts them):
 *  (BT1) data of what the business sells. */
export const plannerPillars = (businessType?: string): readonly string[] => businessKind(businessType).planner.week;

/** "Generate next week": an idea for every day of the week holding `date` that has fewer than two posts, at the best free
 *  hour. `business` (BT1): the workspace's type and own words (its pillars and titles; missing = goods). */
export function planWeek(i: { date: string; weekStart: WorkspaceRegion["weekStart"]; now: WallTime; posts: Slotted[]; products: (Pick<Product, "id" | "name" | "stock" | "promote"> & Partial<Pick<Product, "category" | "description" | "tags" | "price" | "priceKnown" | "linkKind">>)[]; grid?: number[][]; timeNote?: string; /** (A9) hours active lessons and insights avoid */ avoid?: readonly number[]; business?: BusinessWords }): IdeaSpec[] {
  const days = weekDates(i.date, i.weekStart);
  const stock = i.products.filter(promotable);
  const type = i.business?.category;
  const pillars = plannerPillars(type);
  const formats: Format[] = ["carousel", "reel", "image", "story", "reel", "carousel", "image"];
  const made: IdeaSpec[] = [];
  days.forEach((d, idx) => {
    const taken = i.posts.filter((p) => p.scheduledAt.startsWith(d));
    if (taken.length >= PLAN_MAX_PER_DAY) return;
    const at = `${d}T${pad(bestFreeHour(i.grid, d, hoursOn(taken, d), i.avoid ?? []))}:00`;
    if (at < i.now) return;
    const product = stock.length ? stock[(idx + made.length) % stock.length] : null;
    const pillar = pillars[idx % pillars.length];
    const title = product ? pillarTitle(type, pillar, product.name) : `${pillar} post`;
    // A3 fix: never an offer or a giveaway nobody set (a product's name could read like one).
    if (!plannable(title, { offers: "", software: softwareFacts(i.business, product ? [product] : []) })) return;
    // (A5 re-test) A time from the starting guess (no own data yet) says so.
    made.push({ title, at, productId: product?.id ?? null, format: formats[idx % formats.length], pillar, plan: { why: [weekWhy(pillar, product?.name ?? null, product?.stock), i.timeNote ?? ""].filter(Boolean).join(" "), by: "rules" } });
  });
  return made;
}

/** The next free best-time slot from tomorrow, so research ideas land in the coming days. */
export function researchSlot(now: WallTime, offset: number, grid?: number[][]): WallTime {
  const date = addDays(now, 1 + offset);
  return `${date}T${pad(bestHour(grid, date))}:00`;
}

/** Seasonal events come from the region's holiday calendar; research links them to campaigns by name. `businessType`
 *  (BT1): what it sells decides each holiday's idea. */
export function withEvents(r: ResearchReport, region: Pick<WorkspaceRegion, "market" | "locale">, today: string, businessType?: string): ResearchReport {
  const links = new Map(r.events.map((e) => [e.name, e]));
  const events = holidaysBetween(region, today, addDays(today, 60), productKindOf(businessType)).map((h) => ({
    name: h.name,
    date: h.date,
    tone: h.tone,
    idea: links.get(h.name)?.idea ?? h.idea,
    campaignId: links.get(h.name)?.campaignId,
  }));
  return { ...r, events };
}

/* ---------- campaigns ---------- */
export type CampaignInput = {
  type: CampaignType;
  name: string;
  goal: string;
  start: string;
  end: string;
  productIds: string[];
  platforms: PlatformId[];
  notes?: string;
  /** (A3 fix) A Giveaway campaign: the prize and how people enter (the last day is the campaign's end). */
  giveaway?: { prize: string; howToEnter: string };
};

/** The giveaway a campaign's posts carry: a Giveaway campaign's prize and how to enter, ending on its last day. */
export const campaignGiveaway = (input: Pick<CampaignInput, "type" | "giveaway" | "end">): Giveaway | null =>
  input.type === "Giveaway" && input.giveaway ? { prize: input.giveaway.prize.trim(), howToEnter: input.giveaway.howToEnter.trim(), endsOn: input.end } : null;

/** What's wrong with a new campaign, or null. `business` (BT1): the workspace's type and own words, and its products:
 *  only the campaign types of what it sells can start (campaigns made before stay), and a free-trial campaign needs
 *  something people can try (like a giveaway needs its details). Missing = goods. */
export function campaignProblem(input: CampaignInput, today: string, enabled: PlatformId[], business?: BusinessWords & { products?: readonly Pick<Product, "id" | "name" | "linkKind" | "description">[] }): string | null {
  const type = campaignTypeProblem(input.type, business?.category);
  if (type) return type;
  if (!input.name.trim()) return "Give the campaign a name.";
  if (!input.start || !input.end || input.end < input.start) return "The end date must be on or after the start date.";
  if (input.start < today) return "The campaign can't start in the past.";
  if (!input.productIds.length) return businessKind(business?.category).words.campaign.pick;
  if (!input.platforms.length) return "Pick at least one platform.";
  if (input.platforms.some((p) => !enabled.includes(p))) return "One of these platforms isn't available yet.";
  // A3 fix: a giveaway is an offer the owner sets: the prize and how to enter, before any post is planned.
  if (input.type === "Giveaway") {
    const g = giveawayProblem({ prize: input.giveaway?.prize, howToEnter: input.giveaway?.howToEnter, endsOn: input.end });
    if (g) return `A giveaway needs its details: ${g.charAt(0).toLowerCase()}${g.slice(1)}`;
  }
  if (input.type === "Free trial" && business) {
    const picked = (business.products ?? []).filter((p) => input.productIds.includes(p.id));
    if (!softwareFacts(business, picked)?.trial) return "A free-trial campaign needs a plan people can try. Set what the plan's link opens to “Free trial” first.";
  }
  return null;
}

/** The campaign's products that are not out of stock (unknown stock counts as available), in the owner's order. */
export const inStock = (ids: string[], products: Pick<Product, "id" | "name" | "stock">[]) =>
  ids.map((id) => products.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p && !isOutOfStock(p)).map((p) => ({ id: p.id, name: p.name }));

/** The idea posts of a new campaign (the owner may have removed or reordered proposals). */
export function campaignIdeas(input: CampaignInput, campaignId: string, plan: ProposedPost[]): IdeaSpec[] {
  const giveaway = campaignGiveaway(input);
  return plan.map((p) => ({
    title: p.title,
    at: `${p.date}T${pad(p.hour)}:00`,
    productId: p.productId,
    format: p.format,
    platforms: input.platforms,
    campaignId,
    step: p.step,
    pillar: "Campaign",
    ...(giveaway ? { giveaway } : {}),
    ...(p.why ? { plan: { why: p.why.slice(0, 300), by: p.by ?? "rules", ...(p.fallback ? { fallback: p.fallback } : {}) } } : {}),
  }));
}

/** "Fill empty slots with AI": an idea for every sequence slot that has no post yet. */
export function fillSlotIdeas(
  c: Pick<Campaign, "id" | "name" | "start" | "end" | "sequence" | "platforms" | "productIds">,
  posts: Pick<ContentItem, "step">[],
  products: Pick<Product, "id" | "name" | "stock">[],
  today: string,
  grid?: number[][],
  /** (A3 fix) The giveaway the campaign's other posts carry, if any: new slots get it too. */
  giveaway?: Giveaway | null,
  /** (A5 re-test) The posts already on the calendar (every post: the limits count them), which products are out of
   *  season now, and how a moved post's reason writes a date and an hour. */
  more: { busy?: BusySlot[]; offSeason?: (id: string) => boolean; fmt?: { date: (d: string) => string; time: (h: number) => string }; timeNote?: string | null; /** (BT1) the workspace's type and own words (missing = goods) */ business?: BusinessWords } = {},
): IdeaSpec[] {
  const showcase = businessKind(more.business?.category).campaigns.showcase;
  const stocked = inStock(c.productIds, products).map((p) => ({ ...p, offSeason: more.offSeason?.(p.id) ?? false }));
  const picks = productsForSteps(c.sequence, stocked);
  const used = new Map<string, number>();
  posts.forEach((p) => p.step && used.set(p.step, (used.get(p.step) ?? 0) + 1));
  // (A5 fix) Each slot's date lines up with the campaign's dates (launch on the start date, last chance on the end date,
  // teaser the day before). A teaser or launch whose day has passed stays empty (too late); a later step in the past
  // moves to the nearest day ahead while the campaign still runs. (A5 re-test) The limits apply as in proposeSequence.
  const dates = alignCampaignDates(c.sequence, c.start, c.end);
  const busy: BusySlot[] = [...(more.busy ?? [])];
  const from = addDays(today, 1);
  const made: IdeaSpec[] = [];
  c.sequence.forEach((step, i) => {
    const left = used.get(step) ?? 0;
    if (left > 0) return void used.set(step, left - 1);
    const date = dates[i];
    if (!date) return;
    if (date <= today && (step === "Teaser" || step === "Launch")) return;
    const at = placeStep(step, date < from ? from : date, { start: c.start, end: c.end, today: from, grid, busy, platforms: c.platforms });
    if (!at) return;
    const product = picks[i]?.id ?? null;
    const name = products.find((p) => p.id === product)?.name ?? c.name;
    const title = step === "Showcase" ? withProduct(showcase, name) : `${step}: ${c.name}`;
    // A3 fix: a slot that would announce a giveaway or an offer nobody set stays empty.
    if (!plannable(title, { offers: [c.name, step].join(" · "), giveaway, software: softwareFacts(more.business, products.filter((p) => p.id === product), { name: c.name }) })) return;
    busy.push({ date: at.date, hour: at.hour, platforms: c.platforms });
    const note = date < from ? "" : placeNote(at, more.fmt);
    made.push({
      title,
      ...(giveaway ? { giveaway } : {}),
      at: `${at.date}T${pad(at.hour)}:00`,
      productId: product,
      format: step === "Showcase" ? "carousel" : "story",
      platforms: c.platforms,
      campaignId: c.id,
      step,
      pillar: "Campaign",
      plan: { why: [stepWhy(step, c.name, step === "Showcase" ? name : null), note, more.timeNote].filter(Boolean).join(" "), by: "rules" },
      ...(note ? { note } : {}),
    });
  });
  return made;
}

/** A copy's dates: the same length, from the original start if it is still ahead, else a week from today. */
export function duplicateDates(c: Pick<Campaign, "start" | "end">, today: string): { start: string; end: string } {
  const len = daysBetween(c.start, c.end);
  const start = c.start > today ? c.start : addDays(today, 7);
  return { start, end: addDays(start, len - 1) };
}

/* ---------- studio ---------- */
export type StudioStart = { start: "ai" | "product" | "blank"; brief?: string; productId?: string; date?: string };

/** A new post from the studio's start screen: its title, time and first caption. Throws the page's sentence when the input is incomplete. */
export function studioStart(
  input: StudioStart,
  ctx: { product: (Pick<Product, "id" | "name" | "sizes" | "price"> & Partial<Pick<Product, "category" | "description" | "tags" | "names" | "priceKnown" | "billingPeriod" | "linkKind">>) | undefined; workspace: Pick<Workspace, "region" | "brand" | "languages"> & Partial<Pick<Workspace, "category" | "name" | "about">>; now: WallTime; posts: Slotted[]; grid?: number[][] },
): { title: string; at: WallTime; productId: string | null; pillar: string; captions: Captions } | { problem: string } {
  const { product, workspace: ws } = ctx;
  if (input.start === "product" && !product) return { problem: "Pick a product." };
  if (input.start === "ai" && !input.brief?.trim()) return { problem: "Say in a few words what the post is about." };
  const date = input.date && input.date > ctx.now.slice(0, 10) ? input.date : addDays(ctx.now, 1);
  const at = `${date}T${pad(bestFreeHour(ctx.grid, date, hoursOn(ctx.posts, date)))}:00`;
  const title = input.start === "product" ? product!.name : input.start === "ai" ? input.brief!.trim().replace(/^./, (c) => c.toUpperCase()).slice(0, 60) : "New post";
  const money = product ? formatMoney(product.price, ws.region) : null;
  const cta = ws.brand.ctas[0] ?? "";
  const text =
    input.start === "blank" ? ""
      : isSoftware(ws.category) ? simpleCaption(softwareStandIn({ category: ws.category!, name: ws.name, about: ws.about, ctas: ws.brand.ctas }, title, input.start === "product" ? product! : null, ws.region), ws.languages.default, ws.languages.default)
        : input.start === "product" ? `${product!.name} ✨ Sizes ${product!.sizes}. ${money}. ${cta}` : `${title} ✨ ${cta}`.trim();
  const captions = Object.fromEntries(ws.languages.captions.map((l) => [l, l === ws.languages.default ? text : ""])) as Captions;
  return { title, at, productId: product?.id ?? null, pillar: product ? businessKind(ws.category).planner.pillars[0] : "Engagement", captions };
}

/** (BT1) What the simple version of a software business's post needs, from the workspace and its plan or feature. */
export function softwareStandIn(
  business: BusinessWords,
  title: string,
  product: (Pick<Product, "name"> & Partial<Pick<Product, "category" | "description" | "tags" | "names" | "price" | "priceKnown" | "billingPeriod" | "linkKind" | "url">>) | null,
  region: { currency: string; locale: string },
): StandInPost {
  const ctas = [...(business.ctas ?? [])];
  return {
    title,
    product: product ? { name: product.name, sizes: "", names: product.names, tags: product.tags, category: product.category } : null,
    money: product ? planMoney(product, region) : null,
    cta: ctas[0] ?? "",
    ctas,
    software: { facts: softwareFacts(business, product ? [product] : [])!, url: postLink(product, business.website), linkKind: product?.linkKind ?? null, billingPeriod: product?.billingPeriod ?? null, description: product?.description },
  };
}

/** The first photo's pixels, when the upload recorded them. */
/** (A8) The engine's video when the post uses it (it is the post's media), else null. */
export const videoInUse = (p: { media?: { id: string }[]; video?: ContentItem["video"] }) => (p.video && p.media?.some((m) => m.id === p.video!.mediaId) ? p.video : null);

export const photoOf = (media?: { width?: number; height?: number }[]) => {
  const m = media?.[0];
  return m?.width && m.height ? { width: m.width, height: m.height } : null;
};

/** (V1 fix round 1) What a post publishes (platforms, format, media, each platform's words), with unsaved platform
 *  versions read the way the editor shows them (versionFor), so an unchanged editor save compares equal. */
export function postContentOf(p: Pick<ContentItem, "platforms" | "format" | "captions" | "versions" | "media" | "video">, manifest: (id: PlatformId) => PlatformManifest, brandTags: string[]): PostContent {
  return {
    platforms: [...p.platforms],
    format: p.format,
    media: (p.media ?? []).map((m) => m.id),
    words: Object.fromEntries(p.platforms.map((pid) => { const v = versionFor(p, manifest(pid), brandTags); return [pid, { captions: v.captions, hashtags: v.hashtags }]; })),
  };
}

/** The live quality gate for every platform the post is on (the editor shows it; the server runs it on submit). */
export function gateFor(
  p: Pick<ContentItem, "platforms" | "captions" | "versions" | "media"> & { step?: ContentItem["step"]; giveaway?: ContentItem["giveaway"]; image?: ContentItem["image"]; video?: ContentItem["video"]; format?: ContentItem["format"]; review?: ContentItem["review"] },
  ctx: { manifest: (id: PlatformId) => PlatformManifest; product: Product | null; workspace: Pick<Workspace, "region" | "brand"> & /** (BT1) its type and own words: what a software business's posts may say */ Partial<Pick<Workspace, "category" | "name" | "about">>; campaign?: { name: string; goal: string } | null; /** (I1) the image engine is off: the owner's photos as uploaded (rules/own-photo.ts); the engine's image is never used */ ownImages?: boolean },
): { platform: PlatformId; checks: GateCheck[]; score: number }[] {
  const ws = ctx.workspace;
  const facts = factContext(ctx.product, ctx.campaign ?? null, p.step ?? null, p.giveaway ?? null, ws.category ? { category: ws.category, name: ws.name, about: ws.about, ctas: ws.brand.ctas } : null);
  const vs = Object.fromEntries(p.platforms.map((id) => [id, versionFor(p, ctx.manifest(id), ws.brand.hashtags)] as const));
  // (A9) the AI reviewer's tone verdict joins the one tone line while its review matches these captions
  const captionsNow = Object.fromEntries(p.platforms.map((id) => [id, vs[id].captions]));
  return p.platforms.map((id) => {
    const m = ctx.manifest(id);
    const v = vs[id];
    const checks = qualityChecks({ manifest: m, captions: v.captions, hashtags: v.hashtags, ratio: v.ratio, photo: photoOf(p.media), product: ctx.product, region: ws.region, banned: ws.brand.banned, tone: ws.brand.tone, facts, image: p.media?.length || ctx.ownImages ? null : (p.image ?? null), video: videoInUse(p), ownVideo: videoInUse(p) ? null : ownVideoOf(p.media), ...(p.format ? { format: p.format } : {}), ...(ctx.ownImages ? { ownImages: true, photos: ownPhotosOf(p.media) } : {}), aiTone: aiToneFor(p.review ?? null, id, captionsNow), ctas: ws.brand.ctas ?? [] });
    return { platform: id, checks, score: qualityScore(checks) };
  });
}

/** Why a submit is refused (failed checks or no caption), or null. `names` turns a platform id into its name. */
export function submitProblem(gate: { platform: PlatformId; checks: GateCheck[] }[], captions: Captions, name: (id: PlatformId) => string): string | null {
  // (I1) a missing photo never stops "Send for approval": the approver adds it or approves without it
  const fails = gate.flatMap((g) => g.checks.filter((c) => c.status === "fail" && c.fix !== "media").map((c) => `${name(g.platform)}: ${c.label}`));
  if (fails.length) return `Fix ${fails.length === 1 ? "1 problem" : `${fails.length} problems`} first: ${fails.join("; ")}.`;
  if (!Object.values(captions).some((c) => c?.trim())) return "Write a caption first.";
  return null;
}

/* ---------- approvals (A3 browser-test fix: one definition everywhere) ---------- */

/** A post waits for approval: in review with no changes asked for. The sidebar count, the approvals page and Telegram use
 *  this one definition, so they always agree (past-due posts included). */
export const waitingForApproval = (p: Pick<ContentItem, "status" | "changesRequested">) => p.status === "review" && !p.changesRequested;

/** A post waiting for approval whose time has already passed: it can't go out as planned, so a person picks a new time. */
export const approvalTimePassed = (p: Pick<ContentItem, "status" | "scheduledAt">, nowWall: WallTime) => p.status === "review" && p.scheduledAt < nowWall;

/** What the editor says after "Send for approval": the post went for approval, or Autopilot scheduled it by itself. */
export function submitOutcome(p: Pick<ContentItem, "status" | "scheduledAt">, when: (at: WallTime) => string): { title: string; description: string; scheduled: boolean } {
  if (p.status === "scheduled" || p.status === "approved")
    return { title: "Scheduled by Autopilot", description: `It passed your rules, so it goes out ${when(p.scheduledAt)} without an approval.`, scheduled: true };
  return { title: "Sent for approval", description: "It's in your approvals inbox and on Telegram.", scheduled: false };
}
