/* Mock planning API (F7): research actions, rescheduling, "generate next week" and campaign creation.
   Campaign posts come from lib/campaign-plan, so the drawer's proposal and the saved slots always agree. */
import { bestHour, daysBetween, mondayIndex, proposeSequence, type CampaignType, type ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import { addDays, weekDates } from "@contentbee/shared/rules/region";
import { holidaysBetween } from "@contentbee/shared/markets/holidays";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import { addAudit, getDb, nextId, nowWall, me } from "../state";
import type { Campaign, ContentItem, ResearchReport, SequenceStep, WallTime } from "@contentbee/shared/types";
import { ApiError, authWrite, read, write } from "./core";

const pad = (n: number) => String(n).padStart(2, "0");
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
const enabledIds = () => registry.enabled().map((m) => m.id);

/** An AI idea post: the caption is written later (2 days before), so every caption language starts empty. */
export function ideaPost(p: { title: string; at: WallTime; productId: string | null; format: Format; platforms?: PlatformId[]; pillar?: string; campaignId?: string | null; step?: SequenceStep | null }): ContentItem {
  const ws = getDb().workspace;
  return {
    id: nextId("c"),
    title: p.title,
    productId: p.productId,
    platforms: p.platforms?.length ? p.platforms : enabledIds(),
    format: p.format,
    status: "idea",
    scheduledAt: p.at,
    score: null,
    pillar: p.pillar ?? "Product",
    campaignId: p.campaignId ?? null,
    step: p.step ?? null,
    changesRequested: false,
    captions: Object.fromEntries(ws.languages.captions.map((l) => [l, ""])) as ContentItem["captions"],
    metrics: null,
  };
}

/** The best hour of a day (08–22) that has no post yet. */
export function bestFreeHour(grid: number[][] | undefined, date: string, taken: number[]): number {
  const row = grid?.[mondayIndex(date)] ?? [];
  const hours = Array.from({ length: 15 }, (_, i) => i + 8).filter((h) => !taken.includes(h));
  return hours.sort((a, b) => (row[b] ?? 0) - (row[a] ?? 0))[0] ?? 20;
}

/** The next free best-time slot from tomorrow, so research ideas land in the coming days. */
function nextSlot(offset: number): WallTime {
  const date = addDays(nowWall(), 1 + offset);
  return `${date}T${pad(bestHour(bestGrid(), date))}:00`;
}

/** Seasonal events come from the region's holiday calendar; research links them to campaigns by name. */
function withEvents(r: ResearchReport): ResearchReport {
  const ws = getDb().workspace;
  const today = nowWall().slice(0, 10);
  const links = new Map(r.events.map((e) => [e.name, e]));
  const events = holidaysBetween(ws.region, today, addDays(today, 60)).map((h) => ({
    name: h.name,
    date: h.date,
    tone: h.tone,
    idea: links.get(h.name)?.idea ?? h.idea,
    campaignId: links.get(h.name)?.campaignId,
  }));
  return { ...r, events };
}

function togglePlan(key: string, title: string, productId: string | null = null, format: Format = "carousel"): boolean {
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
  const post = ideaPost({ title, at: nextSlot(Object.keys(plan).length % 6), productId, format, pillar: "Research" });
  db.posts.push(post);
  plan[key] = post.id;
  addAudit(me().name, "web", `Added “${title}” to the plan`);
  return true;
}

export const researchApi = {
  get: () =>
    read("page", () => withEvents(getDb().research), () => ({ ...getDb().research, findings: [], competitors: [], events: [], inPlan: {} })),
  /** Run the weekly research again (the AI). A forced error leaves last week's results. */
  run: () =>
    authWrite(() => {
      const db = getDb();
      db.research.updatedAt = nowWall();
      addAudit("ContentBee", "web", "Ran this week's research again");
      return withEvents(db.research);
    }, "This week's research couldn't finish. Your plan still uses last week's research."),
  /** "Use in plan" on a finding: adds (or removes) an idea post for next week. Returns whether it is now in the plan. */
  toggleFinding: (id: string) =>
    write(() => {
      const f = getDb().research.findings.find((x) => x.id === id);
      if (!f) throw new ApiError("That finding no longer exists.", "not_found");
      return togglePlan(id, f.title);
    }),
  /** An idea chip of the top opportunity. */
  toggleIdea: (idea: string) => write(() => togglePlan(`idea:${idea}`, idea)),
  /** "Add 3 posts to the plan": every idea of the top opportunity. Returns how many were added. */
  addTopIdeas: () =>
    write(() => {
      const plan = (getDb().research.inPlan ??= {});
      const todo = getDb().research.top.ideas.filter((i) => !plan[`idea:${i}`]);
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
  /** "Generate next week": the AI fills every day of the week holding `date` with idea posts at the best times. */
  generateWeek: (date: string) =>
    authWrite(() => {
      const db = getDb();
      const days = weekDates(date, db.workspace.region.weekStart);
      const stock = db.products.filter((p) => p.stock > 0 && p.promote !== false);
      const pillars = ["Product", "Styling", "Behind the scenes", "Customer", "Product", "Tips", "Product"];
      const formats: Format[] = ["carousel", "reel", "image", "story", "reel", "carousel", "image"];
      const now = nowWall();
      const made: ContentItem[] = [];
      days.forEach((d, i) => {
        const taken = db.posts.filter((p) => p.scheduledAt.startsWith(d));
        if (taken.length >= 2) return;
        const at = `${d}T${pad(bestFreeHour(bestGrid(), d, taken.map((p) => Number(p.scheduledAt.slice(11, 13)))))}:00`;
        if (at < now) return;
        const product = stock.length ? stock[(i + made.length) % stock.length] : null;
        const pillar = pillars[i % pillars.length];
        const title = product ? (pillar === "Styling" ? `3 ways to wear the ${product.name}` : `${product.name}: ${pillar.toLowerCase()} post`) : `${pillar} post`;
        made.push(ideaPost({ title, at, productId: product?.id ?? null, format: formats[i % formats.length], pillar }));
      });
      db.posts.push(...made);
      addAudit("ContentBee", "web", `Planned ${made.length} posts for the week of ${days[0]}`);
      return made;
    }, "The AI couldn't plan the week right now. Nothing was changed."),
};

export type CampaignInput = {
  type: CampaignType;
  name: string;
  goal: string;
  start: string;
  end: string;
  productIds: string[];
  platforms: PlatformId[];
  notes?: string;
};

function checkInput(input: CampaignInput) {
  if (!input.name.trim()) throw new ApiError("Give the campaign a name.", "invalid");
  if (!input.start || !input.end || input.end < input.start) throw new ApiError("The end date must be on or after the start date.", "invalid");
  if (input.start < nowWall().slice(0, 10)) throw new ApiError("The campaign can't start in the past.", "invalid");
  if (!input.productIds.length) throw new ApiError("Pick at least one product.", "invalid");
  if (!input.platforms.length) throw new ApiError("Pick at least one platform.", "invalid");
  const enabled = enabledIds();
  if (input.platforms.some((p) => !enabled.includes(p))) throw new ApiError("One of these platforms isn't available yet.", "invalid");
}

const inStock = (ids: string[]) =>
  ids.map((id) => getDb().products.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p && p.stock > 0).map((p) => ({ id: p.id, name: p.name }));

export const campaignPlanApi = {
  /** The AI's proposed sequence for a new campaign (step 3 of the drawer). */
  propose: (input: CampaignInput) =>
    authWrite(() => {
      checkInput(input);
      return proposeSequence({ ...input, products: inStock(input.productIds) }, bestGrid());
    }, "The AI couldn't plan this campaign right now. Try again."),
  /** Saves the campaign as a draft with one idea post per slot (the owner may have removed or reordered proposals). */
  create: (input: CampaignInput, proposals?: ProposedPost[]) =>
    write(() => {
      checkInput(input);
      const db = getDb();
      const plan = proposals?.length ? proposals : proposeSequence({ ...input, products: inStock(input.productIds) }, bestGrid());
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
      db.posts.push(
        ...plan.map((p) => ideaPost({ title: p.title, at: `${p.date}T${pad(p.hour)}:00`, productId: p.productId, format: p.format, platforms: input.platforms, campaignId: id, step: p.step, pillar: "Campaign" })),
      );
      addAudit(me().name, "web", `Created campaign “${campaign.name}” with ${plan.length} posts`);
      return campaign;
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
      return c;
    }),
  duplicate: (id: string) =>
    write(() => {
      const c = findCampaign(id);
      const today = nowWall().slice(0, 10);
      const len = daysBetween(c.start, c.end);
      const start = c.start > today ? c.start : addDays(today, 7);
      const copy: Campaign = { ...structuredClone(c), id: nextId("camp"), name: `${c.name} (copy)`, status: "draft", start, end: addDays(start, len - 1), published: 0, reach: 0, clicks: 0, paused: false };
      getDb().campaigns.unshift(copy);
      addAudit(me().name, "web", `Duplicated campaign “${c.name}”`);
      return copy;
    }),
  /** "Fill empty slots with AI": writes an idea post for every slot that has none. Returns how many were added. */
  fillSlots: (id: string) =>
    authWrite(() => {
      const db = getDb();
      const c = findCampaign(id);
      const posts = db.posts.filter((p) => p.campaignId === id);
      const plan = proposeSequence({ type: "Something else", name: c.name, start: c.start, end: c.end, products: inStock(c.productIds) }, bestGrid());
      const used = new Map<string, number>();
      posts.forEach((p) => p.step && used.set(p.step, (used.get(p.step) ?? 0) + 1));
      const today = nowWall().slice(0, 10);
      const made: ContentItem[] = [];
      c.sequence.forEach((step, i) => {
        const left = used.get(step) ?? 0;
        if (left > 0) return void used.set(step, left - 1);
        const span = daysBetween(c.start, c.end);
        let date = addDays(c.start, c.sequence.length === 1 ? 0 : Math.round((i * (span - 1)) / (c.sequence.length - 1)));
        if (date <= today) date = addDays(today, 1 + made.length);
        const product = plan[i % plan.length]?.productId ?? null;
        const name = db.products.find((p) => p.id === product)?.name ?? c.name;
        made.push(ideaPost({ title: step === "Showcase" ? `Look of the day: ${name}` : `${step}: ${c.name}`, at: `${date}T${pad(bestHour(bestGrid(), date))}:00`, productId: product, format: step === "Showcase" ? "carousel" : "story", platforms: c.platforms, campaignId: id, step, pillar: "Campaign" }));
      });
      db.posts.push(...made);
      addAudit("ContentBee", "web", `Drafted ${made.length} posts for “${c.name}”`);
      return made.length;
    }, "The AI couldn't write the posts right now. Try again."),
};
