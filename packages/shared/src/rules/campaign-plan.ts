/* Campaign planning rules: which posts a campaign type gets, and when they go out. Pure functions, used by the
   mock API (and later by the backend's planner) so the "new campaign" drawer and the saved slots always agree. */
import type { Format } from "../platforms/types";
import type { SequenceStep } from "../types";
import { businessKind, withProduct } from "./business-kind";
import { alignCampaignDates, PLAN_MAX_PER_DAY, stepFitsDate, stepWhy, type PlanBy, type PlanFallback } from "./strategy";

/** Every campaign type there is. (BT1) Which of them a business can start is data of what it sells
 *  (fixtures/business-kinds.ts `campaigns.types`; `campaignTypesFor` and `campaignTypeProblem` in business-kind.ts). */
export const CAMPAIGN_TYPES = ["Sale", "New arrivals", "Holiday", "Giveaway", "Restock", "Launch", "New feature", "Free trial", "Discount", "Webinar or event", "Something else"] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];

export const SEQUENCE_STEPS: SequenceStep[] = ["Teaser", "Launch", "Showcase", "Reminder", "Last chance"];

/** The full sequence for a campaign of at least `full` days; shorter campaigns drop middle posts. */
const TEMPLATES: Record<CampaignType, SequenceStep[]> = {
  Sale: ["Teaser", "Launch", "Showcase", "Reminder", "Showcase", "Reminder", "Last chance"],
  "New arrivals": ["Teaser", "Launch", "Showcase", "Showcase", "Showcase", "Reminder"],
  Holiday: ["Teaser", "Showcase", "Showcase", "Reminder", "Last chance"],
  Giveaway: ["Launch", "Reminder", "Reminder", "Last chance"],
  Restock: ["Launch", "Showcase", "Reminder"],
  Launch: ["Teaser", "Launch", "Showcase", "Showcase", "Showcase", "Reminder"],
  "New feature": ["Teaser", "Launch", "Showcase", "Showcase", "Reminder"],
  // No "last chance": a free trial usually has no last day, and ContentBee never makes one up.
  "Free trial": ["Launch", "Showcase", "Showcase", "Reminder"],
  Discount: ["Teaser", "Launch", "Showcase", "Reminder", "Last chance"],
  "Webinar or event": ["Teaser", "Launch", "Reminder", "Reminder", "Last chance"],
  "Something else": ["Teaser", "Launch", "Showcase", "Reminder", "Last chance"],
};

export const TEMPLATE_SUMMARY: Record<CampaignType, string> = Object.fromEntries(
  CAMPAIGN_TYPES.map((t) => [t, [...new Set(TEMPLATES[t])].join(" → ")]),
) as Record<CampaignType, string>;

const FORMAT_FOR: Record<SequenceStep, Format[]> = {
  Teaser: ["story", "image"],
  Launch: ["reel", "carousel"],
  Showcase: ["carousel", "reel", "image"],
  Reminder: ["story", "image"],
  "Last chance": ["story", "image"],
};

/** `showcase` (BT1): the showcase's title for what the business sells ("Look of the day: {product}"). */
const TITLE_FOR: Record<SequenceStep, (name: string, product: string, showcase: string) => string> = {
  Teaser: (n) => `Something new is coming: ${n}`,
  Launch: (n) => `${n} starts today`,
  Showcase: (_, p, showcase) => withProduct(showcase, p),
  Reminder: (n) => `Don’t miss ${n}`,
  "Last chance": (n) => `Last chance: ${n} ends soon`,
};

/** (BT1) Types whose steps read better with their own words: a webinar doesn't start on the campaign's first day, and a
 *  free trial has no first day at all. "{name}" stands for the campaign's name. */
const TYPE_TITLES: Partial<Record<CampaignType, Partial<Record<SequenceStep, string>>>> = {
  Launch: { Launch: "{name} is here" },
  "New feature": { Launch: "New: {name}" },
  "Free trial": { Launch: "Start here: {name}", Reminder: "Have you tried it? {name}" },
  "Webinar or event": { Teaser: "Save the date: {name}", Launch: "Save your seat: {name}", "Last chance": "Last chance to join: {name}" },
};

/** The rule planner's title for a campaign's post: the type's own, else the step's. */
export const stepTitle = (type: CampaignType, step: SequenceStep, name: string, product: string, businessType?: string): string =>
  TYPE_TITLES[type]?.[step]?.replaceAll("{name}", name) ?? TITLE_FOR[step](name, product, businessKind(businessType).campaigns.showcase);

export const daysBetween = (start: string, end: string) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 864e5) + 1;

/** Weekday index 0 = Monday … 6 = Sunday, the order of the best-time grid. */
export const mondayIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

/** The best hour of a day between 08:00 and 22:00 from a best-time grid ([Mon..Sun][0..23]); 20 when there is no data. */
export function bestHour(grid: number[][] | undefined, date: string): number {
  const row = grid?.[mondayIndex(date)];
  if (!row) return 20;
  let best = 20;
  for (let h = 8; h <= 22; h++) if ((row[h] ?? 0) > (row[best] ?? 0)) best = h;
  return best;
}

export type PlanInput = {
  type: CampaignType;
  name: string;
  start: string;
  end: string;
  /** Products in stock, in the owner's order. `offSeason` (A5 re-test): out of season now (in-season ones are preferred). */
  products: { id: string; name: string; offSeason?: boolean }[];
  /** (A5 fix) Today: no post before it (a teaser whose day has passed is left out). */
  today?: string;
  /** (A5 re-test) The posts already on the calendar around the campaign (the limits count them), the campaign's
   *  platforms (two posts may not share an hour on one platform), the wall time now, and how the reason writes a date
   *  and an hour when code moved a post. */
  busy?: BusySlot[];
  platforms?: string[];
  nowWall?: string;
  fmt?: { date: (d: string) => string; time: (h: number) => string };
  /** (A5 re-test) The sentence a reason gets when the times are the starting guess (markets/best-times.ts). */
  timeNote?: string | null;
  /** (BT1) The workspace's business type: what it sells decides how a showcase is titled. Missing = goods. */
  businessType?: string;
};

/** A slot of a campaign's plan. `why` (A5): why this post (the strategy agent's reason, or the rule planner's); `by`:
 *  who planned it; `fallback`: why the rule planner stood in for the AI. */
export type ProposedPost = { step: SequenceStep; date: string; hour: number; productId: string | null; title: string; format: Format; why?: string; by?: PlanBy; fallback?: PlanFallback | null };

/** The type's steps for a campaign of `days` days: shorter campaigns drop middle posts (one post a day). */
export function stepsFor(type: CampaignType, days: number): SequenceStep[] {
  const steps = [...TEMPLATES[type]];
  while (steps.length > days && steps.length > 2) {
    // drop from the middle so the first and last steps stay
    steps.splice(Math.floor(steps.length / 2), 1);
  }
  return steps;
}

/** (A5 re-test) Which product each step shows: the in-season ones in turn (each once before any repeats; showcases
 *  first, so two showcases show two products); a product
 *  that is out of season now (the owner picked it) only when nothing in season is picked, or once on the last of two
 *  or more showcases. */
export function productsForSteps<P extends { id: string; offSeason?: boolean }>(steps: readonly SequenceStep[], products: readonly P[]): (P | null)[] {
  if (!products.length) return steps.map(() => null);
  const inSeason = products.filter((p) => !p.offSeason);
  const pool = inSeason.length ? inSeason : [...products];
  const off = inSeason.length ? products.filter((p) => p.offSeason) : [];
  const showcases = steps.map((s, i) => (s === "Showcase" ? i : -1)).filter((i) => i >= 0);
  const offAt = off.length && showcases.length >= 2 ? showcases[showcases.length - 1] : -1;
  // Showcases (which show their product) take the products in turn first; the other steps carry on the turn.
  let sc = 0;
  let k = showcases.filter((i) => i !== offAt).length;
  return steps.map((s, i) => (i === offAt ? off[0] : s === "Showcase" ? pool[sc++ % pool.length] : pool[k++ % pool.length]));
}

/** The posts a new campaign gets: the type's sequence, trimmed to one post a day, lined up with the dates (A5 fix: the
 *  teaser the day before the start, the launch on the start date, the last chance on the end date, the rest in between)
 *  at each day's best free hour. Each slot says why (the rule planner's reason). (A5 re-test) The posts already planned
 *  count: at most 2 a day and never two at one hour on one platform; a step moves to the next free best time or a day
 *  its date rule allows (and says so), and is left out when nothing fits. */
export function proposeSequence(input: PlanInput, bestTime?: number[][]): ProposedPost[] {
  return proposeSlots(input, bestTime).map((x) => x.post);
}

/** `proposeSequence` with each slot's note about where code put it (the AI's reason keeps it). */
export function proposeSlots(input: PlanInput, bestTime?: number[][]): { post: ProposedPost; note: string }[] {
  const days = Math.max(1, daysBetween(input.start, input.end));
  const steps = stepsFor(input.type, days);
  const dates = alignCampaignDates(steps, input.start, input.end, input.today);
  const picks = productsForSteps(steps, input.products);
  const busy: BusySlot[] = [...(input.busy ?? [])];
  const platforms = input.platforms ?? [];
  const out: { post: ProposedPost; note: string }[] = [];
  steps.forEach((step, i) => {
    const date = dates[i];
    if (!date) return;
    const product = picks[i];
    const formats = FORMAT_FOR[step];
    const at = placeStep(step, date, { start: input.start, end: input.end, today: input.today ?? "", nowWall: input.nowWall, grid: bestTime, busy, platforms });
    if (!at) return;
    busy.push({ date: at.date, hour: at.hour, platforms });
    const note = placeNote(at, input.fmt);
    out.push({ note, post: {
      step,
      date: at.date,
      hour: at.hour,
      productId: product?.id ?? null,
      title: stepTitle(input.type, step, input.name, product?.name ?? input.name, input.businessType),
      format: formats[i % formats.length],
      why: [stepWhy(step, input.name, step === "Showcase" ? (product?.name ?? null) : null), note, input.timeNote].filter(Boolean).join(" "),
      by: "rules",
    } });
  });
  return out;
}

/** Matches a campaign's posts to its sequence slots, in order; posts beyond the sequence are extra slots. */
export function slotsFor<P extends { step: SequenceStep | null; scheduledAt: string }>(sequence: SequenceStep[], posts: P[]) {
  const slots: { step: SequenceStep; post: P | null }[] = sequence.map((step) => ({ step, post: null }));
  const extra: { step: SequenceStep; post: P }[] = [];
  for (const p of [...posts].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))) {
    const s = slots.find((x) => !x.post && x.step === p.step) ?? (!p.step ? slots.find((x) => !x.post) : undefined);
    if (s) s.post = p;
    else extra.push({ step: p.step ?? "Showcase", post: p });
  }
  return [...slots, ...extra];
}

/* ---------- (A5 re-test) the posting limits for campaign posts ---------- */

/** A post already on the calendar: its day, hour and platforms. */
export type BusySlot = { date: string; hour: number; platforms: readonly string[] };

export type Placed = {
  date: string;
  hour: number;
  /** Where the step wanted to be, when code moved it (a full day, or a taken hour). (A6 fix) `why`: what was wrong with
   *  the wanted day: it had `count` posts already ("full"), it is already past or outside the step's dates ("past"),
   *  or every good hour there was taken ("no_hour"). */
  from: { date: string; hour: number; why?: { kind: "full"; count: number } | { kind: "past" } | { kind: "no_hour" } } | null;
  /** A launch or last chance on a day that already had the most posts a day (its date is the campaign's). */
  over: number | null;
};

/** The dates a step may move to, nearest first, within its date rule (`stepFitsDate`): a launch and a last chance
 *  never move; a teaser only earlier (at most 3 days before the start); other steps within the campaign. */
function candidateDates(step: SequenceStep, date: string, start: string, end: string, today: string): string[] {
  if (step === "Launch" || step === "Last chance") return [date];
  const out = [date];
  const span = Math.max(1, daysBetween(start, end) + 3);
  for (let k = 1; k <= span; k++) {
    if (step !== "Teaser") out.push(addDay(date, k));
    out.push(addDay(date, -k));
  }
  return out.filter((d) => d >= today && stepFitsDate(step, d, start, end));
}
const addDay = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** The best hour (08–22) of a day for a post on `platforms` that no other post on one of those platforms takes, best
 *  first by the grid, then nearest the day's best hour. `after`: only hours after it (today). */
export function freeHourFor(grid: number[][] | undefined, date: string, busy: readonly BusySlot[], platforms: readonly string[], after = -1): number | null {
  const best = bestHour(grid, date);
  const row = grid?.[mondayIndex(date)] ?? [];
  const clash = (h: number) => busy.some((b) => b.date === date && b.hour === h && (!platforms.length || !b.platforms.length || b.platforms.some((p) => platforms.includes(p))));
  const hours = Array.from({ length: 15 }, (_, i) => i + 8).filter((h) => h > after && !clash(h));
  return hours.sort((a, b) => (row[b] ?? 0) - (row[a] ?? 0) || Math.abs(a - best) - Math.abs(b - best))[0] ?? null;
}

/** Where a campaign step goes with the posts already planned (`busy`, which the caller extends with each placed post):
 *  its own date at the best free hour when that day has fewer than `PLAN_MAX_PER_DAY` posts and the hour no post on
 *  the same platform takes; else the next allowed best time, or the nearest day its date rule allows. Null: nowhere
 *  fits (the step is left out). A launch or last chance stays on its date (the campaign's own) even on a full day,
 *  with `over` set so the reason can say so. */
export function placeStep(step: SequenceStep, date: string, c: { start: string; end: string; today: string; nowWall?: string; grid?: number[][]; busy: readonly BusySlot[]; platforms: readonly string[] }): Placed | null {
  const want = bestHour(c.grid, date);
  const after = (d: string) => (c.nowWall && d === c.nowWall.slice(0, 10) ? Number(c.nowWall.slice(11, 13)) : -1);
  const count = (d: string) => c.busy.filter((b) => b.date === d).length;
  // Only a taken hour counts as a move of the hour (an hour already past today simply isn't offered).
  const taken = freeHourFor(c.grid, date, c.busy, c.platforms, want - 1) !== want && want > after(date);
  for (const d of candidateDates(step, date, c.start, c.end, c.today)) {
    if (count(d) >= PLAN_MAX_PER_DAY) continue;
    const hour = freeHourFor(c.grid, d, c.busy, c.platforms, after(d));
    if (hour == null) continue;
    if (d === date) return { date: d, hour, from: hour !== want && taken ? { date, hour: want } : null, over: null };
    const n = count(date);
    const allowed = date >= c.today && stepFitsDate(step, date, c.start, c.end);
    const why = !allowed ? ({ kind: "past" } as const) : n >= PLAN_MAX_PER_DAY ? ({ kind: "full", count: n } as const) : ({ kind: "no_hour" } as const);
    return { date: d, hour, from: { date, hour: want, why }, over: null };
  }
  if ((step === "Launch" || step === "Last chance") && date >= c.today) {
    const hour = freeHourFor(c.grid, date, c.busy, c.platforms, after(date));
    if (hour != null) return { date, hour, from: hour !== want && taken ? { date, hour: want } : null, over: count(date) };
  }
  return null;
}

/** What the reason adds when code moved a step or kept it on a full day (empty when it went where it wanted). */
export function placeNote(p: Placed, fmt: { date: (d: string) => string; time: (h: number) => string } = { date: (d) => d, time: (h) => `${String(h).padStart(2, "0")}:00` }): string {
  if (p.over != null) return `${fmt.date(p.date)} already had ${p.over} posts; this step belongs on that day, so move one of the others if you'd rather keep to ${PLAN_MAX_PER_DAY} a day.`;
  if (!p.from) return "";
  if (p.from.date !== p.date) {
    // (A6 fix) The real reason, with the real count (it used to say the limit whatever the day had).
    const w = p.from.why;
    if (w?.kind === "past") return `Moved to ${fmt.date(p.date)} because ${fmt.date(p.from.date)} is already past.`;
    if (w?.kind === "no_hour") return `Moved to ${fmt.date(p.date)} because every good hour on ${fmt.date(p.from.date)} already has a post on the same platform.`;
    const n = w?.kind === "full" ? w.count : PLAN_MAX_PER_DAY;
    return `Moved to ${fmt.date(p.date)} because ${fmt.date(p.from.date)} already has ${n === 1 ? "1 post" : `${n} posts`}.`;
  }
  return `Set for ${fmt.time(p.hour)} because ${fmt.time(p.from.hour)} already has a post on the same platform.`;
}
