/* Fact rules of the quality gate (A3, specs/ai/architecture.md §10.2): code, not the AI, decides whether a caption
   states an offer, a size or a colour the business brain doesn't back.
   - offers: an offer word of the caption's language ("free", "sale", "limited stock"...) or a percentage, unless the
     campaign or the product says there is an offer;
   - giveaways: a giveaway is an offer the owner must set (prize, how to enter, end date; DECISIONS 2026-12-16). A
     giveaway word fails unless the post has one set; when it has, its words ("free", "win", the prize, how to enter)
     pass the offer rule. The planner uses `ideaNeedsOffer` so it never plans an offer or giveaway nobody set;
   - sizes: letter sizes only from the product's sizes (a range "S–XL" allows the sizes in between);
   - colours: a colour word the product's colour, name, tags or description don't back (a tip: a word list can't
     tell "a blue sky" from "the blue dress", so it warns and the AI reviewer looks at the claim);
   - (BT1) a software business (rules/business-kind.ts): shop-only words ("in stock", "delivery", "visit our shop") its
     own facts don't use, and a free trial it doesn't have. Its trial is a fact, not an offer somebody must set; but a
     call to action to start one ("Start your free trial") stands only over a link that opens a trial.
   Words come from the language registry (markets/language-facts.ts); nothing here names a language. Pure, shared by the
   editor, the mock, the API and the AI layer. */
import { allLanguageFacts, COLOR_KEYS, type ColorKey, type CtaAsks, type LanguageFacts, type OrderChannel } from "../markets/language-facts";
import { languages } from "../markets/languages";
import type { Giveaway, LinkKind, Workspace } from "../types";
import { isSoftware, LINK_LABEL } from "./business-kind";
import { instructionHit, instructionsNote, INSTRUCTIONS_LABEL } from "./injection";

/* ---------- digits ---------- */

const digitMaps = new Map<string, Map<string, string>>();
function digitMap(code: string): Map<string, string> {
  let m = digitMaps.get(code);
  if (m) return m;
  m = new Map();
  try {
    const nf = new Intl.NumberFormat(code, { useGrouping: false });
    for (let d = 0; d < 10; d++) {
      const c = nf.format(d);
      if (c !== String(d)) m.set(c, String(d));
    }
  } catch {
    /* an unknown locale writes ASCII digits */
  }
  digitMaps.set(code, m);
  return m;
}

/** Digits of the given languages (and every registry language) as ASCII, so prices and percentages are read the same in
 *  every script. */
export function asciiDigits(text: string, langs: string[] = []): string {
  const codes = new Set([...langs, ...languages.list().map((l) => l.code)]);
  let out = text;
  for (const code of codes) {
    const m = digitMap(code);
    if (!m.size) continue;
    out = out.replace(/\p{Nd}/gu, (c) => m.get(c) ?? c);
  }
  return out;
}

/* ---------- words ---------- */

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Short endings a listed word may take (plurals, gender and case endings) and still count as that word. */
const ENDING = "(?:s|es|e|en|er|em|a|as|o|os|n|ne|nes)?";
/** Nothing of a word before or after (so "sale" doesn't hit "wholesale"; after a hyphen it is part of a compound such as
 *  "cruelty-free", which is not an offer). */
const BEFORE = "(?<![\\p{L}\\p{M}\\p{N}-])";
const AFTER = "(?![\\p{L}\\p{M}\\p{N}])";
/** (BT1 fix) "{w}" in a phrase: up to four words in between. */
const GAP = "(?:\\S+\\s+){0,4}";
/** A listed phrase as a pattern. (BT1) "{n}" is any number, "{w}" up to four words. */
const phraseSrc = (w: string) => w.trim().split(/\s+/).map(esc).join("\\s+").replaceAll("\\{n\\}", "\\p{Nd}{1,3}").replaceAll("\\{w\\}\\s+", GAP);
/** The same with where it may start: at a word, or (BT1 fix, "^") only at the start of the text. */
const phraseAt = (w: string) => (w.startsWith("^") ? `(?<=^[^\\p{L}\\p{N}]*)${phraseSrc(w.slice(1))}` : `${BEFORE}${phraseSrc(w)}`);
const wordRes = new Map<string, RegExp>();
/** A word or phrase as a whole word (letters and marks around it don't count). */
function wordRe(w: string): RegExp {
  let re = wordRes.get(w);
  if (!re) wordRes.set(w, (re = new RegExp(`${phraseAt(w)}${ENDING}${AFTER}`, "iu")));
  return re;
}
/** The first listed word in the text, as written there. */
export function wordHit(text: string, words: string[]): string | null {
  for (const w of words) {
    const m = text.match(wordRe(w));
    if (m) return m[0];
  }
  return null;
}

/** A percentage (an offer sign that is the same in every language). Percent signs of every script. */
export const PERCENT = /\d\s?[%٪﹪％]|[%٪﹪％]\s?\d/u;

/* ---------- sizes ---------- */

const LETTER_SIZE = /(?<![\p{L}\p{N}'’])(?:[2-6]XL|X{0,3}[SL]|XS|M)(?![\p{L}\p{N}'’])/gu;
const SIZE_ORDER = ["XXXS", "XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "4XL", "5XL", "6XL"];
const canonSize = (z: string) => (z === "2XL" ? "XXL" : z === "3XL" ? "XXXL" : z);
/** Letter sizes written in a text ("S", "XL", "2XL"). */
export const sizesIn = (text: string) => [...text.matchAll(LETTER_SIZE)].map((m) => canonSize(m[0]));
/** The product's letter sizes; a range ("S–XL") allows every size in between. */
export function allowedSizes(sizes: string): Set<string> {
  const up = sizes.toUpperCase();
  const out = new Set(sizesIn(up));
  for (const m of up.matchAll(/([0-9X]*[SML]|[2-6]XL)\s*[-–—]\s*([0-9X]*[SML]|[2-6]XL)/g)) {
    const a = SIZE_ORDER.indexOf(canonSize(m[1]));
    const b = SIZE_ORDER.indexOf(canonSize(m[2]));
    if (a >= 0 && b >= a) for (const z of SIZE_ORDER.slice(a, b + 1)) out.add(z);
  }
  return out;
}

/* ---------- colours ---------- */

/** The basic colours a text names, read with every language's colour words (the owner may type them in any). */
export function colorsIn(text: string, lang?: string): Set<ColorKey> {
  const lists = lang ? [languages.facts(lang)].filter((x) => !!x) : allLanguageFacts();
  const out = new Set<ColorKey>();
  for (const f of lists) for (const k of COLOR_KEYS) if (f!.colors[k] && wordHit(text, f!.colors[k]!)) out.add(k);
  return out;
}

/* ---------- the rules ---------- */

/** What backs the facts of one post: where an offer may come from (the campaign's name, goal and step, the product's
 *  description and tags) and the product's sizes and colour words. */
export type FactContext = {
  offers: string;
  product: { sizes: string; colors: string } | null;
  /** The giveaway the owner set on the post (only a complete one counts). */
  giveaway?: Giveaway | null;
  /** (BT1) Set for a software business: what its own words back. */
  software?: SoftwareFacts | null;
  /** (BT1 fix) A software business's post: what its link opens (its plan's `linkKind`); null when nobody said (no plan,
   *  or the link is only the website). The call to action follows it. */
  opens?: LinkKind | null;
};

/** (BT1) The business a post is for: its type (what it sells), its own words and its website (the link of a post whose
 *  plan has none, `postLink`). */
export type BusinessWords = { category: string; name?: string; about?: string; ctas?: readonly string[]; website?: string };
/** The workspace as `BusinessWords`. */
export const businessWords = (w: Pick<Workspace, "category" | "name" | "about" | "website"> & { brand: Pick<Workspace["brand"], "ctas"> }): BusinessWords => ({ category: w.category, name: w.name, about: w.about, ctas: w.brand.ctas, website: w.website });
type ProductWords = { name?: string; category?: string; description?: string; tags?: readonly string[]; names?: Partial<Record<string, string>>; price?: number | null; priceKnown?: boolean; linkKind?: LinkKind | null };

/** (BT1) What a software business's own words back in its posts. `own`: its name, about text, plans and features (and
 *  the campaign): they allow a shop word its software is about ("delivery" for a delivery app). `trial`: a plan's link
 *  opens a free trial, or its own words say it has one; `said`: where a trial's length may come from (its own words and
 *  its calls to action). `free`: a plan costs nothing, or its own words say something is free. */
export type SoftwareFacts = { own: string; said: string; trial: boolean; free: boolean };

/** What a business that sells software may say, or null for one that sells goods. */
export function softwareFacts(business: BusinessWords | null | undefined, products: readonly ProductWords[] = [], campaign?: { name?: string; goal?: string } | null): SoftwareFacts | null {
  if (!business || !isSoftware(business.category)) return null;
  const own = [business.name, business.about, ...products.flatMap((p) => [p.name, ...Object.values(p.names ?? {}), p.category, p.description, ...(p.tags ?? [])]), campaign?.name, campaign?.goal].filter(Boolean).join(" · ");
  const said = asciiDigits([own, ...(business.ctas ?? [])].join(" · "));
  return {
    own,
    said,
    trial: products.some((p) => p.linkKind === "trial") || saysTrial(said),
    free: products.some((p) => p.price === 0 && p.priceKnown !== false) || !!wordHit(without(withoutTrial(said), softwareWords("fine")), softwareWords("free")),
  };
}

/** The context for a post from its product and campaign (any of them may be missing), and (BT1) the business it is for:
 *  for one that sells software the sizes and colours don't count and its free trial is a fact. */
export function factContext(
  product: ({ sizes?: string; color?: string; colorName?: string; name?: string; tags?: string[]; description?: string; names?: Partial<Record<string, string>> } & ProductWords) | null,
  campaign: { name?: string; goal?: string } | null,
  step?: string | null,
  giveaway?: Giveaway | null,
  business?: BusinessWords | null,
): FactContext {
  const software = softwareFacts(business, product ? [product] : [], campaign);
  // Its trial, "free" and "sales team" back no other offer ("20% off" stays unbacked).
  if (software) return { offers: plainSoftwareText([campaign?.name, campaign?.goal, step, product?.description, ...(product?.tags ?? [])].filter(Boolean).join(" · "), { trial: true, free: true }), product: null, giveaway: giveawaySet(giveaway) ? giveaway : null, software, opens: product?.linkKind ?? null };
  const colorText = product ? [product.colorName, product.color && !product.color.startsWith("#") ? product.color : "", product.name, ...Object.values(product.names ?? {}), ...(product.tags ?? []), product.description].filter(Boolean).join(" · ") : "";
  return {
    offers: [campaign?.name, campaign?.goal, step, product?.description, ...(product?.tags ?? [])].filter(Boolean).join(" · "),
    product: product ? { sizes: product.sizes ?? "", colors: colorText } : null,
    giveaway: giveawaySet(giveaway) ? giveaway : null,
  };
}

/* ---------- (BT1) software: free trials and shop-only words ---------- */

const wordResAll = new Map<string, RegExp>();
/** The text without every place a listed word or phrase stands. */
function without(text: string, words: readonly string[]): string {
  let t = text;
  for (const w of words) {
    let re = wordResAll.get(w);
    if (!re) wordResAll.set(w, (re = new RegExp(wordRe(w).source, "giu")));
    t = t.replace(re, " ");
  }
  return t;
}
/** A web address: with "https://", with a path ("plainboard.app/free-trial"), or alone on its line. */
const ADDRESS = /(?:https?:\/\/|www\.)\S+|(?<![\p{L}\p{N}@._-])(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}\/\S*|^[^\S\n]*(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}[^\S\n]*$/gimu;
/** (BT1) The text without its web addresses: what a plan's own link spells ("…/shop", "…/free") is not what the post
 *  says, and it has no language. */
export const withoutAddresses = (text: string): string => text.replace(ADDRESS, " ");

type SoftwareWordKind = "trial" | "free" | "shop" | "visit" | "fine";
const softwareLists = new Map<SoftwareWordKind, string[]>();
/** Every language's words of a kind, the longest first ("back in stock" before "in stock"). */
function softwareWords(k: SoftwareWordKind): string[] {
  let list = softwareLists.get(k);
  if (!list) {
    list = [...new Set(allLanguageFacts().flatMap((f) => f.software?.[k] ?? []))].sort((a, b) => b.length - a.length);
    softwareLists.set(k, list);
  }
  return list;
}

/** Whether a text says there is a trial ("free trial", "14 days free"), in any registry language. */
export const saysTrial = (text: string): boolean => !!wordHit(asciiDigits(text), softwareWords("trial"));

/** The text without its trial phrases. */
export const withoutTrial = (text: string): string => without(asciiDigits(text), softwareWords("trial"));

/** A trial the business never set: trial words when it has none, or a length its own words don't give ("30-day free
 *  trial" when they say 14). Null when everything the text says about a trial is a fact. */
export function trialProblemIn(text: string, sw: SoftwareFacts): string | null {
  const t = asciiDigits(text);
  for (const w of softwareWords("trial")) {
    const hit = wordHit(t, [w]);
    if (!hit) continue;
    if (!sw.trial) return hit;
    const n = w.includes("{n}") ? hit.match(/\d+/)?.[0] : null;
    if (n && !new RegExp(`(?<!\\d)${n}(?!\\d)`).test(sw.said)) return hit;
  }
  return null;
}

/* ---------- (BT1 fix) the call to action follows the link ---------- */

/** The registry's call to action for what a post's link opens, in a caption's language; without a plan's link the
 *  neutral one, to sign up ("" = the language has no words for it). */
export const linkCta = (opens: LinkKind | null | undefined, lang: string): string => languages.facts(lang)?.software?.cta[opens ?? "signup"] ?? "";

const askLists = new Map<keyof CtaAsks, string[]>();
/** Every language's phrases that ask for something (registry `software.asks`). */
function askWords(k: Exclude<keyof CtaAsks, "start">): string[] {
  let list = askLists.get(k);
  if (!list) askLists.set(k, (list = [...new Set(allLanguageFacts().flatMap((f) => f.software?.asks[k] ?? []))].sort((a, b) => b.length - a.length)));
  return list;
}

const trialStarts = new Map<LanguageFacts, RegExp | null>();
/** One language's "start … free trial": a `start` verb up to four words before one of its trial phrases (after a short
 *  article too: "l'essai gratuit"). */
function trialStart(f: LanguageFacts): RegExp | null {
  let re = trialStarts.get(f);
  if (re === undefined) {
    const { asks, trial } = f.software ?? { asks: null, trial: [] };
    // "start for free" doesn't name a trial: `free` holds it
    const free = asks?.free.filter((w) => !w.startsWith("^")) ?? [];
    const named = trial.filter((w) => !wordHit(w, free)).sort((a, b) => b.length - a.length);
    re = asks?.start.length && named.length ? new RegExp(`(?:${asks.start.map(phraseAt).join("|")})\\s+${GAP}(?:\\p{L}{1,4}['’])?(?:${named.map(phraseSrc).join("|")})${ENDING}${AFTER}`, "iu") : null;
    trialStarts.set(f, re);
  }
  return re;
}

/** What a text asks people to do about a free trial ("Start your 14-day free trial", "Try it free"), as written, or null
 *  (registry `software.asks`, every language). Saying that there is one ("Every plan has a free trial") asks nothing.
 *  `free`: something of the business costs nothing, so "start for free" need not mean a trial. */
export function trialAskIn(text: string, sw: Pick<SoftwareFacts, "free"> = { free: false }): string | null {
  for (const sentence of text.split(/\n+/).flatMap((line) => line.split(SENTENCE_END))) {
    const t = without(sentence, softwareWords("fine"));
    let hit = wordHit(t, askWords("trial")) ?? (sw.free ? null : wordHit(t, askWords("free")));
    for (const f of allLanguageFacts()) hit ??= trialStart(f)?.exec(t)?.[0] ?? null;
    if (hit) return hit.replace(/\s+/g, " ");
  }
  return null;
}

/** What a call to action is for: a trial (any trial words), a demo or a sign-up; null when it asks for none of them
 *  ("See how it works"). */
export function ctaAsks(cta: string): LinkKind | null {
  if (saysTrial(cta) || trialAskIn(cta)) return "trial";
  return wordHit(cta, askWords("demo")) ? "demo" : wordHit(cta, askWords("signup")) ? "signup" : null;
}

/** What a software business's text says once its own facts are out of it: the trial it has, "free" when something is
 *  free, and phrases that only look like an offer ("free up your week", "your sales team"). */
const plainSoftwareText = (text: string, sw: Pick<SoftwareFacts, "trial" | "free">) => {
  const t = without(sw.trial ? withoutTrial(text) : asciiDigits(text), softwareWords("fine"));
  return sw.free ? without(t, softwareWords("free")) : t;
};

/** A word only a shop uses (stock, delivery, pickup, orders, "visit our shop") that the business's own words don't back,
 *  or null (registry `software`, every language). A word its own facts use is fine (a delivery app may say "delivery");
 *  an invitation to a shop is fine only when they hold the same phrase. */
export function shopWordIn(text: string, own = ""): string | null {
  const t = without(text, softwareWords("fine"));
  for (const w of softwareWords("shop")) {
    const hit = wordHit(t, [w]);
    if (!hit) continue;
    // the word the phrase is about ("free delivery" → "delivery"): the longest one
    const key = hit.split(/[\s-]+/u).reduce((a, b) => ([...b].length > [...a].length ? b : a), "");
    if (!(own && [...key].length >= 4 && backs(own, key))) return hit;
  }
  for (const w of softwareWords("visit")) {
    const hit = wordHit(t, [w]);
    if (hit && !(own && wordHit(own, [hit]))) return hit;
  }
  return null;
}

/* ---------- giveaways and offer ideas ---------- */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** What is missing from a giveaway before the AI may write it (null = complete). `today` also refuses a past end. */
export function giveawayProblem(g: Partial<Giveaway> | null | undefined, today?: string): string | null {
  if (!g?.prize?.trim()) return "Add the prize.";
  if (!g.howToEnter?.trim()) return "Say how people enter.";
  if (!g.endsOn || !DATE_ONLY.test(g.endsOn)) return "Pick the last day to enter.";
  if (today && g.endsOn < today) return "The last day to enter has passed. Pick a new one.";
  return null;
}
export const giveawaySet = (g: Partial<Giveaway> | null | undefined): g is Giveaway => !giveawayProblem(g);

/** The sentence shown when a giveaway post has no giveaway set (Write it, the planner, Autopilot). */
export const GIVEAWAY_MISSING = "This is a giveaway post. Add the giveaway details first (the prize, how to enter and the last day), then the AI can write it.";

/** A text (an idea's title, a caption) announces a giveaway in any registry language. */
export function isGiveawayText(text: string): boolean {
  return allLanguageFacts().some((f) => !!wordHit(text, f.giveaways));
}

/** A text announces an offer (a discount, a sale, something free, a percentage) in any registry language. */
export function isOfferText(text: string): boolean {
  let t = asciiDigits(text);
  for (const f of allLanguageFacts()) for (const n of f.notOffers) t = t.replace(new RegExp(wordRe(n).source, "giu"), " ");
  return PERCENT.test(t) || allLanguageFacts().some((f) => !!wordHit(t, f.offers));
}

/** (BT1) `isOfferText` for what the business sells: a software business's own free trial isn't an offer; one it doesn't
 *  have is. Without its facts (a shop) nothing changes. */
export const announcesOffer = (text: string, sw?: SoftwareFacts | null): boolean => (sw ? !!trialProblemIn(text, sw) || isOfferText(plainSoftwareText(text, sw)) : isOfferText(text));

/** What backs an idea: `software` (BT1) when the business sells software. */
export type IdeaContext = Pick<FactContext, "offers" | "giveaway" | "software">;

/** What an idea needs that the owner must set first: a giveaway (its details) or an offer (a campaign or product that
 *  sets one). Null when it needs neither or the context backs it. Used by every planner path (rule-based and AI). */
export function ideaNeedsOffer(title: string, ctx: IdeaContext = { offers: "" }): "giveaway" | "offer" | null {
  if (isGiveawayText(title)) return giveawaySet(ctx.giveaway) ? null : "giveaway";
  if (ctx.software && trialProblemIn(title, ctx.software)) return "offer";
  if (announcesOffer(title, ctx.software)) return giveawaySet(ctx.giveaway) || offerBacked(ctx) ? null : "offer";
  return null;
}

/** The planner may make this idea (it doesn't announce an offer or a giveaway nobody set; (BT1) for a software business
 *  it holds no shop-only word either). */
export const plannable = (title: string, ctx?: IdeaContext) => !ideaNeedsOffer(title, ctx) && !(ctx?.software && shopWordIn(title, ctx.software.own));

/** Why an idea can't be added to the plan, in plain words, or null. */
export function ideaOfferProblem(title: string, ctx?: IdeaContext): string | null {
  const need = ideaNeedsOffer(title, ctx);
  if (need === "giveaway") return "This idea is a giveaway. Set it up as a Giveaway campaign with the prize and how to enter first.";
  if (need === "offer" && ctx?.software) return trialProblemIn(title, ctx.software) ? "This idea is about a free trial you haven't set. Say on your plan that its link opens a free trial first." : "This idea is an offer. Set the offer in a campaign or on the plan first.";
  if (need === "offer") return "This idea is an offer. Set the offer in a campaign or on the product first.";
  return null;
}

/** Whether the context sets an offer (an offer word of any language, or a percentage). */
export function offerBacked(ctx: Pick<FactContext, "offers">): boolean {
  const t = asciiDigits(ctx.offers);
  return PERCENT.test(t) || allLanguageFacts().some((f) => !!wordHit(t, f.offers));
}

/** A money amount: digits next to a currency sign of any script ("$10", "10 €"). */
const AMOUNT = /\p{Sc}\s?\d|\d\s?\p{Sc}/u;

/** (A5 fix) Whether a text sets an offer with a value: a percentage ("20% off coats"), an offer that carries its own value
 *  ("free shipping", "buy one get one", "2x1"; registry `valueOffers`), or an amount with an offer word ("$10 off" with
 *  "deal"…). An offer word alone ("Holiday Sale", "deals") is not: research and the planner count only explicit offers. */
export function explicitOffer(text: string): boolean {
  let t = asciiDigits(text);
  for (const f of allLanguageFacts()) for (const n of f.notOffers) t = t.replace(new RegExp(wordRe(n).source, "giu"), " ");
  if (PERCENT.test(t)) return true;
  if (allLanguageFacts().some((f) => !!wordHit(t, f.valueOffers))) return true;
  return AMOUNT.test(t) && allLanguageFacts().some((f) => !!wordHit(t, f.offers));
}

/** (A5 fix) The first word for the business's customers or audience in a text ("customers", "shoppers"…; registry
 *  `audience`), or null: research may only say how they behave with evidence. */
export const audienceWord = (text: string): string | null => {
  for (const f of allLanguageFacts()) {
    const hit = wordHit(text, f.audience);
    if (hit) return hit;
  }
  return null;
};

/** (A5 re-test) What a sentence says about people (customers, people in general, or a device they use) that the
 *  evidence doesn't back: the first device or motive word ("phones", "because", "shop", "after work"; registry
 *  `devices` / `motives`, every language) that the evidence text doesn't hold, or null. Own results measure when posts
 *  reach people, never why, how or on what device: "Your customers shop on their phones in the evening" is not backed
 *  by "posts at 20:00 reach more people". A sentence about nobody passes. */
export function unbackedPeopleClaim(sentence: string, evidence: string): string | null {
  const all = allLanguageFacts();
  const aboutPeople = all.some((f) => !!wordHit(sentence, f.audience) || !!wordHit(sentence, f.people) || !!wordHit(sentence, f.devices));
  if (!aboutPeople) return null;
  for (const f of all)
    for (const w of [...f.devices, ...f.motives]) {
      const hit = wordHit(sentence, [w]);
      if (hit && !wordHit(evidence, [w])) return hit;
    }
  return null;
}

/** (A5 re-test) A post format a text names that isn't `format` (registry `formats`, every language), or null. A video
 *  word fits a reel or a story too, and a photo word a carousel; a sentence that also names the post's own format (a
 *  comparison) passes. */
export function otherFormatIn(text: string, format: string): string | null {
  const fits = (k: string) => k === format || (k === "video" && (format === "reel" || format === "story")) || (k === "image" && format === "carousel");
  let own = false;
  let other: string | null = null;
  for (const f of allLanguageFacts())
    for (const [k, words] of Object.entries(f.formats)) {
      const hit = words && wordHit(text, words);
      if (!hit) continue;
      if (fits(k)) own = true;
      else other ??= hit;
    }
  return own ? null : other;
}

/** (A5 re-test) A colour word in a text (any language's colour words) that the product's own words (name, colour
 *  name, tags, description) don't use, or null: a plan may not rename a product's colour ("Ochre" for a mustard
 *  scarf). */
export function foreignColorWord(text: string, productWords: string): string | null {
  for (const f of allLanguageFacts())
    for (const k of COLOR_KEYS)
      for (const w of f.colors[k] ?? []) {
        const hit = wordHit(text, [w]);
        if (hit && !wordHit(productWords, [w])) return hit;
      }
  return null;
}

/** `shop` (BT1): a shop-only word in a software business's post; `trial`: the unbacked offer is a free trial; `cta` (BT1
 *  fix): the post asks people to start a trial and its link doesn't open one. */
export type FactProblem = { kind: "offer" | "size" | "color" | "shop" | "cta"; text: string; giveaway?: boolean; trial?: boolean };

/** What one caption (in `lang`) says that the context doesn't back. */
export function factProblems(caption: string, lang: string, ctx: FactContext): FactProblem[] {
  const out: FactProblem[] = [];
  // (BT1) code puts the plan's link under a software business's caption: it isn't read as words
  const text = ctx.software ? withoutAddresses(caption) : caption;
  const f = languages.facts(lang);
  const give = ctx.giveaway && giveawaySet(ctx.giveaway) ? ctx.giveaway : null;
  // A giveaway word: only a giveaway the owner set backs it.
  const gHit = !give && f ? wordHit(text, f.giveaways) : null;
  if (gHit) out.push({ kind: "offer", text: gHit, giveaway: true });
  // (BT1) A trial nobody set, whatever other offer the campaign has.
  const sw = ctx.software ?? null;
  const trial = !gHit && sw ? trialProblemIn(asciiDigits(text, [lang]), sw) : null;
  if (trial) out.push({ kind: "offer", text: trial, trial: true });
  if (!gHit && !trial && !offerBacked(ctx)) {
    let t = asciiDigits(text, [lang]);
    if (sw) t = plainSoftwareText(t, sw);
    for (const n of f?.notOffers ?? []) t = t.replace(new RegExp(wordRe(n).source, "giu"), " ");
    // With a giveaway set, its own words and details are facts: "free", "win", the prize, how to enter.
    if (give) {
      for (const w of [give.prize, give.howToEnter].map((x) => x.trim()).filter(Boolean)) t = t.split(new RegExp(esc(w), "giu")).join(" ");
      for (const w of [...(f?.giveaways ?? []), ...(f?.giveawayOk ?? [])]) t = t.replace(new RegExp(wordRe(w).source, "giu"), " ");
    }
    const pct = t.match(/\d+\s?[%٪﹪％]|[%٪﹪％]\s?\d+/u);
    const hit = pct?.[0] ?? (f ? wordHit(t, f.offers) : null);
    if (hit) out.push({ kind: "offer", text: hit });
  }
  const shop = sw ? shopWordIn(text, sw.own) : null;
  if (shop) out.push({ kind: "shop", text: shop });
  // (BT1 fix) A trial to start only over a link that opens one, whether the business has a trial or not.
  const ask = sw && ctx.opens !== undefined && ctx.opens !== "trial" ? trialAskIn(text, sw) : null;
  if (ask) out.push({ kind: "cta", text: ask });
  if (ctx.product) {
    const allowed = allowedSizes(ctx.product.sizes);
    const bad = sizesIn(text).find((z) => !allowed.has(z));
    if (bad) out.push({ kind: "size", text: bad });
    const backed = colorsIn(ctx.product.colors);
    if (backed.size && f) {
      for (const k of COLOR_KEYS) {
        const words = f.colors[k];
        const hit = words && !backed.has(k) ? wordHit(text, words) : null;
        if (hit) {
          out.push({ kind: "color", text: hit });
          break;
        }
      }
    }
  }
  return out;
}

const SENTENCE_END = /(?<=\p{Sentence_Terminal})\s+/u;

/** Removes the sentences that state an unbacked offer (or size, or (BT1) use a shop-only word), keeping the paragraphs. */
export function removeFactSentences(text: string, lang: string, ctx: FactContext, kind: "offer" | "size" | "shop"): string {
  return text
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split(SENTENCE_END)
        .filter((s) => !factProblems(s, lang, ctx).some((x) => x.kind === kind))
        .join(" ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n\n");
}

export type FactCheck = { label: string; status: "pass" | "warn" | "fail"; note?: string; fix?: "offer" | "size" | "shop" | "cta"; fixLabel?: string };

/** (BT1) The gate's line for shop-only words in a software business's post, and its note. */
export const SHOP_WORDS_LABEL = "No shop words";
export const shopWordNote = (hit: string) => `“${hit}” is a shop's word, and you sell software. Remove it, or use the word in the plan's description if that is what your software does.`;
/** (BT1 fix) The gate's line for a call to action that promises a trial the post's link doesn't open, and its note
 *  (`opens`: what the link opens, null when nobody said; `use`: the call to action that fits, `linkCta`). */
export const CTA_LABEL = "Call to action fits the link";
export const ctaNote = (hit: string, opens: LinkKind | null, use = "") =>
  `“${hit}”: this post's link ${opens ? `opens the ${LINK_LABEL[opens].toLowerCase()}, not a free trial` : "isn't set to open a free trial"}. Use ${use ? `“${use}”` : "another call to action"}, or set the plan's link to open a free trial.`;

/** The gate's fact checks for one platform version (captions per language). Offers and sizes fail (with a one-tap fix
 *  that removes the sentence); a colour the product doesn't back is a warning. */
export function factChecks(captions: Record<string, string>, ctx: FactContext): FactCheck[] {
  const found = Object.entries(captions).flatMap(([lang, t]) => (t?.trim() ? factProblems(t, lang, ctx).map((p) => ({ ...p, lang })) : []));
  const out: FactCheck[] = [];
  const offer = found.find((p) => p.kind === "offer");
  out.push(
    offer
      ? {
          label: "Only offers you set",
          status: "fail",
          note: offer.giveaway ? `“${offer.text}”: this post has no giveaway set. Add the giveaway details (prize, how to enter, last day), or remove it.`
            : offer.trial ? (ctx.software?.trial ? `“${offer.text}”: your plan doesn't give that trial length. Remove it, or say how long the trial is in the plan's description.` : `“${offer.text}”: this plan has no free trial set. Remove it, or set the plan's link to open a free trial.`)
              : `“${offer.text}” isn't an offer in your ${ctx.software ? "plan" : "product"} or campaign. Remove it, or add the offer to the campaign first.`,
          fix: "offer",
          fixLabel: "Remove it",
        }
      : { label: "Only offers you set", status: "pass" },
  );
  if (ctx.software) {
    const shop = found.find((p) => p.kind === "shop");
    out.push(shop ? { label: SHOP_WORDS_LABEL, status: "fail", note: shopWordNote(shop.text), fix: "shop", fixLabel: "Remove it" } : { label: SHOP_WORDS_LABEL, status: "pass" });
    const cta = found.find((p) => p.kind === "cta");
    if (ctx.opens !== undefined) out.push(cta ? { label: CTA_LABEL, status: "fail", note: ctaNote(cta.text, ctx.opens, linkCta(ctx.opens, cta.lang)), fix: "cta", fixLabel: "Change it" } : { label: CTA_LABEL, status: "pass" });
  }
  if (ctx.product) {
    const size = found.find((p) => p.kind === "size");
    out.push(
      size
        ? { label: "Sizes match the product", status: "fail", note: ctx.product.sizes.trim() ? `Size ${size.text} isn't one of its sizes (${ctx.product.sizes.trim()})` : `Size ${size.text} is mentioned, but the product has no sizes set`, fix: "size", fixLabel: "Remove it" }
        : { label: "Sizes match the product", status: "pass" },
    );
    const color = found.find((p) => p.kind === "color");
    if (color) out.push({ label: "Colours match the product", status: "warn", note: `The caption says “${color.text}”; check it is the product's colour` });
  }
  // (A6 fix) Text that reads like instructions to an AI or a computer: a person must fix it (shown only when found).
  const order = Object.values(captions).map((t) => (t?.trim() ? instructionHit(t) : null)).find(Boolean);
  if (order) out.push({ label: INSTRUCTIONS_LABEL, status: "fail", note: instructionsNote(order) });
  return out;
}

/** A post that announces a giveaway (its title or its campaign's name) but has no giveaway set: the AI doesn't write it
 *  (it could never pass the offer rule); the owner adds the details first. */
export const needsGiveawayDetails = (p: { title: string; campaignName?: string | null; giveaway?: Partial<Giveaway> | null }) =>
  isGiveawayText([p.title, p.campaignName ?? ""].join(" · ")) && !giveawaySet(p.giveaway);

/* ---------- (A8 fix) a video's words: invented ways to order, purposes and occasions ---------- */

/** What backs a video's words: the business's real order channels, the owner's own calls to action and the facts
 *  (the product's words, the post's brief or campaign). */
export type StoryBacking = { channels: ReadonlySet<OrderChannel>; ownCtas: readonly string[]; facts: string };

export type StoryProblem = { kind: "cta" | "purpose" | "occasion" | "photo"; hit: string; channel?: OrderChannel };

/** The ways to order a business has: a website (its link too), orders by message, a shop (opening hours, or a way to
 *  buy that names a visit or a pickup, in any language of the registry). */
export function orderChannels(b: { website?: string | null; ordersByInbox?: boolean; hours?: string | null; delivery?: readonly string[] }): Set<OrderChannel> {
  const out = new Set<OrderChannel>();
  if (b.website?.trim()) {
    out.add("website");
    out.add("link");
  }
  if (b.ordersByInbox) out.add("message");
  const store = allLanguageFacts().flatMap((f) => f.ctaChannels?.store ?? []);
  if (b.hours?.trim() || (b.delivery ?? []).some((d) => !!wordHit(d, store))) out.add("store");
  return out;
}

/** The ways to order a line names (any language of the registry). */
export function channelsIn(text: string): { channel: OrderChannel; hit: string }[] {
  const out: { channel: OrderChannel; hit: string }[] = [];
  for (const f of allLanguageFacts())
    for (const [ch, words] of Object.entries(f.ctaChannels ?? {}) as [OrderChannel, string[]][]) {
      const hit = wordHit(text, words);
      if (hit && !out.some((o) => o.channel === ch)) out.push({ channel: ch, hit });
    }
  return out;
}

/** What a line of a video's words says that nothing backs, or null: a way to order the business doesn't have (unless
 *  the owner's own calls to action say it), a purpose ("made for", "perfect for") or an occasion ("holiday", "gift")
 *  the facts don't hold. Words come from the language registry; nothing here names a language. */
export function unbackedStoryClaim(line: string, b: StoryBacking): StoryProblem | null {
  const own = b.ownCtas.join("\n");
  for (const c of channelsIn(line)) {
    if (b.channels.has(c.channel)) continue;
    if (own && wordHit(own, [c.hit])) continue;
    return { kind: "cta", hit: c.hit, channel: c.channel };
  }
  for (const f of allLanguageFacts()) {
    const p = wordHit(line, f.madeFor ?? []);
    if (p && !wordHit(b.facts, [p])) return { kind: "purpose", hit: p };
    const o = wordHit(line, f.occasions ?? []);
    if (o && !wordHit(b.facts, [o])) return { kind: "occasion", hit: o };
    const season = wordHit(line, Object.values(f.seasons).flat());
    if (season && !wordHit(b.facts, [season])) return { kind: "occasion", hit: season };
  }
  return null;
}

/** (A8 re-test) A word that describes the product's photo (its backdrop, the surface, the light, the photo itself) and
 *  not the product, or null. Words of the registry (`photoWords`); a word the product's own name has is fine ("Label
 *  Tee"). The video puts the product on another scene, so such words are wrong there and never sell. */
export function photoWordIn(line: string, own = ""): string | null {
  for (const f of allLanguageFacts()) {
    const hit = wordHit(line, f.photoWords ?? []);
    if (hit && !(own && wordHit(own, [hit]))) return hit;
  }
  return null;
}

/** (A8 re-test) A product description without what describes its photo: a clause (between commas) that names the
 *  backdrop, the surface, the light or the photo goes; a sentence that starts with one goes whole. Product photos read
 *  by the AI said "standing on a reflective wet surface", and the video words repeated it. */
export function withoutPhotoWords(text: string): string {
  const sentences = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?。！？])\s+/u).filter(Boolean);
  const kept = sentences.flatMap((sen) => {
    const end = /[.!?。！？]$/u.test(sen) ? sen.slice(-1) : "";
    const parts = (end ? sen.slice(0, -1) : sen).split(/\s*[,;，；]\s*/u);
    // the first clause keeps what comes before its first photo word when that still says something (3 words or more)
    if (photoWordIn(parts[0])) {
      // where the earliest photo word starts
      let at = parts[0].length;
      for (const f of allLanguageFacts()) for (const w of f.photoWords ?? []) {
        const m = wordRe(w).exec(parts[0]);
        if (m && m.index < at) at = m.index;
      }
      const head = parts[0].slice(0, at).trim().split(/\s+/u);
      while (head.length && [...(head.at(-1) ?? "")].length <= 3) head.pop();
      if (head.filter(Boolean).length < 3) return [];
      parts[0] = head.join(" ");
    }
    const rest = parts.filter((x, i) => i === 0 || !photoWordIn(x)).join(", ").replace(/\s+(and|with|y|et|und|e|en)$/iu, "").trim();
    return rest ? [`${rest}${end}`] : [];
  });
  return kept.join(" ");
}

/** The sentence the storyboard's fixes list shows for a problem. */
export function storyProblemText(p: StoryProblem): string {
  if (p.kind === "photo") return `Removed “${p.hit}”: the words describe the photo, not the product.`;
  if (p.kind === "cta") return `Removed “${p.hit}”: the business hasn't set that way to order.`;
  if (p.kind === "purpose") return `Removed “${p.hit}”: the product's facts don't say what it is made for.`;
  return `Removed “${p.hit}”: nothing in the facts names that occasion.`;
}

/* ---------- (A9) visible details, pushy tone, post-idea titles, format words in titles ---------- */

/** Whether `backing` names `hit` (as a word, or by its stem: "striped" backs "stripes"). */
function backs(backing: string, hit: string): boolean {
  if (wordHit(backing, [hit])) return true;
  const stem = hit.toLowerCase().replace(/(?:ing|ed|es|s|e)$/u, "");
  return [...stem].length >= 4 && backing.toLowerCase().includes(stem);
}

/** (A9 follow-up: "Roman numerals" on a watch no fact described) A visible detail (registry `visualDetails`: parts,
 *  patterns, markings, decorations) the text names that the product's own words don't give, or null. `backing` holds
 *  everything that may name details: the product's name, names, category, colour, tags and description (read from its
 *  photo by the AI and kept by the owner), the post's title and brief, and what the person already wrote. */
export function visualDetailIn(text: string, backing: string): string | null {
  for (const f of allLanguageFacts()) {
    for (const w of f.visualDetails ?? []) {
      const hit = wordHit(text, [w]);
      if (hit && !backs(backing, hit)) return hit;
    }
  }
  return null;
}

/** (A9 follow-up: code and AI disagreed on tone) A pushy phrase in the text (registry `pushy`), two or more exclamation
 *  marks in a row, or three or more words in capitals, or null. Words of `own` (the brand's own calls to action, its
 *  names) never count. Code decides the tone line with it; the AI reviewer may only add a tip. */
export function pushyIn(text: string, own = ""): string | null {
  for (const f of allLanguageFacts())
    for (const w of f.pushy ?? []) {
      const hit = wordHit(text, [w]);
      if (hit && !(own && wordHit(own, [hit]))) return hit;
    }
  const bang = text.match(/[!¡！]{2,}/u);
  if (bang) return bang[0];
  const caps = (text.match(/(?<![\p{L}\p{M}])\p{Lu}{3,}(?![\p{L}\p{M}])/gu) ?? []).filter((w) => !(own && own.includes(w)));
  return caps.length >= 3 ? caps.slice(0, 3).join(" ") : null;
}

/** A clock time in a title ("20:00", "8pm", "8.30", "20h00"), with the short word before it ("at", "a las"). */
const CLOCK_SRC = String.raw`(?:(?<![\p{L}\p{N}])\p{L}{1,2}\s+)?(?<![\p{N}])(?:(?:[01]?\d|2[0-3])[:.h][0-5]\d|(?:1[0-2]|0?[1-9])\s?(?:am|pm|a\.m\.|p\.m\.))(?![\p{L}\p{N}])`;

/** The words of a title that say what a post is about: not the language's common words, not idea filler ("post",
 *  "idea", "order"), not digits. */
function contentWords(text: string): string[] {
  const facts = allLanguageFacts();
  const skip = new Set(facts.flatMap((f) => [...f.common, ...(f.ideaFiller ?? [])]).map((w) => w.toLowerCase()));
  return (text.toLowerCase().match(/[\p{L}\p{M}][\p{L}\p{M}'’-]*/gu) ?? []).filter((w) => [...w].length >= 2 && !skip.has(w));
}

/** Tidies what is left after a part was cut out: no double spaces, no dangling short words or punctuation at the ends. */
function tidyTitle(t: string): string {
  let words = t.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const short = (w: string) => [...w.replace(/[^\p{L}\p{M}]/gu, "")].length <= 3 && !/\p{N}/u.test(w);
  const facts = allLanguageFacts();
  const glue = new Set(facts.flatMap((f) => f.common).map((w) => w.toLowerCase()));
  while (words.length && (short(words.at(-1)!) && glue.has(words.at(-1)!.toLowerCase().replace(/[^\p{L}\p{M}']/gu, "")) || /^[\p{P}\p{S}]+$/u.test(words.at(-1)!))) words = words.slice(0, -1);
  while (words.length && (short(words[0]) && glue.has(words[0].toLowerCase()) || /^[\p{P}\p{S}]+$/u.test(words[0]))) words = words.slice(1);
  const out = words.join(" ").replace(/\s+([,.:;!?])/g, "$1").replace(/[\s,:;–—-]+$/u, "").trim();
  return out ? out.charAt(0).toLocaleUpperCase() + out.slice(1) : out;
}

/** Why a title isn't a post idea, or null (A9 follow-up: research ideas titled "Gift post at 20:00" and "DM us to
 *  order"): a time or a call to action is not what a post is about. `cleaned`: the title without them when what is left
 *  still names what the post shows (two words about it), else null. Words come from the registry (`ctaChannels`,
 *  `ctaPhrases`, `ideaFiller`), every language. */
export function ideaTitleCheck(title: string): { problem: "time" | "cta" | "empty" | null; cleaned: string | null } {
  const raw = title.replace(/\s+/g, " ").trim();
  let t = raw;
  let problem: "time" | "cta" | "empty" | null = null;
  if (new RegExp(CLOCK_SRC, "iu").test(t)) {
    t = t.replace(new RegExp(CLOCK_SRC, "giu"), " ");
    problem = "time";
  }
  for (const f of allLanguageFacts()) {
    // (the message and link channels only: "our shop" or "website" also name what a post may show, "Inside our shop")
    const ctas = [...(f.ctaChannels?.message ?? []), ...(f.ctaChannels?.link ?? []), ...(f.ctaPhrases ?? [])].sort((a, b) => b.length - a.length);
    for (let i = 0; i < 4; i++) {
      const hit = wordHit(t, ctas);
      if (!hit) break;
      t = t.replace(hit, " ");
      problem ??= "cta";
    }
  }
  const content = contentWords(t);
  if (!problem) return content.length >= 1 ? { problem: null, cleaned: raw } : { problem: "empty", cleaned: null };
  return { problem, cleaned: content.length >= 2 ? tidyTitle(t) : null };
}

const formatFits = (k: string, format: string) => k === format || (k === "video" && (format === "reel" || format === "story")) || (k === "image" && format === "carousel");

/** (A9 follow-up: "Scarf gift styling reel" became a carousel) A title names only the format the post has: a format word
 *  of another format (registry `formats`, every language) becomes the post's own format word in that language (its
 *  first noun), or goes when the language has none. "Scarf gift styling reel" on a carousel → "Scarf gift styling
 *  carousel". */
export function fitTitleToFormat(title: string, format: string): string {
  let t = title;
  for (let i = 0; i < 4; i++) {
    let changed = false;
    for (const f of allLanguageFacts()) {
      for (const [k, words] of Object.entries(f.formats)) {
        if (!words?.length || formatFits(k, format)) continue;
        const hit = wordHit(t, words);
        if (!hit) continue;
        const own = (f.formats as Record<string, string[] | undefined>)[format]?.[0];
        const nounHit = words.slice(0, 2).some((w) => w.toLowerCase() === hit.toLowerCase().replace(/s$/u, "") || w.toLowerCase() === hit.toLowerCase());
        const rep = own && nounHit ? (hit.charAt(0) === hit.charAt(0).toLocaleUpperCase() && hit.charAt(0) !== hit.charAt(0).toLocaleLowerCase() ? own.charAt(0).toLocaleUpperCase() + own.slice(1) : own) : " ";
        t = t.replace(hit, rep);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return t === title ? title : tidyTitle(t);
}
