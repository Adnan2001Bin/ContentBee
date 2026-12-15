/* Fact rules of the quality gate (A3, specs/ai/architecture.md §10.2): code, not the AI, decides whether a caption
   states an offer, a size or a colour the business brain doesn't back.
   - offers: an offer word of the caption's language ("free", "sale", "limited stock"...) or a percentage, unless the
     campaign or the product says there is an offer;
   - sizes: letter sizes only from the product's sizes (a range "S–XL" allows the sizes in between);
   - colours: a colour word the product's colour, name, tags or description don't back (a tip: a word list can't
     tell "a blue sky" from "the blue dress", so it warns and the AI reviewer looks at the claim).
   Words come from the language registry (markets/language-facts.ts); nothing here names a language. Pure, shared by the
   editor, the mock, the API and the AI layer. */
import { allLanguageFacts, COLOR_KEYS, type ColorKey } from "../markets/language-facts";
import { languages } from "../markets/languages";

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
const wordRes = new Map<string, RegExp>();
/** A word or phrase as a whole word (letters and marks around it don't count, so "sale" doesn't hit "wholesale"; after a
 *  hyphen it is part of a compound such as "cruelty-free", which is not an offer). */
function wordRe(w: string): RegExp {
  let re = wordRes.get(w);
  if (!re) {
    const body = w.trim().split(/\s+/).map(esc).join("\\s+");
    re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}-])${body}${ENDING}(?![\\p{L}\\p{M}\\p{N}])`, "iu");
    wordRes.set(w, re);
  }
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
};

/** The context for a post from its product and campaign (any of them may be missing). */
export function factContext(
  product: { sizes?: string; color?: string; colorName?: string; name?: string; tags?: string[]; description?: string; names?: Partial<Record<string, string>> } | null,
  campaign: { name?: string; goal?: string } | null,
  step?: string | null,
): FactContext {
  const colorText = product ? [product.colorName, product.color && !product.color.startsWith("#") ? product.color : "", product.name, ...Object.values(product.names ?? {}), ...(product.tags ?? []), product.description].filter(Boolean).join(" · ") : "";
  return {
    offers: [campaign?.name, campaign?.goal, step, product?.description, ...(product?.tags ?? [])].filter(Boolean).join(" · "),
    product: product ? { sizes: product.sizes ?? "", colors: colorText } : null,
  };
}

/** Whether the context sets an offer (an offer word of any language, or a percentage). */
export function offerBacked(ctx: FactContext): boolean {
  const t = asciiDigits(ctx.offers);
  return PERCENT.test(t) || allLanguageFacts().some((f) => !!wordHit(t, f.offers));
}

export type FactProblem = { kind: "offer" | "size" | "color"; text: string };

/** What one caption (in `lang`) says that the context doesn't back. */
export function factProblems(text: string, lang: string, ctx: FactContext): FactProblem[] {
  const out: FactProblem[] = [];
  const f = languages.facts(lang);
  if (!offerBacked(ctx)) {
    let t = asciiDigits(text, [lang]);
    for (const n of f?.notOffers ?? []) t = t.replace(new RegExp(wordRe(n).source, "giu"), " ");
    const pct = t.match(/\d+\s?[%٪﹪％]|[%٪﹪％]\s?\d+/u);
    const hit = pct?.[0] ?? (f ? wordHit(t, f.offers) : null);
    if (hit) out.push({ kind: "offer", text: hit });
  }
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

/** Removes the sentences that state an unbacked offer (or size), keeping the paragraphs. */
export function removeFactSentences(text: string, lang: string, ctx: FactContext, kind: "offer" | "size"): string {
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

export type FactCheck = { label: string; status: "pass" | "warn" | "fail"; note?: string; fix?: "offer" | "size"; fixLabel?: string };

/** The gate's fact checks for one platform version (captions per language). Offers and sizes fail (with a one-tap fix
 *  that removes the sentence); a colour the product doesn't back is a warning. */
export function factChecks(captions: Record<string, string>, ctx: FactContext): FactCheck[] {
  const found = Object.entries(captions).flatMap(([lang, t]) => (t?.trim() ? factProblems(t, lang, ctx).map((p) => ({ ...p, lang })) : []));
  const out: FactCheck[] = [];
  const offer = found.find((p) => p.kind === "offer");
  out.push(
    offer
      ? { label: "Only offers you set", status: "fail", note: `“${offer.text}” isn't an offer in your product or campaign. Remove it, or add the offer to the campaign first.`, fix: "offer", fixLabel: "Remove it" }
      : { label: "Only offers you set", status: "pass" },
  );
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
  return out;
}
