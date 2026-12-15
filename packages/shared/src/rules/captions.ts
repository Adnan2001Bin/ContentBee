/* The text engine's rules (A2, specs/ai/architecture.md §3–§4, §11): what code checks and fixes in every caption the AI
   writes, before anything is saved or shown. The AI suggests, code decides:
   - prices: only the product's own price, in the workspace currency (a wrong amount is replaced; a price when the
     product has none, or an amount in another currency, removes that sentence);
   - offers: no percentage or discount figure (the business brain has no offers yet), that sentence is removed;
   - sizes: letter sizes only from the product's sizes;
   - the brand's banned words are removed; the caption plus hashtags fits the platform's limit (manifest);
   - hashtags: the brand's own first, then the AI's, as many as the manifest advises.
   Also the rule-based stand-ins used when the AI is off, over budget or down (the mock and the fallback).
   Pure functions, shared by the API, the worker and the web (mock). No platform, language or currency is named here:
   they come from the manifests, the language registry and the workspace region. */
import type { PlatformId, PlatformManifest } from "../platforms/types";
import { languages } from "../markets/languages";
import { bannedHit, captionLength, findPrices, removeBanned, replacePrices } from "./quality";
import { rewrite } from "./studio";
import { allowedSizes, asciiDigits, PERCENT, sizesIn } from "./facts";
import type { CapScope } from "./ai";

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
type SentenceVerdict = { keep: false; fix: string } | { keep: true; text: string; fix?: string };

function checkSentence(s: string, f: CaptionFacts, money: string | null): SentenceVerdict {
  let text = s;
  const ascii = asciiDigits(text, f.languages);
  const amounts = findPrices(ascii, f.region);
  if (amounts.length) {
    if (f.price == null || money == null) return { keep: false, fix: "A price was removed: this product has no price yet." };
    if (amounts.some((a) => a !== f.price)) text = replacePrices(ascii, f.region, money);
  }
  // Amounts in the workspace currency are the product's price by now; any other amount (another currency, a code) goes.
  const others = replacePrices(asciiDigits(text, f.languages), f.region, "");
  if (anyMoney(f.region.currency).test(others)) return { keep: false, fix: "An amount that isn't the product's price was removed." };
  if (PERCENT.test(asciiDigits(text, f.languages))) return { keep: false, fix: "A discount the business didn't set was removed." };
  const allowed = allowedSizes(f.sizes);
  if (sizesIn(text).some((z) => !allowed.has(z))) return { keep: false, fix: "A size the product doesn't come in was removed." };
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

/** The index of the option that is in the caption box now, or -1. */
export const optionInUse = (set: CaptionSet | undefined, caption: string) => (set ? set.options.findIndex((o) => o.text.trim() === caption.trim()) : -1);

/* ---------- the stand-ins (AI off, over budget or down; the mock) ---------- */

export type StandInPost = {
  title: string;
  product: { name: string; sizes: string; names?: Partial<Record<string, string>>; tags?: string[]; category?: string } | null;
  money: string | null;
  /** The brand's call to action (written in the default language). */
  cta: string;
};

/** The rule-based caption from the facts. In another caption language (`lang` not the default) it uses the product's
 *  name in that language when the owner gave one and the language's word for "sizes" (language registry); the call to
 *  action is left out there, because the brand wrote it in the default language. */
export function simpleCaption(p: StandInPost, lang?: string, defaultLanguage?: string): string {
  const other = !!lang && !!defaultLanguage && lang !== defaultLanguage;
  if (!other) {
    if (p.product) return [`${p.product.name} ✨`, p.product.sizes ? `Sizes ${p.product.sizes}.` : "", p.money ? `${p.money}.` : "", p.cta].filter(Boolean).join(" ");
    return `${p.title} ✨ ${p.cta}`.trim();
  }
  const sizes = languages.facts(lang!)?.sizes ?? "Sizes";
  if (p.product) return [`${p.product.names?.[lang!]?.trim() || p.product.name} ✨`, p.product.sizes ? `${sizes} ${p.product.sizes}.` : "", p.money ? `${p.money}.` : ""].filter(Boolean).join(" ");
  return `${p.title} ✨`;
}

/** Three rule-based options (the simple caption, a calmer one and a livelier one), the first pre-selected. */
export function simpleOptions(p: StandInPost, region: Region, lang?: string, defaultLanguage?: string): CaptionSet {
  const base = simpleCaption(p, lang, defaultLanguage);
  const texts = [base, rewrite(base, "pro", { price: p.money, region }), rewrite(base, "emoji", { price: p.money, region })];
  const options = [...new Set(texts)].map((text) => ({ text, reason: "Simple version from your product facts." }));
  return { options, best: 0 };
}

/** Hashtags for the simple version: the brand kit's, then the product's tags and category, as many as the platform's
 *  manifest advises. */
export const simpleHashtags = (p: StandInPost, brand: string[], m: Pick<PlatformManifest, "text">) => pickHashtags([...(p.product?.tags ?? []), p.product?.category ?? ""].filter(Boolean), brand, m);

/** The whole `posts.ai` for the stand-in: options for every platform version in every caption language (the default
 *  first; `languages` defaults to the default language only), with hashtags from the brand kit and the product. */
export function simplePostAi(
  p: StandInPost & { platforms: PlatformId[]; defaultLanguage: string; languages?: string[]; brandHashtags: string[] },
  region: Region,
  manifest: (id: PlatformId) => Pick<PlatformManifest, "text">,
  meta: { at: string; fallback: AiFallback | null; capScope?: CapScope | null; runId?: string | null },
): PostAi {
  const langs = [...new Set([p.defaultLanguage, ...(p.languages ?? [])])];
  const sets = Object.fromEntries(langs.map((l) => [l, simpleOptions(p, region, l, p.defaultLanguage)]));
  return {
    runId: meta.runId ?? null,
    promptVersion: "stand-in",
    model: "",
    provider: "stand-in",
    at: meta.at,
    fallback: meta.fallback,
    ...(meta.fallback === "cap" && meta.capScope ? { capScope: meta.capScope } : {}),
    fixes: [],
    versions: Object.fromEntries(p.platforms.map((id) => [id, { hashtags: simpleHashtags(p, p.brandHashtags, manifest(id)), captions: { ...sets } }])),
  };
}

/** Why the AI couldn't write it, as a short clause, with the cap's real scope and when it resets. */
export function fallbackReason(f: AiFallback, scope?: CapScope | null): string {
  if (f === "cap") {
    if (scope === "day") return "today's AI budget is used up (it resets tomorrow)";
    if (scope === "month") return "this month's AI budget is used up (it resets at the start of next month)";
    if (scope === "global") return "ContentBee's AI is paused for now (its shared budget is used up)";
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
