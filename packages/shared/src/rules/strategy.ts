/* Planning rules shared by the strategy agent (A5, specs/ai/architecture.md §19), the rule-based planner (the fallback
   and the mock) and the API: how a planned post records why it was planned, how a campaign's steps line up with its
   dates, and the posting limits. Pure: the API, the worker, the mock and the tests share it. Code decides dates, times
   and limits; the AI only proposes what each slot is about and why. */
import type { SequenceStep } from "../types";
import { addDays } from "./region";
import { allLanguageFacts } from "../markets/language-facts";
import { businessKind } from "./business-kind";
import { wordHit } from "./facts";

/** Who planned a post: the strategy agent, or the rule planner (the AI is off, over budget or failing; and the mock). */
export type PlanBy = "ai" | "rules";
/** Why the rule planner stood in for the AI. */
export type PlanFallback = "off" | "cap" | "failed";
/** How a planned post was made: the "why" shown with it, who planned it and, for the rule planner, why it stood in. */
/** (A9) The week's one small experiment, chosen by code: a hook style, a time or a format tried on one post, labelled
 *  so nobody mistakes it for what the numbers proved. `what` is the sentence shown ("Trying 12:00 instead of 19:00"). */
export type PlanExperiment = { kind: "hook" | "time" | "format"; what: string; from?: string; to?: string };
export type PostPlan = { why: string; by: PlanBy; fallback?: PlanFallback | null; /** (AWP) Planned by ContentBee automatically (the weekly plan after the research), not by a person's click. */ auto?: boolean; experiment?: PlanExperiment | null; /** (R3) An extra post the trend check suggested: always for approval, never by Autopilot. */ trend?: import("./trend-check").TrendPlan | null; /** (R4) The reach playbook's choices for the post, each with its reason and label. */ playbook?: import("./playbook").PostPlaybook | null };

/** At most this many posts a day in a planned week (posts already there count). */
export const PLAN_MAX_PER_DAY = 2;
/** At most this many new posts the week plan adds. */
export const PLAN_MAX_PER_WEEK = 10;
/** Planned posts go out between these hours (the best-time grid picks the hour inside them). */
export const PLAN_FIRST_HOUR = 8;
export const PLAN_LAST_HOUR = 22;

const WHY_OF: Record<PlanFallback, string> = { off: "the AI is off", cap: "the AI budget is used up", failed: "the AI couldn’t plan it just now" };

/** The notice after a plan the rule planner made in the AI's place. */
export const planFallbackText = (f: PlanFallback) => `Simple plan: ${WHY_OF[f]}, so these posts follow your usual mix and best times.`;

/** (I1 fix round 1) The one note under a plan (the week, a campaign's proposal, the first week): the "Simple plan" text
 *  (and why) only when the AI planned none of the posts; when it planned some and the rule planner filled the rest
 *  (a step it left out), a neutral count ("The AI planned 5 of 6 posts; 1 follows your usual mix."); nothing when the
 *  AI planned every post, or the rule planner planned them without standing in for the AI (the demo). */
export function planNote(items: readonly { by?: PlanBy | null; fallback?: PlanFallback | null }[]): string | null {
  const ai = items.filter((i) => i.by === "ai").length;
  const rest = items.length - ai;
  if (!rest) return null;
  if (!ai) {
    const f = items.find((i) => i.fallback)?.fallback;
    return f ? planFallbackText(f) : null;
  }
  return `The AI planned ${ai} of ${items.length} posts; ${rest} ${rest === 1 ? "follows" : "follow"} your usual mix.`;
}

/** The rule planner's "why" for a post of the week. (A6 fix) "(in stock)" only when the owner set a stock above 0:
 *  stock that was never set is unknown, and ContentBee never claims what it doesn't know. */
export function weekWhy(pillar: string, product: string | null, stock?: number | null): string {
  return product ? `Keeps your weekly mix going: one ${pillar.toLowerCase()} post on a day with room, with the ${product}${stock != null && stock > 0 ? " (in stock)" : ""}.` : `Keeps your weekly mix going: one ${pillar.toLowerCase()} post on a day with room.`;
}

/** The rule planner's "why" for a campaign step. */
export function stepWhy(step: SequenceStep, name: string, product: string | null): string {
  switch (step) {
    case "Teaser":
      return `Builds interest the day before “${name}” starts.`;
    case "Launch":
      return `“${name}” starts on this day.`;
    case "Showcase":
      return product ? `Shows the ${product} while “${name}” runs.` : `Shows what “${name}” is about while it runs.`;
    case "Reminder":
      return `Reminds people that “${name}” is on.`;
    case "Last chance":
      return `The last day of “${name}”.`;
  }
}

const span = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

/** (A5 fix) The date of each step of a campaign, lined up with its dates: the teaser the day before it starts (left out
 *  when that day has passed), the launch on the start date, the last chance on the end date, and the other steps spread
 *  in order between them (on the start or end day too when the campaign is short). `null`: the step is left out.
 *  `today`: nothing goes before it. */
export function alignCampaignDates(steps: readonly SequenceStep[], start: string, end: string, today?: string): (string | null)[] {
  const hasLaunch = steps.includes("Launch");
  const hasLast = steps.includes("Last chance");
  let lo = hasLaunch ? addDays(start, 1) : start;
  let hi = hasLast && end > start ? addDays(end, -1) : end;
  if (lo > hi) {
    lo = start;
    hi = end;
  }
  const middle = steps.map((s, i) => (s === "Teaser" || s === "Launch" || s === "Last chance" ? -1 : i)).filter((i) => i >= 0);
  const days = span(lo, hi);
  return steps.map((s, i) => {
    let d: string;
    if (s === "Teaser") d = addDays(start, -1);
    else if (s === "Launch") d = start;
    else if (s === "Last chance") d = end;
    else {
      const k = middle.indexOf(i);
      const n = middle.length;
      d = addDays(lo, n === 1 ? Math.floor(days / 2) : Math.round((k * days) / (n - 1)));
    }
    return today && d < today ? null : d;
  });
}

/** Whether a planned date fits a step of a campaign (the same rule as `alignCampaignDates`): code refuses a launch
 *  that isn't on the start date, a last chance that isn't on the end date, a teaser after the start, and any other step
 *  outside the campaign. */
export function stepFitsDate(step: SequenceStep, date: string, start: string, end: string): boolean {
  if (step === "Teaser") return date < start && span(date, start) <= 3;
  if (step === "Launch") return date === start;
  if (step === "Last chance") return date === end;
  return date >= start && date <= end;
}

/** (A5 re-test) "1 post", "3 posts": the plural form from Intl.PluralRules in the interface language (`forms` holds
 *  the word per plural category; "other" is required). */
export function countText(n: number, forms: Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }, locale = "en"): string {
  const cat = new Intl.PluralRules(locale).select(n);
  return `${n} ${forms[cat] ?? forms.other}`;
}

/** (A6 fix) Whether a campaign post's title fits its step's role: it may not use another step's phrases or a thanks
 *  ("Thank you" on a Last chance). The campaign's own name is a name and doesn't count. Phrases from the registry. */
const STEP_PHRASE_FITS: Record<"Teaser" | "Launch" | "Last chance" | "thanks", SequenceStep[]> = {
  Teaser: ["Teaser"],
  // A showcase or a reminder may still say the offer is live; a teaser can't yet, and a last chance says it ends.
  Launch: ["Launch", "Showcase", "Reminder"],
  "Last chance": ["Last chance"],
  thanks: [],
};

export function titleFitsStep(title: string, step: SequenceStep, campaignName = ""): boolean {
  let t = title;
  if (campaignName.trim()) t = t.replace(new RegExp(campaignName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"), " ");
  for (const f of allLanguageFacts()) {
    const ph = f.stepPhrases;
    if (!ph) continue;
    for (const [k, list] of Object.entries(ph) as [keyof typeof STEP_PHRASE_FITS, string[] | undefined][]) if (!STEP_PHRASE_FITS[k].includes(step) && list?.length && wordHit(t, list)) return false;
  }
  return true;
}

/** (A6 fix) The "new posts planned" notice (Telegram and in the app), with the plural rules of the interface language
 *  (Intl.PluralRules): one post is "it", several are "they". */
export function plannedText(by: string, count: number, what: string, locale = "en"): string {
  const one = new Intl.PluralRules(locale).select(count) === "one";
  return one
    ? `${by} planned a new post ${what}. It's an idea for now: open it to write it and send it for approval.`
    : `${by} planned ${count} new posts ${what}. They're ideas for now: open them to write and send for approval.`;
}

/** (A6 fix) The toast after Fill empty slots, with the same plural rules. */
export function filledText(count: number, locale = "en"): string {
  if (!count) return "Every slot already has a post";
  const one = new Intl.PluralRules(locale).select(count) === "one";
  return one ? "The AI drafted 1 post. It comes to you for approval." : `The AI drafted ${count} posts. They come to you for approval.`;
}

/** (A5 re-test) The content pillars the planners use, with their names and case (the rule planner's mix, campaign and
 *  offer posts). The research mix may add its own. (BT1) Data of what the business sells. */
export const contentPillars = (businessType?: string): readonly string[] => businessKind(businessType).planner.pillars;

/** (A6 fix) Pillars about a product (its post shows or styles it, or sells it): any promotable product may be linked. */
export const productPillars = (businessType?: string): readonly string[] => businessKind(businessType).planner.productPillars;

/** Content words of a text: letters only, 3+ long, without the registry's common words of any language. */
function contentWords(text: string): string[] {
  const common = new Set(allLanguageFacts().flatMap((f) => f.common));
  return (text.toLocaleLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []).filter((w) => w.length >= 3 && !common.has(w));
}
/** The same word with another ending ("scarf"/"scarves", "wool"/"woollen"): a shared start of 4+ letters that leaves at
 *  most 2 letters of the shorter word. */
const sameWord = (a: string, b: string) => {
  if (a === b) return true;
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n >= 4 && n >= Math.min(a.length, b.length) - 2;
};

/** (A6 fix) Whether a product may be linked to a post: always on a product pillar; on another pillar (tips, behind the
 *  scenes, customers, community…) only when the post's topic is about it (a word of its name or category). A hair-care
 *  tips post isn't about a wool beanie, so it gets no product. Words from any language; common words from the registry. */
export function productFitsTopic(topic: string, pillar: string, product: { name: string; category?: string | null }, businessType?: string): boolean {
  if (productPillars(businessType).some((p) => p.toLocaleLowerCase() === pillar.trim().toLocaleLowerCase())) return true;
  const own = contentWords(`${product.name} ${product.category ?? ""}`);
  return contentWords(topic).some((w) => own.some((o) => sameWord(w, o)));
}

/** (A5 re-test) A pillar as the registry writes it ("styling" → "Styling"; the mix's own names count too); an unknown
 *  one gets a capital first letter. Empty: the first pillar of what the business sells ("Product"). */
export function normalizePillar(raw: string, extra: readonly string[] = [], businessType?: string): string {
  const pillars = contentPillars(businessType);
  const t = raw.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").slice(0, 40).trim();
  if (!t) return pillars[0];
  const known = [...pillars, ...extra];
  const hit = known.find((k) => k.toLocaleLowerCase() === t.toLocaleLowerCase());
  return hit ?? t.charAt(0).toLocaleUpperCase() + t.slice(1);
}
