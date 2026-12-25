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
import { planFormats, takesFormat } from "@contentbee/shared/platforms/formats";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import { announcesOffer, audienceWord, foreignColorWord, offerBacked, otherFormatIn, plannable, shopWordIn, unbackedPeopleClaim, type SoftwareFacts } from "@contentbee/shared/rules/facts";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import { bestFreeHour, combinedGrid, type IdeaSpec } from "@contentbee/shared/rules/posts";
import { farHoliday, findingOfferProblem, numbersIn, offerForIdea, offerIdeaFits, offSeason, type SetOffer } from "@contentbee/shared/rules/research";
import { normalizePillar, productFitsTopic, stepWhy, titleFitsStep, weekWhy, type PlanFallback } from "@contentbee/shared/rules/strategy";
import type { CampaignType, ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import type { RegionSeasons } from "@contentbee/shared/markets/types";
import type { Giveaway, ResearchLabel, WallTime } from "@contentbee/shared/types";
import type { CallRef } from "../meter";
import { CampaignAnswerSchema, campaignInput, campaignMaxTokens, strategyPromptVersion, strategySystem, WeekAnswerSchema, weekInput, weekMaxTokens, type CampaignAnswer, type StrategyCommon, type WeekAnswer } from "../prompts/strategy";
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
  /** Products that may be promoted (stock not 0, promote not off) and fit the season. `words` (A5 re-test): the
   *  product's own words (name, colour name, tags, description), the only source of its colour; `offSeason`: out of
   *  season now (a campaign's owner-picked product; in-season ones are preferred). */
  products: { id: string; name: string; category: string; words?: string; offSeason?: boolean; stock?: number | null }[];
  insights: { id: string; label: ResearchLabel; title: string; evidence: string }[];
  /** (A9) Active lessons (never an undone one): the prompt lists them, `avoid` keeps code's hours off what they say. */
  lessons?: { id: string; text: string }[];
  /** (A9) Hours code never picks while another is free (active "avoid this hour" lessons, the weaker hour of an
   *  active best-time insight). */
  avoid?: number[];
  /** VERIFIED and ESTIMATED findings only (never AI suggestions or unconfirmed quotes). */
  findings: { id: string; label: ResearchLabel; title: string; detail: string }[];
  /** AI suggestions: unproven ideas, never a reason. */
  ideas: string[];
  holidays: { id: string; name: string; date: string }[];
  farHolidays: string[];
  campaigns: { id: string; name: string; start: string; end: string; offer: string | null }[];
  offers: SetOffer[];
  /** (I1) The image engine is off: ContentBee never makes images, so the plan knows the business's own media (photos
   *  per product id, the own videos not used yet). Missing: the engine makes images (A7), nothing is said. */
  media?: { photos: Record<string, number>; ownVideos: number; /** (BT1) own videos of a product, not used yet, per product id */ videos?: Record<string, number> };
  /** (A5 re-test) Set when the times come from the starting guess (no own best-time data yet): the sentence every
   *  planned post's reason gets ("The time is a common good time for clothing shops; we'll learn yours…"). */
  timeNote?: string | null;
  /** (BT1) The business type (what it sells decides the pillars; missing = goods) and, for one that sells software, what
   *  its own words back: the software rules apply. */
  businessType?: string;
  software?: SoftwareFacts | null;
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
  /** (A5 re-test) What each slot's reason must keep saying about where code put it (moved for the limits), parallel to
   *  `slots`; empty when it went where it wanted. */
  slotNotes?: string[];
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
    platforms: f.platforms.map((id) => {
      const m = registry.manifest(id);
      // (LI1) where a Reel goes out as an ordinary video, the planner is told so (it may still plan Reels for all)
      return { id, name: m.name, formats: takesFormat(m, "reel") && !m.formats.includes("reel") ? [...m.formats, "reel (goes out as a video)"] : m.formats };
    }),
    mix: f.mix,
    bestTimes: bestDays(f),
    products: products.slice(0, 16).map((p, i) => ({ ref: `P${i + 1}`, name: p.name, category: p.category })),
    insights: f.insights.slice(0, 8).map((x, i) => ({ ref: `I${i + 1}`, label: x.label, title: x.title, evidence: x.evidence })),
    ...(f.lessons?.length ? { lessons: f.lessons.slice(0, 8).map((x, i) => ({ ref: `L${i + 1}`, text: x.text })) } : {}),
    findings: f.findings.slice(0, 8).map((x, i) => ({ ref: `F${i + 1}`, label: x.label, title: x.title, detail: x.detail })),
    ideas: f.ideas.slice(0, 6),
    holidays: f.holidays.slice(0, 6).map((h, i) => ({ ref: `H${i + 1}`, name: h.name, when: f.fmtDate(h.date) })),
    campaigns: f.campaigns.slice(0, 4).map((c, i) => ({ ref: `C${i + 1}`, name: c.name, when: c.start > f.today ? `from ${f.fmtDate(c.start)} to ${f.fmtDate(c.end)}` : `until ${f.fmtDate(c.end)}`, offer: c.offer })),
    offers: f.offers.map((o) => o.text),
    ...(f.media ? { media: { photos: products.slice(0, 16).map((p, i) => ({ ref: `P${i + 1}`, count: f.media!.photos[p.id] ?? 0 })), ownVideos: f.media.ownVideos, videos: products.slice(0, 16).flatMap((p, i) => (f.media!.videos?.[p.id] ? [`P${i + 1}`] : [])) } } : {}),
    ...(f.software ? { software: { trial: f.software.trial, pillars: businessKind(f.businessType).planner.week.filter((p, i, all) => all.indexOf(p) === i) } } : {}),
  };
}

/** (BT1) What a campaign type is for, said to the strategist of a software business (the shop's types speak for
 *  themselves in their requests, unchanged). */
const TYPE_ABOUT: Partial<Record<CampaignType, string>> = {
  Launch: "A launch: the plan or feature is new, and each post shows one thing people can do with it.",
  "New feature": "A new feature: say what it does, whom it helps and how to start with it.",
  "Free trial": "A free-trial push: every post gives one reason to try it now; the trial is the business's own, without a length or a last day the input doesn't give.",
  Discount: "A discount: only the one the owner set, on the campaign's dates.",
  "Webinar or event": "A webinar or an event: it takes place on the campaign's last day; the posts say what people will learn and invite them to save their seat.",
};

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
    else if (id.startsWith("L") && f.lessons?.[n]) {
      parts.push(f.lessons[n].text);
      own = true;
    } else continue;
    refs.push(id);
  }
  return { text: parts.join(" · "), own, refs };
}

/** A reason as code lets it through: each sentence keeps only figures from the evidence it cites, no offer nobody set
 *  (with offers set, only one of them), no other season, and no claim about customers without an own result; (BT1) no
 *  shop's words for software. Null when nothing is left. */
export function cleanWhy(raw: string, f: Pick<StrategyFacts, "offers" | "today" | "seasons" | "products" | "software">, evidence: { text: string; own: boolean }, post: { format?: string; productWords?: string } = {}): string | null {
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
      if (findingOfferProblem(s, offers.join(" · "), f.software ?? null)) return false;
      if (f.software && shopWordIn(s, f.software.own)) return false;
      if (offSeason(s, f.today, f.seasons, names)) return false;
      if (!evidence.own && audienceWord(s)) return false;
      // (A5 re-test) Even with an own result, a sentence about people keeps only what the evidence measured: no device,
      // motive or behaviour ("shop on their phones", "because") the cited evidence doesn't name.
      if (unbackedPeopleClaim(s, evidence.text)) return false;
      // (A5 re-test) The reason fits the post's format (no reel in the reason of an image post).
      if (post.format && otherFormatIn(s, post.format)) return false;
      // (A5 re-test) A product's colour comes only from the product.
      if (!f.software && post.productWords != null && foreignColorWord(s, post.productWords)) return false;
      return true;
    });
  const out = keep.join(" ").slice(0, 240).trim();
  return out.length >= 8 ? out : null;
}

const formatsOf = (platforms: readonly PlatformId[]): Format[] => planFormats(platforms.map((p) => registry.manifest(p)));
const PREFERRED: Format[] = ["image", "carousel", "reel", "story", "video", "text"];

/** A format every platform takes ((LI1) an opt-in one that can't is left out of the post later): the AI's when it fits,
 *  else `fallback` when it fits, else the first that does. */
export function fitFormat(asked: string, platforms: readonly PlatformId[], fallback?: Format): Format {
  const ok = formatsOf(platforms);
  const want = asked.trim().toLowerCase() as Format;
  if (ok.includes(want)) return want;
  // (LI1) a Reel only for platforms without Reels is an ordinary video
  if (want === "reel" && ok.includes("video")) return "video";
  if (fallback && ok.includes(fallback)) return fallback;
  return PREFERRED.find((x) => ok.includes(x)) ?? ok[0] ?? "image";
}

/** A topic or title the planner may make: short, no offer nobody set (with offers set, only one of them), no other
 *  season, no far-away holiday; (BT1) for software also no shop's words and no free trial it doesn't have. */
export function topicOk(t: string, f: Pick<StrategyFacts, "offers" | "today" | "seasons" | "products" | "holidays" | "farHolidays" | "software">, ctx: { offers?: string[]; giveaway?: Giveaway | null } = {}): boolean {
  if (t.length < 3) return false;
  const offers = ctx.offers ?? f.offers.map((o) => o.text);
  const software = f.software ?? null;
  const planOk = offers.length ? offers.some((o) => plannable(t, { offers: o, giveaway: ctx.giveaway ?? null, software }) && (ctx.giveaway ? true : offerIdeaFits(t, o, software))) : plannable(t, { offers: "", giveaway: ctx.giveaway ?? null, software });
  if (!planOk) return false;
  if (offSeason(t, f.today, f.seasons, f.products.map((p) => p.name))) return false;
  return !farHoliday(t, f.holidays.map((h) => h.name), f.farHolidays);
}

const clip = (t: string, n: number) => t.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").slice(0, n).trim();

/** (A5 re-test) A reason with what code must add (a moved post, a starting-guess time), at most `max` characters: the
 *  main reason is cut at a sentence end to make room; an addition that still doesn't fit is left out. */
export function joinWhy(main: string, extras: (string | null | undefined)[], max = 300): string {
  const add = extras.filter((x): x is string => !!x && !!x.trim());
  let out = main.trim();
  for (const x of add) {
    if (out.length + 1 + x.length <= max) {
      out = `${out} ${x}`;
      continue;
    }
    const room = max - 1 - x.length;
    const cut = out.split(/(?<=[.!?])\s+/).reduce((acc, sentence) => (acc.length + (acc ? 1 : 0) + sentence.length <= room ? (acc ? `${acc} ${sentence}` : sentence) : acc), "");
    if (cut.length >= 8) out = `${cut} ${x}`;
  }
  return out.slice(0, max);
}

/** The words a title or reason may take a product's colour from: those of the products it names or links. */
function productWordsFor(text: string, linked: StrategyFacts["products"][number] | null, all: StrategyFacts["products"]): string | undefined {
  const named = all.filter((p) => p.name && text.toLowerCase().includes(p.name.toLowerCase()));
  const list = [...(linked ? [linked] : []), ...named];
  return list.length ? list.map((p) => p.words ?? p.name).join(" · ") : undefined;
}

type WeekCandidate = { day: number; holiday: boolean; topic: string; platforms: PlatformId[]; product: StrategyFacts["products"][number] | null; pillar: string; format: Format; why: string; basis: string[] };

/** The week plan as idea posts, decided by code (exported for the tests). (A5 re-test) Posts spread over the week: a
 *  day gets a second new post only when every other day with room has one (a post about a holiday keeps its day);
 *  pillars take the registry's names; a title may not rename a product's colour. */
export function toWeekPlan(a: WeekAnswer, f: WeekFacts): IdeaSpec[] {
  const products = f.products.slice(0, 16);
  const mixNames = f.mix.map((m) => m.pillar);
  const seen = new Set(f.existing.map((e) => e.title.toLowerCase()));
  // 1. What the AI proposed that passes code's checks (the day still has to exist and have room).
  const cands: WeekCandidate[] = [];
  for (const x of a.slots) {
    const n = Number(x.day.trim().toUpperCase().replace(/^D/, "")) - 1;
    const day = f.days[n];
    if (!day || day.room <= 0) continue;
    const asked = x.platforms.map((p) => p.trim().toLowerCase()).filter((p): p is PlatformId => f.platforms.includes(p as PlatformId));
    const platforms = asked.length ? [...new Set(asked)] : f.platforms;
    const topic = clip(x.topic, 100);
    if (!topicOk(topic, f) || seen.has(topic.toLowerCase())) continue;
    const pn = Number(x.product.trim().toUpperCase().replace(/^P/, "")) - 1;
    const pillar = normalizePillar(x.pillar, mixNames, f.businessType);
    let product = x.product.trim() && products[pn] ? products[pn] : null;
    let why = x.why;
    // (A6 fix) A tips, behind-the-scenes or customer post links a product only when its topic is about it (no wool
    // beanie on a hair-care tips post); a reason that speaks of the dropped product goes too (code's reason stands in).
    if (product && !productFitsTopic(topic, pillar, product, f.businessType)) {
      if (why.toLowerCase().includes(product.name.toLowerCase())) why = "";
      product = null;
    }
    // (BT1) Software has no colour a title could get wrong.
    const words = f.software ? undefined : productWordsFor(topic, product, products);
    if (words != null && foreignColorWord(topic, words)) continue;
    seen.add(topic.toLowerCase());
    cands.push({ day: n, holiday: x.basis.some((b) => /^H\d+$/i.test(b.trim())), topic, platforms, product, pillar, format: fitFormat(x.format, platforms), why, basis: x.basis });
  }
  // 2. Days: spread over the week (existing posts count).
  const count = f.days.map((d) => f.existing.filter((e) => e.date === d.date).length);
  const room = f.days.map((d) => d.room);
  const taken = new Map<string, number[]>();
  for (const e of f.existing) taken.set(e.date, [...(taken.get(e.date) ?? []), e.hour]);
  const out: IdeaSpec[] = [];
  const nearestEmpty = (from: number) => {
    let best = -1;
    for (let i = 0; i < f.days.length; i++) if (room[i] > 0 && count[i] === 0 && (best < 0 || Math.abs(i - from) < Math.abs(best - from))) best = i;
    return best;
  };
  for (const c of cands) {
    if (out.length >= f.maxNew) break;
    let n = c.day;
    if (room[n] <= 0 || (count[n] > 0 && !c.holiday)) {
      const e = nearestEmpty(n);
      if (e >= 0) n = e;
      else if (room[n] <= 0) {
        // Every day has a post: the least full day with room, nearest first.
        let best = -1;
        for (let i = 0; i < f.days.length; i++) if (room[i] > 0 && (best < 0 || count[i] < count[best] || (count[i] === count[best] && Math.abs(i - c.day) < Math.abs(best - c.day)))) best = i;
        if (best < 0) break;
        n = best;
      }
    }
    const day = f.days[n];
    const grid = combinedGrid(Object.fromEntries(c.platforms.map((p) => [p, f.grids[p]]).filter(([, g]) => g)) as Partial<Record<PlatformId, number[][]>>) ?? combinedGrid(f.grids as Partial<Record<PlatformId, number[][]>>);
    // Today: only hours still ahead count as free.
    const past = day.date === f.nowWall.slice(0, 10) ? Array.from({ length: Number(f.nowWall.slice(11, 13)) + 1 }, (_, h) => h) : [];
    const hour = bestFreeHour(grid, day.date, [...(taken.get(day.date) ?? []), ...past], f.avoid ?? []);
    const at = `${day.date}T${pad(hour)}:00`;
    if (at <= f.nowWall) continue;
    // An offer topic joins the campaign whose offer it uses, so the writer gets that offer's facts.
    const offer = announcesOffer(c.topic, f.software) ? offerForIdea(c.topic, f.offers, f.software) : null;
    const ev = evidenceText(f, c.basis, c.product ? [c.product.name] : []);
    const why = joinWhy(cleanWhy(c.why, f, ev, { format: c.format, productWords: productWordsFor(c.why, c.product, products) }) ?? weekWhy(c.pillar, c.product?.name ?? null, c.product?.stock), [f.timeNote]);
    out.push({ title: c.topic, at, productId: c.product?.id ?? null, format: c.format, platforms: c.platforms, pillar: c.pillar, ...(offer ? { campaignId: offer.campaignId } : {}), plan: { why, by: "ai" } });
    room[n]--;
    count[n]++;
    taken.set(day.date, [...(taken.get(day.date) ?? []), hour]);
  }
  return out;
}

/** A campaign's slots with what the AI made of them, decided by code (exported for the tests). A slot the AI left out
 *  or whose answer doesn't pass keeps the rule planner's version. (A5 re-test) Products: in-season ones first and in
 *  turn (a product is used again only when every in-season one has its turn); an out-of-season pick of the owner's at
 *  most once, on a showcase. Titles keep the product's own colour, reasons the slot's format and code's notes. */
export function toCampaignPlan(a: CampaignAnswer, f: CampaignFacts): ProposedPost[] {
  const products = f.products.slice(0, 16);
  const inSeason = products.filter((p) => !p.offSeason);
  const pool = inSeason.length ? inSeason : products;
  const uses = new Map<string, number>();
  let offUsed = 0;
  // A title may use the campaign's own name and goal (the quality gate reads them the same way), never another offer.
  const own = `${f.campaign.name} · ${f.campaign.goal}`;
  const offers = f.campaign.offer ? [f.campaign.offer] : (f.software ? announcesOffer(own, f.software) : offerBacked({ offers: own })) ? [own] : [];
  const done = new Set<number>();
  const byIndex = new Map<number, ProposedPost>();
  const answers = [...a.slots].map((x) => ({ x, i: Number(x.slot.trim().toUpperCase().replace(/^S/, "")) - 1 })).sort((p, q) => p.i - q.i);
  for (const { x, i } of answers) {
    const base = f.slots[i];
    if (!base || done.has(i)) continue;
    done.add(i);
    let title = clip(x.title, 120);
    // The campaign's own name is a name ("Summer sale" may say summer), like a product's.
    if (!topicOk(title, { ...f, products: [...f.products, { id: "", name: f.campaign.name, category: "" }] }, { offers, giveaway: f.campaign.giveaway })) continue;
    // (A6 fix) The title must fit the step's role (no "Thank you" on a Last chance): else the rule plan's slot stays.
    if (!titleFitsStep(title, base.step, f.campaign.name)) continue;
    const pn = Number(x.product.trim().toUpperCase().replace(/^P/, "")) - 1;
    let product = x.product.trim() && products[pn] ? products[pn] : null;
    let why = x.why;
    if (product) {
      const least = Math.min(...pool.map((p) => uses.get(p.id) ?? 0));
      // Balanced: a product may lead the least-used one by two uses at most (so the AI's title about it rarely has to
      // change); an out-of-season pick only once, on a showcase, after every in-season product had a turn.
      const fits = product.offSeason && inSeason.length ? base.step === "Showcase" && offUsed === 0 && least > 0 : (uses.get(product.id) ?? 0) <= least + 1;
      if (!fits) {
        const swap = pool.find((p) => (uses.get(p.id) ?? 0) === least) ?? pool[0];
        const re = new RegExp(product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
        title = title.replace(re, swap.name);
        // A reason that speaks of the old pick without its full name ("features the dress") can't be fixed by a
        // swap: code's reason stands in.
        why = why.search(re) >= 0 ? why.replace(re, swap.name) : "";
        product = swap;
      }
      uses.set(product.id, (uses.get(product.id) ?? 0) + 1);
      if (product.offSeason && inSeason.length) offUsed++;
    }
    const words = f.software ? undefined : productWordsFor(title, product, products);
    if (words != null && foreignColorWord(title, words)) continue;
    const format = fitFormat(x.format, f.campaign.platforms, base.format);
    const ev = evidenceText(f, x.basis, [f.campaign.name, f.campaign.goal, f.campaign.offer ?? "", f.fmtDate(f.campaign.start), f.fmtDate(f.campaign.end), ...(product ? [product.name] : [])]);
    const cleaned = cleanWhy(why, { ...f, offers: offers.map((o) => ({ text: o, campaignId: f.campaign.id ?? "" })) }, ev, { format, productWords: productWordsFor(why, product, products) });
    // The rule planner's reason already carries code's note; the AI's gets it added.
    // A showcase's rule reason names the rule planner's product: when the AI's product differs, it is made again for it.
    const sameProduct = (product?.id ?? null) === (base.productId ?? null);
    const ruleWhy = base.why && (sameProduct || base.step !== "Showcase") ? base.why : joinWhy(stepWhy(base.step, f.campaign.name, base.step === "Showcase" ? (product?.name ?? null) : null), [f.slotNotes?.[i], f.timeNote]);
    const reason = cleaned ? joinWhy(cleaned, [f.slotNotes?.[i], f.timeNote]) : ruleWhy;
    byIndex.set(i, { ...base, productId: product?.id ?? base.productId, title, format, why: reason, by: "ai", fallback: null });
  }
  return f.slots.map((s, i) => byIndex.get(i) ?? s);
}

/* ---------- the calls ---------- */

/** Plans the week. Throws AiError (a cap before the call, a failure after the runner's retries). */
export async function planWeekAi(rt: Runner, ref: CallRef, f: WeekFacts, brain: string, opts: { signal?: AbortSignal } = {}): Promise<PlanResult<IdeaSpec[]>> {
  const c = common(f, f.products);
  const res = await callLlm(rt, ref, {
    task: "plan.week",
    promptVersion: strategyPromptVersion(!!f.software),
    model: "research",
    effort: "low",
    system: strategySystem(!!f.software),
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
    promptVersion: strategyPromptVersion(!!f.software),
    model: "research",
    effort: "low",
    system: strategySystem(!!f.software),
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
            ...(f.software && TYPE_ABOUT[f.campaign.type as CampaignType] ? { about: TYPE_ABOUT[f.campaign.type as CampaignType] } : {}),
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

/** Whether a request is for a business that sells software (its input says so). */
const forSoftware = (t: string) => /^Free trial: /m.test(t);

/** Deterministic and built from the input: a post for the first days with room (one on the first product, citing the
 *  first finding), plus what code must refuse: an offer nobody set, a summer topic (dropped outside summer), a reason
 *  with a figure from nowhere (that sentence goes), a day that doesn't exist and a platform that isn't allowed. (BT1)
 *  For software: its own kinds of posts, plus a shop's topic and a shop's reason, which code must refuse. */
export function fakeWeekAnswer(req: LlmRequest<unknown>): WeekAnswer {
  const t = textOf(req);
  const days = [...t.matchAll(/^- (D\d+): [^\n]*room for (\d+)/gm)].map((m) => m[1]);
  const products = ids(t, "P");
  const findings = ids(t, "F");
  const platform = t.match(/^Platforms and the formats each takes:\n- (\S+) /m)?.[1] ?? "";
  const slots: WeekAnswer["slots"] = [];
  const pick = (i: number) => days[i % Math.max(1, days.length)] ?? "D1";
  if (days.length && forSoftware(t)) {
    const all = (day: number, pillar: string, format: string, topic: string, product: string, why: string, basis: string[] = []) => slots.push({ day: pick(day), platforms: [], pillar, format, topic, product, why, basis });
    all(0, "Feature spotlight", "image", "The whole week on one board", products[0] ?? "", findings.length ? "This week's research says people look for one place for their plans." : "Shows what people get.", findings.slice(0, 1));
    all(1, "Product", "image", "Back in stock this week", products[0] ?? "", "New arrivals bring people in.");
    all(2, "How-to", "carousel", "How to plan a week in ten minutes", products[1] ?? products[0] ?? "", "Free delivery makes people buy. A how-to helps people start.");
    all(3, "Tips", "image", "One habit that saves your Monday", "", "A tip keeps the mix going.");
    if (days.length > 4) all(4, "Behind the scenes", "image", "How we choose what to build next", "", "Shows the people behind the software.");
    if (days.length > 5) all(5, "Comparison", "carousel", "Scattered notes or one shared plan", products[0] ?? "", "Shows the old way next to the new way.");
  } else if (days.length) {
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
  const software = forSoftware(t);
  const title: Record<string, string> = software ? { Teaser: "A first look at what's coming", Launch: "Here it is: see what it does", Showcase: "One thing you can do with it today", Reminder: "Have you seen it yet?", "Last chance": "Last day today" } : { Teaser: "A first look at what's coming", Launch: "It starts today", Showcase: "The piece to see this week", Reminder: "Still on: come and see", "Last chance": "Last day today" };
  return {
    slots: slots.map((s, i) => ({
      slot: s.ref,
      product: products[i % Math.max(1, products.length)] ?? "",
      format: "carousel",
      title: i === 1 && slots.length > 2 ? (software ? "Free delivery on every order" : "Free gift with every order") : (title[s.step] ?? "A post for the campaign"),
      why: s.step === "Showcase" && findings.length ? "Research this week points to showing the product up close." : `The ${s.step.toLowerCase()} post of the campaign.`,
      basis: s.step === "Showcase" ? findings.slice(0, 1) : [],
    })),
  };
}
