/* The strategy agent (A5, specs/ai/architecture.md §3 and §19): one metered structured call that plans the week or a
   campaign from research, the business's own results, the best-time grid, products that may be promoted, live
   campaigns and the offers the owner set. The AI suggests, code decides (DECISIONS 2026-12-16):
   - week: the AI picks days with room and what each post is about; code checks the day (room, not past, not paused),
     sets the time from the best-time grid (a free hour), keeps only allowed platforms and formats they all take,
     products that may be promoted and are in season, topics without an offer nobody set (A3's rule; with offers set,
     only one of them), without another season or a far-away holiday, and at most the week's limit;
   - campaign: code lays out the slots (step + date lined up with the campaign's dates, the hour from the grid); the AI
     fills each slot's product, format, title and reason, and code checks them the same way (a slot whose answer
     doesn't pass keeps the rule planner's version);
   - every "why" is cleaned by code: a figure must be in the evidence it cites, no offer nobody set, no other season, no
     claim about how customers behave without an own result; what's left empty becomes the rule planner's reason.
   Only VERIFIED and ESTIMATED research is given as evidence (F ids); AI suggestions come as unproven ideas without an
   id, and findings whose quote wasn't on the cited page are never given (A5 fix). */
import { registry } from "@contentbee/shared/platforms/registry";
import { FORMATS, type Format, type PlatformId } from "@contentbee/shared/platforms/types";
import { audienceWord, isOfferText, offerBacked, plannable } from "@contentbee/shared/rules/facts";
import { bestFreeHour, combinedGrid, type IdeaSpec } from "@contentbee/shared/rules/posts";
import { farHoliday, findingOfferProblem, numbersIn, offerForIdea, offerIdeaFits, offSeason, type SetOffer } from "@contentbee/shared/rules/research";
import { stepWhy, weekWhy, type PlanFallback } from "@contentbee/shared/rules/strategy";
import type { ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import type { RegionSeasons } from "@contentbee/shared/markets/types";
import type { Giveaway, ResearchLabel, WallTime } from "@contentbee/shared/types";
import type { CallRef } from "../meter";
import { CampaignAnswerSchema, campaignInput, campaignMaxTokens, STRATEGY_PROMPT_VERSION, strategySystem, WeekAnswerSchema, weekInput, weekMaxTokens, type CampaignAnswer, type StrategyCommon, type WeekAnswer } from "../prompts/strategy";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import type { LlmRequest } from "../types";

const pad = (n: number) => String(n).padStart(2, "0");

export type StrategyFacts = {
  today: string;
  nowWall: WallTime;
  uiLanguage: string;
  country: string;
  seasons: RegionSeasons | null;
  season: string | null;
  /** A date (YYYY-MM-DD) as the interface language writes it ("Monday 21 December"). */
  fmtDate: (date: string) => string;
  /** The weekday names in the interface language, Monday first (the best-time grid's order). */
  weekdays: string[];
  /** Platforms posts may go on (enabled, connected when any is). */
  platforms: PlatformId[];
  /** Best-time grids per platform ([Mon..Sun][0..23]); empty: no data yet. */
  grids: Partial<Record<string, number[][]>>;
  mix: { pillar: string; percent: number }[];
  /** Products that may be promoted (stock not 0, promote not off) and fit the season. */
  products: { id: string; name: string; category: string }[];
  insights: { id: string; label: ResearchLabel; title: string; evidence: string }[];
  /** VERIFIED and ESTIMATED findings only (never AI suggestions or unconfirmed quotes). */
  findings: { id: string; label: ResearchLabel; title: string; detail: string }[];
  /** AI suggestions: unproven ideas, never a reason. */
  ideas: string[];
  holidays: { id: string; name: string; date: string }[];
  farHolidays: string[];
  campaigns: { id: string; name: string; start: string; end: string; offer: string | null }[];
  offers: SetOffer[];
};

export type WeekFacts = StrategyFacts & {
  days: { date: string; room: number; why?: string }[];
  existing: { date: string; hour: number; title: string; pillar: string; format: string }[];
  maxNew: number;
};

export type CampaignFacts = StrategyFacts & {
  campaign: { id: string | null; name: string; type: string; goal: string; start: string; end: string; platforms: PlatformId[]; offer: string | null; giveaway: Giveaway | null; notes: string };
  /** The rule planner's slots (code's steps, dates and hours): the AI fills what each is about. */
  slots: ProposedPost[];
};

export type PlanResult<T> = { value: T; model: string; provider: string };

/* ---------- the input ---------- */

const bestDays = (f: StrategyFacts): string | null => {
  const grid = combinedGrid(f.grids as Partial<Record<PlatformId, number[][]>>);
  if (!grid) return null;
  const score = grid.map((row, d) => ({ d, v: Math.max(...row.slice(8, 23)) }));
  return score
    .sort((a, b) => b.v - a.v)
    .slice(0, 3)
    .map((x) => f.weekdays[x.d] ?? String(x.d))
    .join(", ");
};

function common(f: StrategyFacts, products: StrategyFacts["products"]): StrategyCommon {
  return {
    todayText: f.fmtDate(f.today),
    country: f.country,
    season: f.season,
    uiLanguage: f.uiLanguage,
    platforms: f.platforms.map((id) => ({ id, name: registry.manifest(id).name, formats: registry.manifest(id).formats })),
    mix: f.mix,
    bestTimes: bestDays(f),
    products: products.slice(0, 16).map((p, i) => ({ ref: `P${i + 1}`, name: p.name, category: p.category })),
    insights: f.insights.slice(0, 8).map((x, i) => ({ ref: `I${i + 1}`, label: x.label, title: x.title, evidence: x.evidence })),
    findings: f.findings.slice(0, 8).map((x, i) => ({ ref: `F${i + 1}`, label: x.label, title: x.title, detail: x.detail })),
    ideas: f.ideas.slice(0, 6),
    holidays: f.holidays.slice(0, 6).map((h, i) => ({ ref: `H${i + 1}`, name: h.name, when: f.fmtDate(h.date) })),
    campaigns: f.campaigns.slice(0, 4).map((c, i) => ({ ref: `C${i + 1}`, name: c.name, when: c.start > f.today ? `from ${f.fmtDate(c.start)} to ${f.fmtDate(c.end)}` : `until ${f.fmtDate(c.end)}`, offer: c.offer })),
    offers: f.offers.map((o) => o.text),
  };
}

/* ---------- code's checks ---------- */

/** The text of the evidence a reason cites (its figures must come from here). */
function evidenceText(f: StrategyFacts, basis: readonly string[], extra: string[] = []): { text: string; own: boolean; refs: string[] } {
  // The content mix is the business's own plan (its shares may be named in any reason).
  const parts: string[] = [...extra, ...f.mix.map((m) => `${m.pillar} ${m.percent}%`)];
  const refs: string[] = [];
  let own = false;
  for (const raw of basis) {
    const id = raw.trim().toUpperCase();
    const n = Number(id.slice(1)) - 1;
    if (!(n >= 0)) continue;
    if (id.startsWith("F") && f.findings[n]) parts.push(f.findings[n].title, f.findings[n].detail);
    else if (id.startsWith("I") && f.insights[n]) {
      parts.push(f.insights[n].title, f.insights[n].evidence);
      own = true;
    } else if (id.startsWith("H") && f.holidays[n]) parts.push(f.holidays[n].name, f.fmtDate(f.holidays[n].date));
    else if (id.startsWith("C") && f.campaigns[n]) parts.push(f.campaigns[n].name, f.campaigns[n].offer ?? "", f.fmtDate(f.campaigns[n].start), f.fmtDate(f.campaigns[n].end));
    else continue;
    refs.push(id);
  }
  return { text: parts.join(" · "), own, refs };
}

/** A reason as code lets it through: each sentence keeps only figures from the evidence it cites, no offer nobody set
 *  (with offers set, only one of them), no other season, and no claim about customers without an own result. Null when
 *  nothing is left. */
export function cleanWhy(raw: string, f: Pick<StrategyFacts, "offers" | "today" | "seasons" | "products">, evidence: { text: string; own: boolean }): string | null {
  const allowed = new Set(numbersIn(evidence.text));
  const offers = f.offers.map((o) => o.text);
  const names = f.products.map((p) => p.name);
  const keep = raw
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter((s) => {
      if (!s) return false;
      if (!numbersIn(s).every((n) => allowed.has(n))) return false;
      // A figure from research ("searches rose 40%") is a statistic, not an offer; an offer must be one the owner set.
      if (findingOfferProblem(s, offers.join(" · "))) return false;
      if (offSeason(s, f.today, f.seasons, names)) return false;
      if (!evidence.own && audienceWord(s)) return false;
      return true;
    });
  const out = keep.join(" ").slice(0, 240).trim();
  return out.length >= 8 ? out : null;
}

const formatsOf = (platforms: readonly PlatformId[]): Format[] => FORMATS.filter((x) => platforms.every((p) => registry.manifest(p).formats.includes(x)));
const PREFERRED: Format[] = ["image", "carousel", "reel", "story", "video", "text"];

/** A format every platform takes: the AI's when it fits, else `fallback` when it fits, else the first that does. */
export function fitFormat(asked: string, platforms: readonly PlatformId[], fallback?: Format): Format {
  const ok = formatsOf(platforms);
  const want = asked.trim().toLowerCase() as Format;
  if (ok.includes(want)) return want;
  if (fallback && ok.includes(fallback)) return fallback;
  return PREFERRED.find((x) => ok.includes(x)) ?? ok[0] ?? "image";
}

/** A topic or title the planner may make: short, no offer nobody set (with offers set, only one of them), no other
 *  season, no far-away holiday. */
export function topicOk(t: string, f: Pick<StrategyFacts, "offers" | "today" | "seasons" | "products" | "holidays" | "farHolidays">, ctx: { offers?: string[]; giveaway?: Giveaway | null } = {}): boolean {
  if (t.length < 3) return false;
  const offers = ctx.offers ?? f.offers.map((o) => o.text);
  const planOk = offers.length ? offers.some((o) => plannable(t, { offers: o, giveaway: ctx.giveaway ?? null }) && (ctx.giveaway ? true : offerIdeaFits(t, o))) : plannable(t, { offers: "", giveaway: ctx.giveaway ?? null });
  if (!planOk) return false;
  if (offSeason(t, f.today, f.seasons, f.products.map((p) => p.name))) return false;
  return !farHoliday(t, f.holidays.map((h) => h.name), f.farHolidays);
}

const clip = (t: string, n: number) => t.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").slice(0, n).trim();

/** The week plan as idea posts, decided by code (exported for the tests). */
export function toWeekPlan(a: WeekAnswer, f: WeekFacts): IdeaSpec[] {
  const products = f.products.slice(0, 16);
  const room = new Map(f.days.map((d) => [d.date, d.room]));
  const taken = new Map<string, number[]>();
  for (const e of f.existing) taken.set(e.date, [...(taken.get(e.date) ?? []), e.hour]);
  const seen = new Set(f.existing.map((e) => e.title.toLowerCase()));
  const out: IdeaSpec[] = [];
  for (const x of a.slots) {
    if (out.length >= f.maxNew) break;
    const n = Number(x.day.trim().toUpperCase().replace(/^D/, "")) - 1;
    const day = f.days[n];
    if (!day || (room.get(day.date) ?? 0) <= 0) continue;
    const asked = x.platforms.map((p) => p.trim().toLowerCase()).filter((p): p is PlatformId => f.platforms.includes(p as PlatformId));
    const platforms = asked.length ? [...new Set(asked)] : f.platforms;
    const topic = clip(x.topic, 100);
    if (!topicOk(topic, f) || seen.has(topic.toLowerCase())) continue;
    const pn = Number(x.product.trim().toUpperCase().replace(/^P/, "")) - 1;
    const product = x.product.trim() && products[pn] ? products[pn] : null;
    const grid = combinedGrid(Object.fromEntries(platforms.map((p) => [p, f.grids[p]]).filter(([, g]) => g)) as Partial<Record<PlatformId, number[][]>>) ?? combinedGrid(f.grids as Partial<Record<PlatformId, number[][]>>);
    // Today: only hours still ahead count as free.
    const past = day.date === f.nowWall.slice(0, 10) ? Array.from({ length: Number(f.nowWall.slice(11, 13)) + 1 }, (_, h) => h) : [];
    const hour = bestFreeHour(grid, day.date, [...(taken.get(day.date) ?? []), ...past]);
    const at = `${day.date}T${pad(hour)}:00`;
    if (at <= f.nowWall) continue;
    // An offer topic joins the campaign whose offer it uses, so the writer gets that offer's facts.
    const offer = isOfferText(topic) ? offerForIdea(topic, f.offers) : null;
    const pillar = clip(x.pillar, 40) || "Product";
    const ev = evidenceText(f, x.basis, product ? [product.name] : []);
    const why = cleanWhy(x.why, f, ev) ?? weekWhy(pillar, product?.name ?? null);
    out.push({ title: topic, at, productId: product?.id ?? null, format: fitFormat(x.format, platforms), platforms, pillar, ...(offer ? { campaignId: offer.campaignId } : {}), plan: { why, by: "ai" } });
    room.set(day.date, (room.get(day.date) ?? 0) - 1);
    taken.set(day.date, [...(taken.get(day.date) ?? []), hour]);
    seen.add(topic.toLowerCase());
  }
  return out;
}

/** A campaign's slots with what the AI made of them, decided by code (exported for the tests). A slot the AI left out
 *  or whose answer doesn't pass keeps the rule planner's version. */
export function toCampaignPlan(a: CampaignAnswer, f: CampaignFacts): ProposedPost[] {
  const products = f.products.slice(0, 16);
  // A title may use the campaign's own name and goal (the quality gate reads them the same way), never another offer.
  const own = `${f.campaign.name} · ${f.campaign.goal}`;
  const offers = f.campaign.offer ? [f.campaign.offer] : offerBacked({ offers: own }) ? [own] : [];
  const done = new Set<number>();
  const byIndex = new Map<number, ProposedPost>();
  for (const x of a.slots) {
    const i = Number(x.slot.trim().toUpperCase().replace(/^S/, "")) - 1;
    const base = f.slots[i];
    if (!base || done.has(i)) continue;
    done.add(i);
    const title = clip(x.title, 120);
    // The campaign's own name is a name ("Summer sale" may say summer), like a product's.
    if (!topicOk(title, { ...f, products: [...f.products, { id: "", name: f.campaign.name, category: "" }] }, { offers, giveaway: f.campaign.giveaway })) continue;
    const pn = Number(x.product.trim().toUpperCase().replace(/^P/, "")) - 1;
    const product = x.product.trim() && products[pn] ? products[pn] : null;
    const ev = evidenceText(f, x.basis, [f.campaign.name, f.campaign.goal, f.campaign.offer ?? "", f.fmtDate(f.campaign.start), f.fmtDate(f.campaign.end), ...(product ? [product.name] : [])]);
    const why = cleanWhy(x.why, { ...f, offers: offers.map((o) => ({ text: o, campaignId: f.campaign.id ?? "" })) }, ev) ?? base.why ?? stepWhy(base.step, f.campaign.name, product?.name ?? null);
    byIndex.set(i, { ...base, productId: product?.id ?? base.productId, title, format: fitFormat(x.format, f.campaign.platforms, base.format), why, by: "ai", fallback: null });
  }
  return f.slots.map((s, i) => byIndex.get(i) ?? s);
}

/* ---------- the calls ---------- */

/** Plans the week. Throws AiError (a cap before the call, a failure after the runner's retries). */
export async function planWeekAi(rt: Runner, ref: CallRef, f: WeekFacts, brain: string, opts: { signal?: AbortSignal } = {}): Promise<PlanResult<IdeaSpec[]>> {
  const c = common(f, f.products);
  const res = await callLlm(rt, ref, {
    task: "plan.week",
    promptVersion: STRATEGY_PROMPT_VERSION,
    model: "writer",
    effort: "low",
    system: strategySystem(),
    brain,
    cache: "long",
    input: [
      {
        text: weekInput({
          ...c,
          days: f.days.map((d, i) => ({ ref: `D${i + 1}`, when: f.fmtDate(d.date), room: d.room, ...(d.why ? { why: d.why } : {}) })),
          existing: f.existing.map((e) => ({ day: `D${f.days.findIndex((d) => d.date === e.date) + 1}`, title: e.title, pillar: e.pillar, format: e.format })),
          maxNew: f.maxNew,
        }),
      },
    ],
    schema: WeekAnswerSchema,
    maxOutputTokens: weekMaxTokens,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  return { value: toWeekPlan(res.value, f), model: res.model, provider: res.provider };
}

/** Fills a campaign's slots. Throws AiError. */
export async function planCampaignAi(rt: Runner, ref: CallRef, f: CampaignFacts, brain: string, opts: { signal?: AbortSignal } = {}): Promise<PlanResult<ProposedPost[]>> {
  const c = common(f, f.products);
  const res = await callLlm(rt, ref, {
    task: "plan.campaign",
    promptVersion: STRATEGY_PROMPT_VERSION,
    model: "writer",
    effort: "low",
    system: strategySystem(),
    brain,
    cache: "long",
    input: [
      {
        text: campaignInput({
          ...c,
          campaign: {
            name: f.campaign.name,
            type: f.campaign.type,
            goal: f.campaign.goal,
            when: `from ${f.fmtDate(f.campaign.start)} to ${f.fmtDate(f.campaign.end)}`,
            offer: f.campaign.offer,
            giveaway: f.campaign.giveaway ? `prize: ${f.campaign.giveaway.prize}; how to enter: ${f.campaign.giveaway.howToEnter}; last day ${f.fmtDate(f.campaign.giveaway.endsOn)}` : null,
          },
          slots: f.slots.map((s, i) => ({ ref: `S${i + 1}`, step: s.step, when: f.fmtDate(s.date) })),
        }),
      },
      ...(f.campaign.notes.trim() ? [{ untrusted: f.campaign.notes.trim().slice(0, 1_000), source: "the owner's notes for this campaign (ideas only; an offer counts only when the campaign sets it)" }] : []),
    ],
    schema: CampaignAnswerSchema,
    maxOutputTokens: campaignMaxTokens,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  return { value: toCampaignPlan(res.value, f), model: res.model, provider: res.provider };
}

export const fallbackOfPlan = (kind: string): PlanFallback => (kind === "cap" ? "cap" : "failed");

/* ---------- fake answers (FakeLlm handlers) ---------- */

const ids = (t: string, letter: string) => [...t.matchAll(new RegExp(`^- (${letter}\\d+)[: (]`, "gm"))].map((m) => m[1]);

/** Deterministic and built from the input: a post for the first days with room (one on the first product, citing the
 *  first finding), plus what code must refuse: an offer nobody set, a summer topic (dropped outside summer), a reason
 *  with a figure from nowhere (that sentence goes), a day that doesn't exist and a platform that isn't allowed. */
export function fakeWeekAnswer(req: LlmRequest<unknown>): WeekAnswer {
  const t = textOf(req);
  const days = [...t.matchAll(/^- (D\d+): [^\n]*room for (\d+)/gm)].map((m) => m[1]);
  const products = ids(t, "P");
  const findings = ids(t, "F");
  const platform = t.match(/^Platforms and the formats each takes:\n- (\S+) /m)?.[1] ?? "";
  const slots: WeekAnswer["slots"] = [];
  const pick = (i: number) => days[i % Math.max(1, days.length)] ?? "D1";
  if (days.length) {
    slots.push({ day: pick(0), platforms: [], pillar: "Product", format: "reel", topic: products.length ? "Close-up of the fabric" : "Behind the scenes", product: products[0] ?? "", why: findings.length ? "This week's research says close-ups of the fabric get attention." : "A close look at what you sell.", basis: findings.slice(0, 1) });
    slots.push({ day: pick(1), platforms: ["not-a-platform", platform], pillar: "Promotion", format: "story", topic: "Flash sale: 30% off everything", product: "", why: "A sale brings people in.", basis: [] });
    slots.push({ day: pick(2), platforms: [], pillar: "Styling", format: "carousel", topic: "Summer beach looks", product: products[1] ?? "", why: "Beach season is here.", basis: [] });
    slots.push({ day: pick(3), platforms: [platform], pillar: "Styling", format: "carousel", topic: "Three ways to wear it", product: products[1] ?? products[0] ?? "", why: "Searches rose 99% this week. A styling post keeps the mix going.", basis: ["F9"] });
    slots.push({ day: "D99", platforms: [], pillar: "Tips", format: "image", topic: "A day that isn't there", product: "", why: "Never planned.", basis: [] });
    if (days.length > 4) slots.push({ day: pick(4), platforms: [], pillar: "Behind the scenes", format: "video", topic: "How an order is packed", product: "", why: "Your customers love seeing how orders are packed. It shows the care behind each order.", basis: [] });
  }
  return { slots };
}

/** Deterministic: every slot gets the first product, a carousel and a title that fits its step; one slot proposes a free
 *  gift (code keeps the rule planner's slot there unless the campaign sets that offer). */
export function fakeCampaignAnswer(req: LlmRequest<unknown>): CampaignAnswer {
  const t = textOf(req);
  const slots = [...t.matchAll(/^- (S\d+): ([A-Za-z ]+?) on /gm)].map((m) => ({ ref: m[1], step: m[2] }));
  const products = ids(t, "P");
  const findings = ids(t, "F");
  const title: Record<string, string> = { Teaser: "A first look at what's coming", Launch: "It starts today", Showcase: "The piece to see this week", Reminder: "Still on: come and see", "Last chance": "Last day today" };
  return {
    slots: slots.map((s, i) => ({
      slot: s.ref,
      product: products[i % Math.max(1, products.length)] ?? "",
      format: "carousel",
      title: i === 1 && slots.length > 2 ? "Free gift with every order" : (title[s.step] ?? "A post for the campaign"),
      why: s.step === "Showcase" && findings.length ? "Research this week points to showing the product up close." : `The ${s.step.toLowerCase()} post of the campaign.`,
      basis: s.step === "Showcase" ? findings.slice(0, 1) : [],
    })),
  };
}
