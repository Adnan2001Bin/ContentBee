/* The text engine's rules (A2, specs/ai/architecture.md §3–§4, §11): what code checks and fixes in every caption the AI
   writes, before anything is saved or shown. The AI suggests, code decides:
   - prices: only the product's own price, in the workspace currency (a wrong amount is replaced; a price when the
     product has none, or an amount in another currency, removes that sentence);
   - offers: no percentage or discount figure (the business brain has no offers yet), that sentence is removed;
   - sizes: letter sizes only from the product's sizes;
   - the brand's banned words are removed; the caption plus hashtags fits the platform's limit (manifest);
   - hashtags: the brand's own first, then the AI's, as many as the manifest advises;
   - (BT1) a software business: a sentence with a shop-only word (stock, delivery, a shop visit) is removed, and the
     plan's own sign-up, trial or demo link is added under the caption by code (never written by the AI). The call to
     action asks for what that link opens (`fitCta`): never a free trial over a sign-up page.
   Also the rule-based stand-ins used when the AI is off, over budget or down (the mock and the fallback).
   Pure functions, shared by the API, the worker and the web (mock). No platform, language or currency is named here:
   they come from the manifests, the language registry and the workspace region. */
import type { PlatformId, PlatformManifest } from "../platforms/types";
import type { BillingPeriod, LinkKind } from "../types";
import { languages } from "../markets/languages";
import { bannedHit, captionLength, findPrices, removeBanned, replacePrices } from "./quality";
import { calmer, rewrite } from "./studio";
import { allowedSizes, announcesOffer, asciiDigits, ctaAsks, linkCta, PERCENT, photoWordIn, shopWordIn, sizesIn, trialAskIn, visualDetailIn, withoutAddresses, wordHit, type FactContext, type SoftwareFacts } from "./facts";
import { allLanguageFacts } from "../markets/language-facts";
import { isSoftware } from "./business-kind";
import type { CapScope } from "./ai";
import { BRAND } from "../brand";

/** One caption the AI offered (code-checked). `text` is what goes in the caption box. */
export type CaptionOption = { text: string; reason: string };
/** The options for one platform version in one caption language; `best` is pre-selected. */
export type CaptionSet = { options: CaptionOption[]; best: number };
/** Why the simple (rule-based) version was used instead of the AI. */
export type AiFallback = "off" | "cap" | "unavailable" | "refused" | "failed";

/** What the text engine left on a post (`posts.ai`): the options per platform and language, and how they were made. */
export type PostAi = {
  /** The `ai_runs` row (null for the mock and the AI-off stand-in). */
  runId: string | null;
  promptVersion: string;
  model: string;
  provider: string;
  /** When it was written (ISO time). */
  at: string;
  fallback: AiFallback | null;
  /** With `fallback: "cap"`: which budget was used up (the day's, the month's, or ContentBee's shared one). */
  capScope?: CapScope | null;
  /** What code changed in the AI's answers (shown to the person, e.g. "A wrong price was corrected"). */
  fixes: string[];
  versions: Partial<Record<PlatformId, { hashtags: string[]; captions: Record<string, CaptionSet> }>>;
};

export type Region = { currency: string; locale: string };

/** The facts code checks a caption against. `price` is the product's known price (null: none may be mentioned). */
export type CaptionFacts = {
  price: number | null;
  region: Region;
  banned: string[];
  /** The product's sizes as the owner typed them ("S, M, L"); "" = no sizes. */
  sizes: string;
  /** Caption languages (their digits are read as numbers too). */
  languages: string[];
  /** (A8 re-test 3) Set for the text agent's captions: a sentence that describes the product's photo (its backdrop,
   *  the surface, the light; registry `photoWords`) instead of the product goes. `own` holds words the person or the
   *  product already use (its names, the title, the brief, the caption being edited): those stay. */
  photo?: { own: string } | null;
  /** (A9) Set for the AI's captions: a sentence naming a visible detail of the product (registry `visualDetails`:
   *  "roman numerals", "stitching", "striped") that `backing` (the product's words, the title, the brief, what the person
   *  wrote) doesn't give goes. */
  visual?: { backing: string } | null;
  /** (BT1) Set for a software business: a sentence with a shop-only word its own words don't use goes; it has no sizes,
   *  and its screens have no photo words to look for. */
  software?: SoftwareFacts | null;
};

/* ---------- digits and sentences ---------- */

export { asciiDigits } from "./facts";

const SENTENCE_END = /(?<=\p{Sentence_Terminal})\s+/u;
const paragraphsOf = (t: string) => t.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
const sentencesOf = (p: string) => p.split(SENTENCE_END).map((s) => s.trim()).filter(Boolean);
const join = (paras: string[][]) => paras.map((s) => s.join(" ")).filter(Boolean).join("\n\n");

/* ---------- money, offers, sizes ---------- */

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Any amount with a currency sign, or with the workspace's currency code. */
const anyMoney = (currency: string) => new RegExp(`\\p{Sc}\\s?\\d|\\d\\s?\\p{Sc}|\\b\\d[\\d.,]*\\s?${esc(currency)}\\b|\\b${esc(currency)}\\s?\\d`, "u");
/** (A8 re-test 3) The fix line when a sentence about the photo was taken out of a caption. */
export const PHOTO_FIX = "A sentence about the photo (its background or surface), not the product, was removed.";
/** (A9) The fix line when a sentence named a detail of the product its facts don't give. */
export const VISUAL_FIX = "A sentence about a detail of the product that its facts don't give was removed.";
/** (BT1) The fix line when a software business's caption used a shop's words. */
export const SHOP_FIX = "A sentence with a shop's words (stock, delivery, a shop visit) was removed: you sell software.";
/** (BT1 fix) The fix line when a caption's call to action asked for something its link doesn't open. */
export const CTA_FIX = "The call to action was changed to fit what the post's link opens.";

type SentenceVerdict = { keep: false; fix: string } | { keep: true; text: string; fix?: string };

function checkSentence(s: string, f: CaptionFacts, money: string | null): SentenceVerdict {
  let text = s;
  const ascii = asciiDigits(text, f.languages);
  const amounts = findPrices(ascii, f.region);
  if (amounts.length) {
    if (f.price == null || money == null) return { keep: false, fix: "A price was removed: this product has no price yet." };
    // (BT1) A plan's price has a period, so a wrong amount may be a total or another plan's ("$144 a year"): putting the
    // plan's price there would say something false. The sentence goes instead.
    if (f.software && amounts.some((a) => a !== f.price)) return { keep: false, fix: "An amount that isn't the product's price was removed." };
    if (amounts.some((a) => a !== f.price)) text = replacePrices(ascii, f.region, money);
  }
  // Amounts in the workspace currency are the product's price by now; any other amount (another currency, a code) goes.
  const others = replacePrices(asciiDigits(text, f.languages), f.region, "");
  if (anyMoney(f.region.currency).test(others)) return { keep: false, fix: "An amount that isn't the product's price was removed." };
  if (PERCENT.test(asciiDigits(text, f.languages))) return { keep: false, fix: "A discount the business didn't set was removed." };
  if (f.software) return shopWordIn(text, f.software.own) ? { keep: false, fix: SHOP_FIX } : { keep: true, text };
  const allowed = allowedSizes(f.sizes);
  if (sizesIn(text).some((z) => !allowed.has(z))) return { keep: false, fix: "A size the product doesn't come in was removed." };
  if (f.photo && photoWordIn(text, f.photo.own)) return { keep: false, fix: PHOTO_FIX };
  if (f.visual && visualDetailIn(text, f.visual.backing)) return { keep: false, fix: VISUAL_FIX };
  return text === s ? { keep: true, text } : { keep: true, text, fix: "A wrong price was corrected." };
}

/* ---------- one caption ---------- */

/** Checks and fixes one caption. `max` is the platform's limit for the caption plus `hashtags`. Returns null when
 *  nothing usable is left. */
export function checkCaption(raw: string, f: CaptionFacts, opts: { max: number; hashtags?: string[]; money?: string | null } = { max: Infinity }): { text: string | null; fixes: string[] } {
  const fixes: string[] = [];
  const money = opts.money ?? null;
  let paras = paragraphsOf(raw.replace(/\r/g, "")).map((p) =>
    sentencesOf(p).flatMap((s) => {
      const v = checkSentence(s, f, money);
      if (v.fix) fixes.push(v.fix);
      return v.keep ? [v.text] : [];
    }),
  );
  let text = join(paras);
  for (let i = 0; i < 5; i++) {
    const hit = bannedHit(text, f.banned);
    if (!hit) break;
    text = text
      .split("\n\n")
      .map((p) => removeBanned(p, hit.text))
      .join("\n\n");
    fixes.push(`“${hit.phrase}” is on the banned list and was removed.`);
  }
  paras = paragraphsOf(text).map(sentencesOf);
  // Too long for the platform: drop sentences from the middle (keep the hook and the call to action), then cut.
  const fits = () => captionLength(join(paras), opts.hashtags ?? []) <= opts.max;
  if (!fits()) {
    fixes.push("Shortened to fit the platform's limit.");
    for (;;) {
      const flat = paras.flatMap((p, pi) => p.map((_, si) => [pi, si] as const));
      if (fits() || flat.length <= 2) break;
      const [pi, si] = flat[flat.length - 2];
      paras[pi].splice(si, 1);
    }
    if (!fits()) {
      const room = Math.max(0, opts.max - captionLength("", opts.hashtags ?? []) - 1);
      const cut = [...join(paras)].slice(0, room).join("");
      paras = [[cut.replace(/\s+\S*$/, "").trim() + "…"]];
    }
  }
  const out = join(paras).trim();
  return { text: out && /[\p{L}\p{N}]/u.test(out) ? out : null, fixes: [...new Set(fixes)] };
}

/** The AI's parts of a caption as one text: the hook, the body and the call to action as short paragraphs. */
export const captionText = (o: { hook: string; body: string; cta: string }) => [o.hook, o.body, o.cta].map((x) => x.trim()).filter(Boolean).join("\n\n");

/** Hashtags for one platform version: the brand's own first, then the AI's, as many as the manifest advises (never
 *  more than it allows). Written as #word, no duplicates. */
export function pickHashtags(fromAi: string[], brand: string[], m: Pick<PlatformManifest, "text">): string[] {
  const n = Math.min(m.text.hashtagsAdvised ?? 3, m.text.maxHashtags ?? Infinity);
  const out: string[] = [];
  for (const raw of [...brand, ...fromAi]) {
    const word = raw.replace(/^#+/, "").replace(/[^\p{L}\p{M}\p{N}_]/gu, "");
    if (!word || out.some((x) => x.slice(1).toLowerCase() === word.toLowerCase())) continue;
    out.push(`#${word}`);
    if (out.length >= n) break;
  }
  return out;
}

/* ---------- (A6 fix) hashtags that fit the post's own product ---------- */

const foldTag = (t: string) => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (t: string) => foldTag(t).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4);

/** Words that name the shop's other products (their names, tags and categories) and that the post's own product facts
 *  and title never use: "cable" when only another sweater is cable knit. Empty when the post has no product. */
export function otherProductWords(own: { name: string; tags?: readonly string[]; category?: string; description?: string; color?: string } | null, others: readonly { name: string; tags?: readonly string[]; category?: string }[], title = ""): string[] {
  if (!own) return [];
  const mine = new Set(wordsOf([own.name, ...(own.tags ?? []), own.category ?? "", own.description ?? "", own.color ?? "", title].join(" ")));
  const out = new Set<string>();
  for (const o of others) for (const w of wordsOf([o.name, ...(o.tags ?? []), o.category ?? ""].join(" "))) if (!mine.has(w)) out.add(w);
  return [...out];
}

/** Whether an AI hashtag fits the post's product: it may not contain a word of another product that the post's own
 *  product facts don't have (#cableknit on a plain jumper). Tags are one word, so the words are looked for inside it. */
export const tagFitsProduct = (tag: string, otherWords: readonly string[]) => {
  const t = foldTag(tag.replace(/^#+/, "")).replace(/[^\p{L}\p{N}]+/gu, "");
  return !otherWords.some((w) => t.includes(w));
};

/** The index of the option that is in the caption box now, or -1. */
export const optionInUse = (set: CaptionSet | undefined, caption: string) => (set ? set.options.findIndex((o) => o.text.trim() === caption.trim()) : -1);

/* ---------- the stand-ins (AI off, over budget or down; the mock) ---------- */

export type StandInPost = {
  title: string;
  product: { name: string; sizes: string; names?: Partial<Record<string, string>>; tags?: string[]; category?: string } | null;
  money: string | null;
  /** The brand's first call to action (written in the default language). */
  cta: string;
  /** (A3 fix) All the brand's calls to action: each platform gets the first that fits it (`ctasFor`). */
  ctas?: string[];
  /** (BT1) Set for a software business: its post has no sizes, says what the plan does, writes the price with its
   *  billing period, and its call to action follows what the plan's link opens. */
  software?: StandInSoftware | null;
};

/** (BT1) A software business's post for the simple version: what its own words back, the plan's link and what it opens,
 *  the price's billing period and the plan's own description. */
export type StandInSoftware = { facts: SoftwareFacts; url?: string; linkKind?: LinkKind | null; billingPeriod?: BillingPeriod | null; description?: string };

/** The brand's calls to action that fit a platform (A3 fix after the browser test): one that sends people to "the link in
 *  bio" only where caption links can't be clicked (manifest `text.linksClickable`), and never one that announces an
 *  offer (an offer goes in a campaign). The phrases come from the language registry. (BT1) `software`: for a software
 *  business its own free trial is no offer, and a shop's call to action ("visit our shop") never fits. */
export function ctasFor(ctas: string[], m: Pick<PlatformManifest, "text"> | null | undefined, software?: SoftwareFacts | null): string[] {
  const bio = allLanguageFacts().flatMap((f) => f.bioLink);
  return ctas.map((c) => c.trim()).filter((c) => c && !announcesOffer(c, software) && !(software && shopWordIn(c, software.own)) && (!m || !m.text.linksClickable || !wordHit(c, bio)));
}

/** (BT1 fix) The brand's calls to action that fit what a software post's link opens: the ones that ask for just that
 *  (a sign-up, a trial, a demo). When nobody said what it opens (no plan, or the website's link): every one that
 *  doesn't promise a trial or a demo. */
export const ctasForLink = (ctas: readonly string[], opens: LinkKind | null | undefined): string[] =>
  ctas.filter((c) => {
    const asks = ctaAsks(c);
    return opens ? asks === opens : asks === null || asks === "signup";
  });

/** (BT1) The call to action of a software business's post: what the plan's link opens decides. The brand's own when one
 *  asks for just that, else the registry's in the caption's language; without a plan's link a neutral one. */
export const softwareCta = (brand: readonly string[], linkKind: LinkKind | null | undefined, lang: string): string => ctasForLink(brand, linkKind)[0] ?? linkCta(linkKind, lang);

/** A call to action is a short sentence: "Sign up in two minutes", not a sentence about how teams sign up. */
const CTA_WORDS = 8;

/** (BT1 fix) A software business's caption with a call to action its link opens: a sentence that asks people to start a
 *  trial the link doesn't open gives way to the registry's call to action in the caption's language, or just goes when
 *  another sentence already asks for the right thing. Any other caption stays as it is. */
export function fitCta(text: string, lang: string, ctx: Pick<FactContext, "opens" | "software">): string {
  const { opens, software } = ctx;
  if (!software || opens === undefined || opens === "trial") return text;
  // the link under the caption is an address, not words ("…/signup" asks for nothing)
  const asksTrial = (s: string) => !!trialAskIn(withoutAddresses(s), software);
  const lines = text.split("\n").map((line) => ({ line, sentences: line.split(SENTENCE_END) }));
  const all = lines.flatMap((l) => l.sentences);
  let left = all.filter(asksTrial).length;
  if (!left) return text;
  const fits = (s: string) => s.trim().split(/\s+/).length <= CTA_WORDS && !asksTrial(s) && ctaAsks(withoutAddresses(s)) === (opens ?? "signup");
  // the last one becomes the call to action that fits; any other goes
  const last = all.some(fits) ? "" : linkCta(opens, lang);
  return lines
    .map(({ line, sentences }) => (sentences.some(asksTrial) ? sentences.map((s) => (asksTrial(s) ? (--left ? "" : last) : s)).filter(Boolean).join(" ") : line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** (BT1 fix) The call to action the AI wrote for a software post: its own words when they ask for what the link opens or
 *  for none of the three ("See how it works"), else the registry's in the caption's language. */
export function aiCta(cta: string, lang: string, opens: LinkKind | null): string {
  const asks = ctaAsks(cta);
  return asks && asks !== (opens ?? "signup") ? linkCta(opens, lang) : cta;
}

/** (BT1) The calls to action a software workspace starts with, in its caption language, from what its plans' links open
 *  (the trial first): "Start your free trial". Written without the full stop, like the ones the owner types. */
export function softwareCtas(linkKinds: readonly (LinkKind | null | undefined)[], lang: string): string[] {
  const cta = languages.facts(lang)?.software?.cta ?? languages.facts(languages.uiLanguages()[0]?.code ?? "")?.software?.cta;
  if (!cta) return [];
  const kinds = (["trial", "signup", "demo"] as const).filter((k) => linkKinds.includes(k));
  return (kinds.length ? kinds : (["signup"] as const)).map((k) => cta[k].replace(/[.।。]$/u, ""));
}

/** (BT1) The link a software business's post carries: its plan's own, else the business's website. */
export const postLink = (product: { url?: string | null } | null | undefined, website?: string | null): string => product?.url?.trim() || website?.trim() || "";

/** (BT1) A plan's link as a platform's caption shows it: the whole address where links can be clicked (manifest), else
 *  the short one people can type ("plainboard.app/trial"). */
export const linkText = (url: string, m: Pick<PlatformManifest, "text">): string => (m.text.linksClickable ? url : url.replace(/^https?:\/\/(?:www\.)?/iu, "").replace(/[?#].*$/u, "").replace(/\/$/u, ""));

/** (BT1) The caption with the plan's link under it, once, when the platform's limit has room. Code adds it, so it is
 *  always the owner's own link. */
export function withLink(text: string, url: string | null | undefined, m: Pick<PlatformManifest, "text">, hashtags: string[] = []): string {
  const link = url?.trim();
  if (!link || !text.trim()) return text;
  if (text.toLowerCase().includes(linkText(link, { text: { ...m.text, linksClickable: false } }).toLowerCase())) return text;
  const out = `${text.trimEnd()}\n\n${linkText(link, m)}`;
  return captionLength(out, hashtags) <= m.text.maxCaption ? out : text;
}

/** (BT1) An edit code makes to a software business's caption ("shorter", an added sentence): its words change, the link
 *  line under them stays as it stood. Any other business's caption is edited as it is. */
export function editWords(text: string, businessType: string | null | undefined, edit: (words: string) => string): string {
  const lines = text.trimEnd().split("\n");
  const last = lines.at(-1)?.trim() ?? "";
  if (!isSoftware(businessType) || lines.length < 2 || !last || withoutAddresses(last).trim()) return edit(text);
  return `${edit(lines.slice(0, -1).join("\n").trimEnd())}\n\n${last}`;
}

/** (BT1) The caption without the plan's link line, and that line as it stood ("" = it had none): an AI edit works on the
 *  words, and code puts the link back. */
export function takeLink(text: string, url: string | null | undefined): { text: string; line: string } {
  const link = url?.trim();
  if (!link) return { text, line: "" };
  const forms = [link, linkText(link, { text: { linksClickable: false } as PlatformManifest["text"] })].map((x) => x.toLowerCase());
  const lines = text.split("\n");
  const line = lines.find((l) => forms.includes(l.trim().toLowerCase()))?.trim() ?? "";
  if (!line) return { text, line: "" };
  return { text: lines.filter((l) => !forms.includes(l.trim().toLowerCase())).join("\n").replace(/\n{3,}/g, "\n\n").trim(), line };
}

const isOneSize = (sizes: string) => {
  const t = sizes.trim().toLowerCase().replace(/[.\s]+$/, "");
  return allLanguageFacts().some((f) => f.oneSizeWords.some((w) => t === w));
};
/** A size list ("S, M", "S–XL", "36–42"), not words. */
const isSizeList = (sizes: string) => sizesIn(sizes.toUpperCase()).length > 0 || /\d/.test(sizes);

/** The sizes sentence of the simple version in `lang`: "Sizes S–XL." with the registry's word, the language's "One size."
 *  for a one-size product, the owner's own words in the default language; nothing when the language has no template
 *  (never an English word in another language). */
function sizesLine(sizes: string, lang: string | undefined, isDefault: boolean): string {
  const s = sizes.trim();
  if (!s) return "";
  const f = lang ? languages.facts(lang) : null;
  if (isOneSize(s)) return f?.simple.oneSize ?? (isDefault ? `${upper(s)}.` : "");
  if (isSizeList(s)) return f ? `${f.sizes} ${s}.` : isDefault ? `${s}.` : "";
  return isDefault ? `${upper(s)}.` : "";
}
const upper = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** The rule-based caption from the facts. In the default language the call to action is the brand's first that fits the
 *  platform (`m`); in another caption language (the brand wrote its own in the default language) the language's neutral
 *  call to action from the registry, with the product's name in that language when the owner gave one. A language with
 *  no template leaves that part out. */
export function simpleCaption(p: StandInPost, lang?: string, defaultLanguage?: string, m?: Pick<PlatformManifest, "text"> | null): string {
  const { head, rest } = simpleParts(p, lang, defaultLanguage, m);
  return [`${head} ✨`, ...rest].join(" ").trim();
}

/** The simple caption's parts: the name (or title) that opens it, and the sentences after it. */
function simpleParts(p: StandInPost, lang?: string, defaultLanguage?: string, m?: Pick<PlatformManifest, "text"> | null): { head: string; rest: string[] } {
  const other = !!lang && !!defaultLanguage && lang !== defaultLanguage;
  // No language given (older callers): the default language, else the interface language, from the registry.
  const code = lang ?? defaultLanguage ?? languages.uiLanguages()[0]?.code ?? "";
  const f = code ? languages.facts(code) : null;
  if (p.software) return softwareParts(p, p.software, code, other, m);
  const brand = ctasFor(p.ctas?.length ? p.ctas : [p.cta], m)[0];
  const cta = other ? (f?.simple.cta ?? "") : (brand ?? f?.simple.cta ?? "");
  const name = other ? p.product?.names?.[lang!]?.trim() || p.product?.name : p.product?.name;
  if (p.product) return { head: name ?? "", rest: [sizesLine(p.product.sizes, code || undefined, !other), p.money ? `${p.money}.` : "", cta].filter(Boolean) };
  return { head: p.title, rest: [cta].filter(Boolean) };
}

/** (BT1) The simple caption's parts for a software business: the plan's or feature's name, what it does (the owner's own
 *  first sentence, only in the language they wrote it in), its price with the billing period, and a sign-up, trial or
 *  demo call to action. */
function softwareParts(p: StandInPost, sw: StandInSoftware, lang: string, other: boolean, m?: Pick<PlatformManifest, "text"> | null): { head: string; rest: string[] } {
  const brand = other ? [] : ctasFor(p.ctas?.length ? p.ctas : [p.cta], m, sw.facts);
  const cta = softwareCta(brand, sw.linkKind, lang);
  const name = other ? p.product?.names?.[lang]?.trim() || p.product?.name : p.product?.name;
  if (!p.product) return { head: p.title, rest: [cta].filter(Boolean) };
  const says = sw.description?.replace(/\s+/g, " ").trim().split(SENTENCE_END)[0] ?? "";
  const inLang = !other && says && [...says].length <= 160 && [null, lang].includes(likelyLanguage(says)) && !announcesOffer(says, sw.facts);
  const per = sw.billingPeriod ? languages.facts(lang)?.software?.per[sw.billingPeriod] : null;
  return { head: name ?? "", rest: [inLang ? (/[\p{Sentence_Terminal}]$/u.test(says) ? says : `${says}.`) : "", p.money ? `${p.money}${per ? ` ${per}` : ""}.` : "", cta].filter(Boolean) };
}

/** (A4 fix) The calmer simple option: the name ends its own sentence instead of the emoji ("Chiffon Wrap Scarf. One
 *  size."), so removing the emoji never joins two sentences, whatever the next one starts with (a digit, a currency
 *  sign, a script without capitals). */
function calmSimple(p: StandInPost, lang?: string, defaultLanguage?: string, m?: Pick<PlatformManifest, "text"> | null): string {
  const { head, rest } = simpleParts(p, lang, defaultLanguage, m);
  const h = head.trim();
  // The sentence end the other parts use (a script's own full stop, e.g. "।"), else ".".
  const end = /[.!?।。؟]$/u.test(h) || !rest.length ? "" : (rest.map((r) => r.match(/[।。]$/u)?.[0]).find(Boolean) ?? ".");
  return calmer([`${h}${end}`, ...rest].join(" ").trim());
}

/** Three rule-based options (the simple caption, a calmer one and a livelier one), the first pre-selected. (LI1) On a
 *  platform with its own way of writing (the manifest's `writing`) the calmer one leads, and there is no livelier one. */
export function simpleOptions(p: StandInPost, region: Region, lang?: string, defaultLanguage?: string, m?: Pick<PlatformManifest, "text" | "writing"> | null): CaptionSet {
  const base = simpleCaption(p, lang, defaultLanguage, m);
  const calm = calmSimple(p, lang, defaultLanguage, m);
  const texts = (m?.writing ? [calm, base] : [base, calm, rewrite(base, "emoji", { price: p.money, region })]).map((t) => (p.software && m ? withLink(t, p.software.url, m) : t));
  const options = [...new Set(texts)].map((text) => ({ text, reason: "Simple version from your product facts." }));
  return { options, best: 0 };
}

/** Hashtags for the simple version: the brand kit's, then the product's tags and category, as many as the platform's
 *  manifest advises. (BT1) A software business's category ("Plans") says nothing to a reader, so it stays out. */
export const simpleHashtags = (p: StandInPost, brand: string[], m: Pick<PlatformManifest, "text">) => pickHashtags([...(p.product?.tags ?? []), p.software ? "" : (p.product?.category ?? "")].filter(Boolean), brand, m);

/** The whole `posts.ai` for the stand-in: options for every platform version in every caption language (the default
 *  first; `languages` defaults to the default language only), with hashtags from the brand kit and the product. */
export function simplePostAi(
  p: StandInPost & { platforms: PlatformId[]; defaultLanguage: string; languages?: string[]; brandHashtags: string[] },
  region: Region,
  manifest: (id: PlatformId) => Pick<PlatformManifest, "text" | "writing">,
  meta: { at: string; fallback: AiFallback | null; capScope?: CapScope | null; runId?: string | null },
): PostAi {
  const langs = [...new Set([p.defaultLanguage, ...(p.languages ?? [])])];
  const sets = (id: PlatformId) => Object.fromEntries(langs.map((l) => [l, simpleOptions(p, region, l, p.defaultLanguage, manifest(id))]));
  return {
    runId: meta.runId ?? null,
    promptVersion: "stand-in",
    model: "",
    provider: "stand-in",
    at: meta.at,
    fallback: meta.fallback,
    ...(meta.fallback === "cap" && meta.capScope ? { capScope: meta.capScope } : {}),
    fixes: [],
    versions: Object.fromEntries(p.platforms.map((id) => [id, { hashtags: simpleHashtags(p, p.brandHashtags, manifest(id)), captions: sets(id) }])),
  };
}

/** Why the AI couldn't write it, as a short clause, with the cap's real scope and when it resets. */
export function fallbackReason(f: AiFallback, scope?: CapScope | null): string {
  if (f === "cap") {
    if (scope === "day") return "today's AI budget is used up (it resets tomorrow)";
    if (scope === "month") return "this month's AI budget is used up (it resets at the start of next month)";
    if (scope === "global") return `${BRAND.name}'s AI is paused for now (its shared budget is used up)`;
    return "the AI budget is used up";
  }
  if (f === "off") return "the AI is off";
  if (f === "refused") return "the AI couldn't write this";
  return "the AI couldn't be reached";
}

/** The sentence the editor shows when the simple version was used. */
export function fallbackText(f: AiFallback, scope?: CapScope | null): string {
  if (f === "cap") {
    const when = scope === "day" ? "tomorrow, when the budget resets" : scope === "month" ? "next month, when the budget resets" : scope === "global" ? "when the AI is back" : "when the budget resets";
    return `${upperFirst(fallbackReason(f, scope))}, so this is a simple version from your product facts. Edit it, or write it with the AI ${when}.`;
  }
  if (f === "off") return "The AI is off, so this is a simple version from your product facts.";
  if (f === "refused") return "The AI couldn't write this post, so this is a simple version. A person should check it.";
  return "The AI couldn't be reached, so this is a simple version from your product facts. Try writing it again in a minute.";
}

/** What a rewrite chip says when the rule-based edit was used instead of the AI ("Simple version (shorter): …"). */
export const simpleEditText = (label: string, f: AiFallback, scope?: CapScope | null) => `Simple version (${label.toLowerCase()}): ${fallbackReason(f, scope)}.`;

const upperFirst = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/* ---------- scripts (for "reasons are in the interface language") ---------- */
const SCRIPTS = ["Latin", "Cyrillic", "Greek", "Armenian", "Georgian", "Hebrew", "Arabic", "Ethiopic", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Thai", "Lao", "Myanmar", "Khmer", "Hangul", "Hiragana", "Katakana", "Han"].map((name) => ({ name, re: new RegExp(`\\p{Script=${name}}`, "u") }));

/** The writing systems of the letters in a text (Unicode scripts; letters of other scripts count as "Other"). */
export function scriptsOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const ch of text) {
    if (!/\p{L}/u.test(ch)) continue;
    out.add(SCRIPTS.find((x) => x.re.test(ch))?.name ?? "Other");
  }
  return out;
}

/** Which caption language a text reads as, by the registry's very common words (articles, prepositions): the language
 *  with the most hits, or null when none has at least two (too short to tell). Used where the script alone can't tell
 *  (English and Spanish are both Latin). */
export function likelyLanguage(text: string): string | null {
  const words = text.toLowerCase().match(/[\p{L}\p{M}'’]+/gu) ?? [];
  let best: { code: string; n: number } | null = null;
  for (const l of languages.list()) {
    const common = languages.facts(l.code)?.common;
    if (!common?.length) continue;
    const set = new Set(common);
    const n = words.filter((w) => set.has(w)).length;
    if (n >= 2 && (!best || n > best.n)) best = { code: l.code, n };
  }
  return best?.code ?? null;
}

/** (A3 fix) A reason for the owner must be in the interface language: not in another script, and not plainly in another
 *  language of the same script (the browser test saw Spanish reasons under Spanish captions). */
/** (A4 fix) A short reason written by code, in the interface language, for an option whose own reason was missing or
 *  written in the caption's language (never an option without a reason). Read from the option's first line. */
export function optionReason(o: Pick<CaptionOption, "text">, index: number, best: number): string {
  const first = o.text.trim().split(/\n|(?<=[.!?¡¿।])\s/u)[0] ?? "";
  if (/[?？]\s*$/u.test(first) || /^[¿]/u.test(first)) return index === best ? "The AI's pick: it opens with a question to start a conversation." : "Opens with a question to start a conversation.";
  if (index === best) return "The AI's pick for this post: the facts with a clear call to action.";
  return index === 0 ? "Leads with the product and its facts." : "A different way to open, with the same facts.";
}

export function inInterfaceLanguage(text: string, ui: string): boolean {
  const want = scriptsOf(languages.has(ui) ? languages.get(ui).native : ui);
  const got = scriptsOf(text);
  if (got.size && want.size && ![...got].some((x) => want.has(x))) return false;
  const lang = likelyLanguage(text);
  return !lang || lang === ui || !languages.facts(ui)?.common.length;
}

/* ---------- (A8 re-test, an A6 regression) caption edits checked by code ---------- */

/** What a typed change asks of the caption's length: "shorter", "longer" or nothing (words from the language registry). */
export function lengthIntent(instruction: string): "shorter" | "longer" | null {
  const t = instruction.trim();
  if (!t) return null;
  for (const f of allLanguageFacts()) {
    if (f.editLength && wordHit(t, f.editLength.shorter)) return "shorter";
    if (f.editLength && wordHit(t, f.editLength.longer)) return "longer";
  }
  return null;
}

/** The ways to order a text names (website, message, link, visit), by the registry's call-to-action words. */
function orderWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const f of allLanguageFacts()) for (const [ch, words] of Object.entries(f.ctaChannels ?? {})) if (wordHit(text, words ?? [])) out.add(ch);
  return out;
}

const bare = (t: string) => t.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, " ").replace(/\s+/g, " ").trim();

/** Why an edited caption can't be used, or null. "Shorter" (the chip, or a typed "a bit shorter") must come out
 *  shorter and "longer" longer; an edit never adds a way to order (a call to action such as "order on our website or
 *  DM us") that the caption didn't have and the person didn't ask for. The caller then uses the rule-based edit or
 *  says nothing changed. */
export function editProblem(kind: string, before: string, after: string, instruction = ""): string | null {
  if (kind === "translate") return null;
  const a = bare(before), b = bare(after);
  const want = kind === "shorter" ? "shorter" : kind === "instruction" ? lengthIntent(instruction) : null;
  if (want === "shorter" && [...b].length >= [...a].length) return "The edit didn't make the caption shorter.";
  if (want === "longer" && [...b].length <= [...a].length) return "The edit didn't make the caption longer.";
  const had = orderWords(a), asked = orderWords(instruction);
  for (const ch of orderWords(b)) if (!had.has(ch) && !asked.has(ch)) return "The edit added a call to action nobody asked for.";
  return null;
}
