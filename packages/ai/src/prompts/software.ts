/* What the prompts say about one post of a business that sells software (BT1, specs/ai/architecture.md §31): what its
   link opens (so the call to action is a sign-up, a trial or a demo: `ctaLine`), how the price's billing period is said
   in each caption language, whether there is a free trial, and the campaign's last day. The rules themselves stand next
   to a shop's in each prompt (`captionSystem(true)` and so on) and are sent under prompt versions of their own, so a
   shop's requests stay as they were, byte for byte. Languages and their words come from the registry. */
import { languages } from "@contentbee/shared/markets/languages";
import { linkCta } from "@contentbee/shared/rules/facts";
import { formatCaptionDate } from "@contentbee/shared/rules/format";
import type { BillingPeriod, LinkKind } from "@contentbee/shared/types";

/** What a post of a software business may say besides its plan's own facts. */
export type SoftwarePost = {
  /** The link code adds under each caption (the plan's own, else the business's website); "" = none. */
  link: string;
  /** What the plan's link opens; null: nobody said, or the link is only the website. */
  linkKind: LinkKind | null;
  billing: BillingPeriod | null;
  /** The business has a free trial, or something of its is free (code's `softwareFacts`). */
  trial: boolean;
  free: boolean;
  /** The plan in the post costs nothing (said in a word, never with an amount). */
  freePlan?: boolean;
  /** The campaign's last day (YYYY-MM-DD): the day of a webinar or an event. Null: no campaign. */
  lastDay?: string | null;
};

const OPENS: Record<LinkKind, string> = { signup: "the sign-up page", trial: "a free trial", demo: "a demo booking" };
/** What a post asks people to do, by what its link opens; and (BT1 fix) what it then never asks for. */
const ASK: Record<LinkKind, string> = { signup: "to sign up", trial: "to start the free trial", demo: "to book a demo" };
const NEVER: Record<LinkKind, string> = { signup: "to start a free trial or to book a demo", trial: "to book a demo", demo: "to start a free trial or to sign up" };
const EVERY: Record<BillingPeriod, string> = { month: "every month", year: "every year" };

/** What the post's link opens, in the prompt's words. */
export const linkOpens = (p: Pick<SoftwarePost, "link" | "linkKind">) => (p.linkKind ? OPENS[p.linkKind] : p.link ? "the business's website" : "nothing yet (no link is set)");
/** The invitation when no call to action of the brand fits. */
export const softwareInvite = (p: Pick<SoftwarePost, "linkKind">) => `invite people ${ASK[p.linkKind ?? "signup"]}`;

/** `"…" in English, "…" in Spanish`: words that code has for each caption language; a language without them is left out. */
const inLanguages = (langs: readonly string[], say: (lang: string) => string) =>
  [...new Set(langs)].flatMap((l) => (say(l) ? [`"${say(l)}" in ${languages.has(l) ? languages.get(l).name : l}`] : [])).join(", ");

/** (BT1 fix) The post's call to action, from what its link opens: what it asks for, as each caption language says it,
 *  and what it never asks for. Without a plan's link it asks for a sign-up. */
export function ctaLine(p: Pick<SoftwarePost, "linkKind">, langs: readonly string[]): string {
  const kind = p.linkKind ?? "signup";
  const said = inLanguages(langs, (l) => linkCta(kind, l));
  return `asks people ${ASK[kind]}${said ? `, like ${said}` : ""}; never ${NEVER[kind]}.`;
}

/** "per month" as a caption language says it, or what it means for a language without the words. */
export function periodWords(billing: BillingPeriod, lang: string): string {
  const per = languages.facts(lang)?.software?.per[billing];
  const name = languages.has(lang) ? languages.get(lang).name : lang;
  return per ? `"${per}" in ${name}` : `${EVERY[billing]}, as ${name} says it`;
}

const dayText = (day: string, langs: readonly string[], country?: string) => inLanguages(langs, (l) => formatCaptionDate(day, l, country));

/** (BT1 fix) A trial the post's link doesn't open is no reason to ask people to start one: the writer is told so. */
const trialLine = (p: SoftwarePost, unbacked: boolean) =>
  p.trial
    ? !unbacked && p.linkKind !== "trial"
      ? "The business has a free trial, but this post's link doesn't open it: never ask people to start or try one, and mention it only when the facts above give it."
      : `The business has a free trial: a fact, not an offer (its length and conditions only when the facts give them).`
    : unbacked
      ? "No free trial is set: any free trial is unbacked."
      : "No free trial is set: never mention one.";
const freeLine = (p: SoftwarePost, unbacked: boolean) =>
  p.free ? "Something is free here: only what the facts call free." : unbacked ? `Nothing${p.trial ? " else" : ""} is free: calling it free is unbacked.` : `Nothing${p.trial ? " else" : ""} is free: never call it free.`;

/** The caption input's lines for a software business, in place of a shop's. */
export function softwareLines(p: SoftwarePost, langs: readonly string[], country?: string): { period: string[]; noPrice: string; noProduct: string; noOffer: string; invite: string; facts: string[] } {
  return {
    noPrice: p.freePlan ? "It is free: say so in a word, and never write an amount." : "No price: never mention a price.",
    period: p.billing ? [`Its billing period, said right after the price: ${langs.map((l) => periodWords(p.billing!, l)).join(", ")}`] : [],
    noProduct: "No plan or feature: a general post for the business. Never mention a price.",
    noOffer: "No offer is set: no discount, sale, percentage, scarcity or limited offer.",
    invite: softwareInvite(p),
    facts: [
      `What the post's link opens: ${linkOpens(p)}.`,
      `The call to action ${ctaLine(p, langs)}`,
      trialLine(p, false),
      freeLine(p, false),
      ...(p.lastDay ? [`The campaign's last day (for a webinar or an event, the day it takes place): ${dayText(p.lastDay, langs, country)}.`] : []),
    ],
  };
}

/** The reviewer's price line for a plan: the amount with its billing period, or that it is free or has none. */
export const softwarePriceLine = (p: SoftwarePost, price: string | null): string =>
  price ? `Price: ${price}${p.billing ? `, paid ${EVERY[p.billing]}` : ""}` : p.freePlan ? "It is free (backed); any amount is unbacked." : "No price is set: any price is unbacked.";

/** The reviewer's facts for a software business's captions. */
export const softwareReviewLines = (p: SoftwarePost, langs: readonly string[], country?: string): string[] => [
  p.link ? `The business's own web address, added under each caption by the system (a fact): ${p.link} (it opens ${linkOpens(p)}).` : "",
  trialLine(p, true),
  freeLine(p, true),
  ...(p.lastDay ? [`The campaign's last day (a fact; for a webinar or an event, the day it takes place): ${dayText(p.lastDay, langs, country)}.`] : []),
].filter(Boolean);
