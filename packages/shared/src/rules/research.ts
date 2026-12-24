/* Research rules (A4, specs/ai/architecture.md §9): the honest labels, set by code from the evidence the research
   agent returns, and the code-made simple version that stands in when the AI is off, over budget or failing.
   Pure: the API, the worker, the mock and the tests share it.

   VERIFIED   own analytics the code reads back with B10's verified label (5+ posts a side), a holiday of the
              market pack's calendar on its date, or (A4 fix) a web source when all of: (a) code opened the LIVE page
              itself and found the quoted words on it, (b) the claim states a figure and every number of the claim is in
              the quote, (c) the figure is first-hand: the quote doesn't credit it to another organisation ("according
              to Ofcom") unless that organisation's own page is the source.
   ESTIMATED  partial evidence: own analytics with 3–4 posts, a competitor's public page, a web source that fails (b)
              or (c), or whose page couldn't be opened (no figure, figure missing, second-hand, unreachable, not checked).
   AI SUGGESTION  everything without evidence, and (A5 fix) a web quote code opened the live page for and could NOT find
              on it: the page doesn't back the claim, so it isn't research. No source is shown as backing it (the quote
              and URL are kept for audit only); a finding that states a figure on such a quote is dropped.
   The model may propose a label; code only lowers it. */
import { allLanguageFacts, type Season } from "../markets/language-facts";
import type { RegionSeasons } from "../markets/types";
import type { Campaign, ResearchCheck, ResearchFallback, ResearchLabel, ResearchReport, ResearchSource } from "../types";
import { businessKind, withProduct } from "./business-kind";
import { announcesOffer, explicitOffer, ideaOfferProblem, ideaTitleCheck, offerBacked, plannable, withoutTrial, wordHit, type SoftwareFacts } from "./facts";
import { plannerPillars } from "./posts";
import { normalizePillar } from "./strategy";
import { formatWord, leadingFormat, type SignalGroup } from "./trends";

export const LABEL_RANK: Record<ResearchLabel, number> = { ai: 0, estimated: 1, verified: 2 };
const BY_RANK: ResearchLabel[] = ["ai", "estimated", "verified"];
export const lowerLabel = (a: ResearchLabel, b: ResearchLabel): ResearchLabel => BY_RANK[Math.min(LABEL_RANK[a], LABEL_RANK[b])];
export const higherLabel = (a: ResearchLabel, b: ResearchLabel): ResearchLabel => BY_RANK[Math.max(LABEL_RANK[a], LABEL_RANK[b])];

/** What a finding stands on, after code resolved the agent's references. */
export type Evidence =
  | { kind: "own"; insightId: string }
  /** `attributedTo`: who the model says first published the figure when the page credits someone else (lowers only). */
  | { kind: "web"; url: string; quote: string; attributedTo?: string }
  | { kind: "competitor"; url: string; posts?: number }
  | { kind: "calendar"; holidayId: string }
  /** (R1) A group of platform signals the customer's own browser read (a hashtag page, Explore, a competitor). */
  | { kind: "platform"; signalId: string };

/** A search or fetch result as code holds it: `text` is every quoted passage and excerpt the provider returned. */
export type WebResult = { url: string; title: string; date: string | null; text: string };

/** (A4 fix) A page code opened itself with its own safe page reader (never the search engine's copy): its text, or
 *  null when it couldn't be read, and its own published date when it gives one. */
export type PageCheck = { url: string; text: string | null; published: string | null };

/** Pages code opens per research run to check quotes (our own HTTP reader, $0; SSRF, size and time limits). */
export const RESEARCH_PAGE_CHECKS = 5;

export type EvidenceContext = {
  /** `browser` (R3): an insight read in the customer's own browser (R2's `audience:*`): ESTIMATED at most. */
  insights: readonly { id: string; label: ResearchLabel; title: string; undone?: boolean; browser?: boolean }[];
  results: readonly WebResult[];
  holidays: readonly { id: string; name: string; date: string }[];
  /** The live pages code opened (missing: none was opened, so no web quote can be VERIFIED). */
  pages?: readonly PageCheck[];
  /** (R1) The platform signal groups the run had (P1…): public posts' counts read in the customer's browser. */
  signals?: readonly { id: string; title: string; url: string; readAt: string; posts: number }[];
};

/** A URL in a comparable form: no scheme, no "www.", no fragment, no tracking parameters, no trailing slash. */
export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    const q = u.search
      .replace(/^\?/, "")
      .split("&")
      .filter((kv) => kv && !/^(utm_[^=]*|fbclid|gclid)(=|$)/i.test(kv))
      .join("&");
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${q ? `?${q}` : ""}`;
  } catch {
    return raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[#].*$/, "").replace(/\/+$/, "");
  }
}

const flat = (t: string) =>
  t
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[“”«»„]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

/** Whether a quote is really in the text. Quotes cut with "…" are checked part by part; parts under 8 characters
 *  don't count (too easy to match anywhere). */
export function quoteFound(quote: string, text: string): boolean {
  const hay = flat(text);
  const parts = flat(quote)
    .split(/\s*(?:\.\.\.|…)\s*/)
    .map((p) => p.replace(/^["'\s]+|["'\s]+$/g, ""))
    .filter((p) => p.length >= 8);
  return parts.length > 0 && parts.every((p) => hay.includes(p));
}

/** The numbers a text states (digits of any script read as ASCII; "2.6×" → "2.6", "1,200" → "1200"). */
export function numbersIn(text: string): string[] {
  const ascii = text.replace(/\p{Nd}/gu, digitValue);
  return [...ascii.matchAll(/\d+(?:[.,]\d+)*/g)].map((m) => m[0].replace(/,(?=\d{3}\b)/g, "").replace(",", "."));
}
/** A decimal digit of any script as its ASCII digit (Unicode keeps each script's 0–9 in a row). */
function digitValue(d: string): string {
  const c = d.codePointAt(0)!;
  let z = c;
  while (z > c - 9 && /\p{Nd}/u.test(String.fromCodePoint(z - 1))) z--;
  return String(c - z);
}

const resultFor = (url: string, ctx: EvidenceContext) => {
  const n = normalizeUrl(url);
  return ctx.results.find((r) => normalizeUrl(r.url) === n) ?? null;
};

const pageFor = (url: string, ctx: EvidenceContext) => {
  const n = normalizeUrl(url);
  return ctx.pages?.find((p) => normalizeUrl(p.url) === n) ?? null;
};

/** What code saw on the live page for a web quote. */
export function pageCheckOf(e: { url: string; quote: string }, ctx: EvidenceContext): ResearchCheck {
  const page = pageFor(e.url, ctx);
  if (!page) return "not_checked";
  if (page.text == null) return "unreachable";
  return quoteFound(e.quote, page.text) ? "found" : "not_found";
}

/* ---------- second-hand figures ---------- */

const fold = (t: string) => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Words that don't name who published a figure ("a new survey by", "the report"). */
const GENERIC = new Set(
  "the a an new recent latest last annual report reports survey surveys study studies data research figures figure analysis poll by from of for and to in on its their this that experts expert de del la el los las un una uno le les du des der die das dem den einer einem eines von da do dos di dello della degli van het een nuevo nueva estudio encuesta informe datos etude sondage rapport chiffres studie umfrage bericht daten estudo pesquisa dados studio sondaggio rapporto dati onderzoek cijfers enquete".split(" "),
);
const HOST_GENERIC = new Set(["www", "com", "org", "net", "gov", "edu", "co", "uk", "us", "io", "info", "news", "blog", "ac"]);

/** Whether a name ("Ofcom", "the Office for National Statistics", "PwC's survey") is the publisher of `url`. */
export function namesPublisher(name: string, url: string): boolean {
  const words = fold(name).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2 && !GENERIC.has(w));
  if (!words.length) return false;
  const labels = normalizeUrl(url).split("/")[0].split(".").map(fold).filter((l) => l && !HOST_GENERIC.has(l));
  const acronym = words.map((w) => w[0]).join("");
  const joined = words.join("");
  return labels.some((l) => l === acronym || l.includes(joined) || (l.length >= 3 && joined.includes(l)) || words.some((w) => w.length >= 3 && l.includes(w)));
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NAME_STOP = /[.,;:!?()[\]"“”«»\n]|\s[-–—]\s/u;

/** Who a quote credits its figure to when that isn't the page's own publisher ("according to Ofcom" on another
 *  site; the model's `attributedTo` counts too), else null. Phrases come from the language registry; a vague credit
 *  ("according to a survey") is second-hand as well; "our survey" is the page's own. */
export function creditedTo(quote: string, url: string, attributedTo?: string | null): string | null {
  const names: string[] = [];
  if (attributedTo?.trim()) names.push(attributedTo.trim());
  const own = new Set(allLanguageFacts().flatMap((f) => f.attribution.own.map(fold)));
  for (const f of allLanguageFacts()) {
    for (const ph of f.attribution.before) {
      for (const m of quote.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escRe(ph)}(?![\\p{L}\\p{N}])`, "giu"))) {
        const words = quote.slice(m.index! + m[0].length).split(NAME_STOP)[0].trim().split(/\s+/).filter(Boolean);
        if (words.length && own.has(fold(words[0]))) continue;
        names.push(nameIn(words) || ph);
      }
    }
    for (const ph of f.attribution.after) {
      for (const m of quote.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escRe(ph)}(?![\\p{L}\\p{N}])`, "giu"))) {
        const words = quote.slice(0, m.index!).split(NAME_STOP).pop()!.trim().split(/\s+/).filter(Boolean).slice(-5);
        if (words.length && !words.some((w) => own.has(fold(w)))) names.push(words.join(" "));
      }
    }
  }
  for (const n of names) if (!namesPublisher(n, url)) return n.slice(0, 60);
  return null;
}

const ARTICLE = /^(the|a|an|el|la|los|las|le|les|der|die|das|dem|den|einer|einem|eines|o|os|as|il|lo|gli|het|een)$/i;
const CONNECT = /^(of|for|and|&|de|del|du|des|für|und|van|von|da|do|di)$/i;
/** The name words open with after "according to": a run of capitalised words (with "of", "for"... between them), or
 *  for a vague credit ("a recent survey") its first few words. Scripts without capitals keep the first 3 words. */
function nameIn(words: string[]): string {
  const w = [...words];
  while (w.length && ARTICLE.test(w[0])) w.shift();
  if (!w.length) return "";
  const named = (x: string) => /^[\p{Lu}\p{Lo}\p{N}]/u.test(x);
  if (!named(w[0])) return w.slice(0, 3).join(" ");
  const out: string[] = [];
  for (const x of w) {
    if (named(x) || (out.length && CONNECT.test(x))) out.push(x);
    else break;
    if (out.length >= 6) break;
  }
  while (out.length && CONNECT.test(out[out.length - 1])) out.pop();
  return out.join(" ");
}

/** Why a web quote is or isn't enough for VERIFIED (null: the URL isn't among the results, so it is no evidence). */
export type WebCheck = { label: ResearchLabel; check: ResearchCheck; why: "ok" | "not_checked" | "unreachable" | "not_found" | "no_figure" | "figure_missing" | "second_hand"; credited?: string; quoteFigures?: boolean };

export function webCheck(e: Extract<Evidence, { kind: "web" }>, ctx: EvidenceContext, claim = ""): WebCheck | null {
  const r = resultFor(e.url, ctx);
  if (!r) return null;
  const check = pageCheckOf(e, ctx);
  // (A5 fix) We opened the page and the quoted words aren't on it: the page doesn't back the claim (an AI suggestion).
  if (check === "not_found") return { label: "ai", check, why: check };
  if (check !== "found") return { label: "estimated", check, why: check };
  const wanted = numbersIn(claim);
  if (!wanted.length) return { label: "estimated", check, why: "no_figure", quoteFigures: numbersIn(e.quote).length > 0 };
  const said = new Set(numbersIn(e.quote));
  if (!wanted.every((n) => said.has(n))) return { label: "estimated", check, why: "figure_missing" };
  const credited = creditedTo(e.quote, r.url, e.attributedTo);
  if (credited) return { label: "estimated", check, why: "second_hand", credited };
  return { label: "verified", check, why: "ok" };
}

/** The label one piece of evidence can carry for a claim. */
export function evidenceLabel(e: Evidence, ctx: EvidenceContext, claim = ""): ResearchLabel {
  switch (e.kind) {
    case "own": {
      const i = ctx.insights.find((x) => x.id === e.insightId && !x.undone);
      // (R3) what the platform's own insights page showed in the customer's browser: never a checked fact
      return i ? (i.browser ? lowerLabel(i.label, "estimated") : i.label) : "ai";
    }
    case "calendar":
      return ctx.holidays.some((h) => h.id === e.holidayId) ? "verified" : "ai";
    case "competitor":
      return resultFor(e.url, ctx) ? "estimated" : "ai";
    case "web":
      return webCheck(e, ctx, claim)?.label ?? "ai";
    case "platform":
      // (R1) Public counts of a few top posts, read once: a good guess at best, never a checked fact.
      return ctx.signals?.some((x) => x.id === e.signalId) ? "estimated" : "ai";
  }
}

/** The label of a finding: the best its evidence supports, never above what the agent proposed. No evidence: an AI
 *  suggestion. */
export function labelFor(evidence: readonly Evidence[], ctx: EvidenceContext, opts: { claim?: string; proposed?: ResearchLabel } = {}): ResearchLabel {
  let best = evidence.reduce<ResearchLabel>((l, e) => higherLabel(l, evidenceLabel(e, ctx, opts.claim ?? "")), "ai");
  // (R3) a finding that rests even in part on what the customer's own browser read (platform signals, the page's own
  // insights page) is never a checked fact: ESTIMATED at most, whatever else it cites
  if (browserDerived(evidence, ctx)) best = lowerLabel(best, "estimated");
  return opts.proposed ? lowerLabel(best, opts.proposed) : best;
}

/** (R3) Whether a finding cites anything read in the customer's own browser (a platform signal, or an own insight read
 *  on the platform's insights page). */
export function browserDerived(evidence: readonly Evidence[], ctx: EvidenceContext): boolean {
  return evidence.some((e) => (e.kind === "platform" && !!ctx.signals?.some((x) => x.id === e.signalId)) || (e.kind === "own" && !!ctx.insights.find((x) => x.id === e.insightId && !x.undone)?.browser));
}

const host = (url: string) => normalizeUrl(url).split("/")[0];

/** The sources shown in the Why? drawer: only what code could read back (a web page among the results, an insight,
 *  a holiday of the calendar). */
export function sourcesFor(evidence: readonly Evidence[], ctx: EvidenceContext): ResearchSource[] {
  const out: ResearchSource[] = [];
  for (const e of evidence) {
    if (e.kind === "own") {
      const i = ctx.insights.find((x) => x.id === e.insightId && !x.undone);
      if (i) out.push(i.browser ? { kind: "own", title: `From your browser: ${i.title}`, browser: true } : { kind: "own", title: `Your results: ${i.title}` });
    } else if (e.kind === "calendar") {
      const h = ctx.holidays.find((x) => x.id === e.holidayId);
      if (h) out.push({ kind: "calendar", title: `${h.name} (holiday calendar of your market)`, date: h.date });
    } else if (e.kind === "platform") {
      const g = ctx.signals?.find((x) => x.id === e.signalId);
      if (g && !out.some((s) => s.kind === "platform" && s.title.endsWith(g.title))) out.push({ kind: "platform", title: `From your browser: ${g.title}`, ...(g.url ? { url: g.url } : {}), date: g.readAt.slice(0, 10) });
    } else {
      const r = resultFor(e.url, ctx);
      if (!r) continue;
      // (A4 fix) A quote is shown only when code found it on the live page; the date is the page's own when it gives one.
      // (A5 fix) A page that doesn't hold the quoted words is no source at all (kept for audit by `rejectedOf`).
      const check = e.kind === "web" ? pageCheckOf(e, ctx) : undefined;
      if (check === "not_found") continue;
      const quote = e.kind === "web" && check === "found" ? e.quote.trim().slice(0, 300) : undefined;
      const date = pageFor(r.url, ctx)?.published ?? r.date;
      if (!out.some((s) => s.url === r.url && s.quote === quote)) out.push({ kind: "web", title: r.title || host(r.url), url: r.url, date, ...(quote ? { quote } : {}), ...(check ? { check } : {}) });
    }
  }
  return out;
}

/** (A5 fix) The web quotes code opened the live page for and could not find on it: stored for audit, never shown as
 *  evidence. */
export function rejectedOf(evidence: readonly Evidence[], ctx: EvidenceContext): { url: string; quote: string }[] {
  return evidence.filter((e): e is Extract<Evidence, { kind: "web" }> => e.kind === "web" && !!resultFor(e.url, ctx) && pageCheckOf(e, ctx) === "not_found").map((e) => ({ url: e.url, quote: e.quote.slice(0, 500) }));
}

export const AI_IDEA_BASIS = "An idea from the AI, not a measured fact.";
/** (A5 fix) The basis of a finding whose cited page didn't hold the quoted words. */
export const UNCONFIRMED_BASIS = "We couldn't confirm this on the cited page, so it's shown as an idea from the AI, not as research.";

/** What the label is based on, in a few words ("Quoted from example.com", "Based on 3 public pages"). Said from the
 *  evidence itself, so it stays true when the agent proposed a lower label than the evidence allows. */
export function basisFor(evidence: readonly Evidence[], ctx: EvidenceContext, label: ResearchLabel, claim = ""): string {
  if (label === "ai") return rejectedOf(evidence, ctx).length ? UNCONFIRMED_BASIS : AI_IDEA_BASIS;
  const comp = evidence.filter((e) => e.kind === "competitor" && resultFor(e.url, ctx)) as Extract<Evidence, { kind: "competitor" }>[];
  const own = evidence.find((e): e is Extract<Evidence, { kind: "own" }> => e.kind === "own" && ctx.insights.some((i) => i.id === e.insightId && !i.undone));
  const cal = evidence.find((e) => e.kind === "calendar" && ctx.holidays.some((h) => h.id === e.holidayId));
  const plat = evidence.filter((e): e is Extract<Evidence, { kind: "platform" }> => e.kind === "platform").map((e) => ctx.signals?.find((x) => x.id === e.signalId)).filter((x): x is NonNullable<typeof x> => !!x);
  if (own) {
    const i = ctx.insights.find((x) => x.id === own.insightId)!;
    // (R3) the platform's own insights page, read in the customer's browser
    if (i.browser) return `From your browser: ${i.title} (what the platform's own insights page shows). An estimate to keep checking against your own results, not a promise of reach.`;
    if (i.label !== "verified") return `From your own results, on a few posts so far: ${i.title}`;
    // (A4 fix) The AI may rate a finding lower than its evidence; the basis then says so instead of implying more.
    return label === "verified" ? `From your own results (5 or more posts on each side): ${i.title}` : `From your own results (5 or more posts on each side), rated as an estimate to be careful: ${i.title}`;
  }
  if (cal) return "The holiday calendar of your market.";
  if (plat.length) {
    const posts = plat.reduce((n, g) => n + g.posts, 0);
    const read = `Read in your own browser: ${posts} public top ${posts === 1 ? "post" : "posts"} and their counts on ${plat.map((g) => g.title).join(", ")}. A few posts, read once: an estimate, not a promise of reach.`;
    // (R3) the web agrees: both are named, the web part as code saw it on the page
    const web = webPart(evidence, ctx, claim);
    return web ? `${read} Also on the web: ${web}` : read;
  }
  if (comp.length) {
    const posts = comp.reduce((n, c) => n + (c.posts ?? 0), 0);
    return posts ? `Based on ${posts} public posts on ${comp.length} ${comp.length === 1 ? "page" : "pages"}.` : `Based on ${comp.length} public ${comp.length === 1 ? "page" : "pages"}.`;
  }
  return webPart(evidence, ctx, claim);
}

/** The web sources' part of a basis, said from what code itself saw on the live page ("" when none). */
function webPart(evidence: readonly Evidence[], ctx: EvidenceContext, claim: string): string {
  const web = evidence.filter((e): e is Extract<Evidence, { kind: "web" }> => e.kind === "web" && !!resultFor(e.url, ctx) && pageCheckOf(e, ctx) !== "not_found");
  if (!web.length) return "";
  // (A4 fix) The most telling reason first.
  const checks = web.map((e) => ({ e, c: webCheck(e, ctx, claim)! }));
  const ok = checks.find((x) => x.c.why === "ok");
  if (ok) return `Quoted from ${host(ok.e.url)}: we opened the page and found these words, with the figure, on it.`;
  const order: WebCheck["why"][] = ["second_hand", "figure_missing", "no_figure", "not_found", "unreachable", "not_checked"];
  const { e, c } = [...checks].sort((a, b) => order.indexOf(a.c.why) - order.indexOf(b.c.why))[0];
  return webBasis(host(e.url), c);
}

/* ---------- (R3) where a finding comes from ---------- */

/** Where a finding's evidence was read: the customer's own browser (platform signals, the page's own insights), the
 *  web, the business's own results, or the market's holiday calendar. */
export type ResearchOrigin = "browser" | "web" | "own" | "calendar";
export const ORIGIN_TEXT: Record<ResearchOrigin, string> = { browser: "From your browser", web: "From the web", own: "Your results", calendar: "Holiday calendar" };

/** The origins of a finding's checked sources, in their order (none for an AI suggestion: it has no source). */
export function originsOf(sources: readonly ResearchSource[] | undefined, label?: ResearchLabel): ResearchOrigin[] {
  if (label === "ai") return [];
  const out: ResearchOrigin[] = [];
  for (const s of sources ?? []) {
    const o: ResearchOrigin = s.kind === "platform" || (s.kind === "own" && s.browser) ? "browser" : s.kind;
    if (!out.includes(o)) out.push(o);
  }
  return out;
}

/** One web source's basis in plain words (why it is or isn't VERIFIED). */
export function webBasis(h: string, c: WebCheck): string {
  switch (c.why) {
    case "ok":
      return `Quoted from ${h}: we opened the page and found these words, with the figure, on it.`;
    case "second_hand":
      return `From ${h}, which credits the figure to ${c.credited}. It isn't from their own page, so it isn't verified.`;
    case "figure_missing":
      return `From ${h}: we found the quoted words on the page, but not the figure this finding states.`;
    case "no_figure":
      // (A5 fix) The quote may hold figures while the finding states none: say which side has no figure.
      return c.quoteFigures
        ? `From ${h}: we found the quoted words on the page, but the finding itself states no figure we could check against them, so this is an estimate.`
        : `From ${h}: we found the quoted words on the page, but they give no figure we could check, so this is an estimate.`;
    case "not_found":
      return `From ${h}: we opened the page but couldn't find the quoted words on it, so this isn't verified.`;
    case "unreachable":
      return `From ${h}: we couldn't open the page to check the quote, so this isn't verified.`;
    case "not_checked":
      return `From ${h}: we didn't open this page to check the quote (we check up to ${RESEARCH_PAGE_CHECKS} pages a run), so this isn't verified.`;
  }
}

/** "How sure are we?" in the Why? drawer, true to what the sources are: only "we counted" for the business's own
 *  numbers, only "we found these words" for a web quote code found on the live page. */
export function howSure(label: ResearchLabel, sources: readonly ResearchSource[] | undefined): string {
  if (label === "ai") return "AI suggestion means this is an idea, not a measured fact. Try it and we will measure how it does.";
  const has = (k: ResearchSource["kind"]) => !!sources?.some((s) => s.kind === k);
  if (label === "verified") {
    if (sources?.some((s) => s.kind === "web" && s.check === "found")) return "Verified means we opened the page ourselves and found these exact words, with the figure, on it. You can check it yourself.";
    if (has("own")) return "Verified means we counted your own posts' real numbers, with 5 or more posts on each side.";
    if (has("calendar")) return "Verified means the date comes from your market's holiday calendar.";
    return "Verified means it comes from a source we can name. You can check it yourself.";
  }
  // (R3) the platform's own insights page, read in the customer's browser
  if (sources?.some((s) => s.kind === "own" && s.browser) && !sources.some((s) => s.kind === "own" && !s.browser)) return "Estimated means it comes from what the platform's own insights page showed in your browser: a good hint, not a checked fact, and never a promise of reach.";
  if (has("own")) return "Estimated means it comes from your own results but isn't a checked fact yet, so the real effect could be bigger or smaller.";
  if (has("platform")) return "Estimated means your browser read these public posts and their counts on the platform: what did well for others, not a promise for you.";
  if (has("web")) return "Estimated means the source supports this only in part (see below), so treat it as a good guess, not a checked fact.";
  return "Estimated means the evidence is partial, so treat it as a good guess, not a checked fact.";
}

export const confidenceFor = (label: ResearchLabel): "High" | "Medium" | "Try it" => (label === "verified" ? "High" : label === "estimated" ? "Medium" : "Try it");

/** The one-line source the list and older clients show. */
export function sourceLine(sources: readonly ResearchSource[], label: ResearchLabel): string {
  if (!sources.length) return label === "ai" ? "AI suggestion" : "";
  const s = sources[0];
  const rest = sources.length > 1 ? ` (+${sources.length - 1} more)` : "";
  if (s.kind === "platform") return `${s.title}${s.date ? ` · ${s.date}` : ""}${rest}`;
  if (s.kind === "web" && s.url) return `${s.title} · ${host(s.url)}${s.date ? ` · ${s.date}` : ""}${rest}`;
  return `${s.title}${rest}`;
}

/** A content mix that adds up to 100 (whole numbers, at most 6 pillars, no empty ones), with the pillar names of what
 *  the business sells (BT1; missing = goods). */
export function normalizeMix(mix: readonly { pillar: string; percent: number }[], businessType?: string): { pillar: string; percent: number }[] {
  const seen = new Map<string, number>();
  for (const m of mix) {
    // (A5 re-test) The registry's pillar names and case ("styling" → "Styling").
    const name = m.pillar.trim() ? normalizePillar(m.pillar, [], businessType) : "";
    if (!name || !(m.percent > 0)) continue;
    seen.set(name, (seen.get(name) ?? 0) + m.percent);
  }
  const rows = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const total = rows.reduce((n, [, p]) => n + p, 0);
  if (!total) return [];
  const out = rows.map(([pillar, p]) => ({ pillar, percent: Math.floor((p / total) * 100), rest: ((p / total) * 100) % 1 }));
  let left = 100 - out.reduce((n, r) => n + r.percent, 0);
  for (const r of [...out].sort((a, b) => b.rest - a.rest)) if (left-- > 0) r.percent++;
  return out.filter((r) => r.percent > 0).map(({ pillar, percent }) => ({ pillar, percent }));
}

/** The ISO week number of a date (YYYY-MM-DD), the report's "week N". */
export function researchWeek(date: string): number {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 864e5 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}

/** The offer words (any registry language) and percentages a text states. */
function offerTerms(text: string): { words: Set<string>; percents: Set<string> } {
  const words = new Set<string>();
  for (const f of allLanguageFacts()) {
    let t = text;
    for (const n of f.notOffers) t = t.replace(new RegExp(escRe(n), "giu"), " ");
    for (const w of f.offers) if (wordHit(t, [w])) words.add(fold(w));
  }
  const percents = new Set([...text.matchAll(/(\d+(?:[.,]\d+)?)\s?[%٪﹪％]|[%٪﹪％]\s?(\d+(?:[.,]\d+)?)/gu)].map((m) => m[1] ?? m[2]));
  return { words, percents };
}

/** (A4 fix) An idea may use the offer the owner set, but never invent another: its offer words and percentages must all
 *  be in the set offer ("Winter sale: 20% off" backs "Winter sale lookbook", not "Free shipping weekend").
 *  `software` (BT1): a software business's own free trial is no offer. */
export function offerIdeaFits(idea: string, offer: string | null | undefined, software?: SoftwareFacts | null): boolean {
  if (!announcesOffer(idea, software)) return true;
  if (!offer || !offerBacked({ offers: offer })) return false;
  const want = offerTerms(software?.trial ? withoutTrial(idea) : idea);
  const have = offerTerms(offer);
  return [...want.words].every((w) => have.words.has(w)) && [...want.percents].every((p) => have.percents.has(p));
}

/** (A5 fix) Whether an idea fits one of the offers the owner set (each on its own: terms of two offers don't mix). */
export const offerIdeaFitsAny = (idea: string, offers: readonly string[], software?: SoftwareFacts | null): boolean => (announcesOffer(idea, software) ? offers.some((o) => offerIdeaFits(idea, o, software)) : true);

/** The research ideas the planner may make: no offer or giveaway nobody set (A3's rule; with offers set, only one of
 *  them), no duplicates, short. (A9 follow-up) Each is a post idea: a time or a call to action is cut out of it
 *  ("Gift post at 20:00", "DM us to order"), and when too little is left the next of `fallbacks` (post ideas code made
 *  from the business's own products) takes its place. `software` (BT1): what a software business's own words back (its
 *  trial is no offer, and an idea with a shop-only word is left out). */
export function cleanIdeas(ideas: readonly string[], max = 4, offer: string | readonly string[] | null = null, fallbacks: readonly string[] = [], software: SoftwareFacts | null = null): string[] {
  const offers = offer == null ? [] : typeof offer === "string" ? [offer] : [...offer];
  const out: string[] = [];
  const spare = [...fallbacks];
  for (const raw0 of ideas) {
    const check = ideaTitleCheck(raw0);
    const raw = check.problem ? (check.cleaned ?? spare.shift() ?? "") : raw0;
    const t = raw.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").slice(0, 80);
    const ok = offers.length ? offers.some((o) => plannable(t, { offers: o, software }) && offerIdeaFits(t, o, software)) : plannable(t, { offers: "", software }) && offerIdeaFits(t, null, software);
    if (t && ok && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/* ---------- campaigns: status from the dates, and the offer the owner set ---------- */

/** (A4 fix) A campaign's status from its dates (code, at read time): a draft until its start date, active from its start
 *  to its end date, then finished. A campaign stored as finished stays finished. Paused is a separate flag. */
export function campaignStatusOn(c: { status: string; start: string; end: string }, today: string): Campaign["status"] {
  if (c.status === "finished") return "finished";
  if (today > c.end) return "finished";
  return today >= c.start ? "active" : "draft";
}

/** Days ahead research looks at a campaign that hasn't started (teasers for it are fine). */
export const CAMPAIGN_LOOKAHEAD_DAYS = 14;

/** The campaigns research and planning read: running now or starting within CAMPAIGN_LOOKAHEAD_DAYS, not paused. */
export function liveCampaigns<T extends { status: string; start: string; end: string; paused?: boolean | null }>(list: readonly T[], today: string, soon: string): T[] {
  return list.filter((c) => !c.paused && campaignStatusOn(c, today) !== "finished" && c.start <= soon);
}

export type SetOffer = { text: string; campaignId: string };

/** (A5 fix) Every offer the owner set through a live campaign: only a campaign whose name or goal states an explicit
 *  offer with a value ("20% off coats", "free shipping") counts; "Holiday Sale" with the goal "Sell more of these
 *  products" sets none. Ordered deterministically: the earliest start first, then the name, then the id. */
export function campaignOffers(list: readonly { id: string; name: string; goal: string; start?: string }[]): SetOffer[] {
  return list
    .filter((x) => explicitOffer(`${x.name} · ${x.goal}`))
    .sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((c) => ({ text: `${c.name}${c.goal ? `: ${c.goal}` : ""}`, campaignId: c.id }));
}

/** The first offer the owner set (see `campaignOffers`), or null. */
export const campaignOffer = (list: readonly { id: string; name: string; goal: string; start?: string }[]): SetOffer | null => campaignOffers(list)[0] ?? null;

/** (A5 fix) The offer an idea uses, among those set (the first that backs all its offer words), or null. */
export const offerForIdea = (idea: string, offers: readonly SetOffer[], software?: SoftwareFacts | null): SetOffer | null => offers.find((o) => offerIdeaFits(idea, o.text, software) && offerBacked({ offers: o.text })) ?? null;

/* ---------- relevance: the season and the calendar ---------- */

const NORTH: Season[] = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "winter"];
const FLIP: Record<Season, Season> = { winter: "summer", summer: "winter", spring: "autumn", autumn: "spring" };

/** The season on a date (YYYY-MM-DD) where the market is; null when the region has none worth naming. */
export function seasonOn(date: string, seasons: RegionSeasons | null | undefined): Season | null {
  if (seasons !== "north" && seasons !== "south") return null;
  const s = NORTH[Number(date.slice(5, 7)) - 1];
  return seasons === "north" ? s : FLIP[s];
}

/** Days before a season starts from which a text may already be about it. */
export const SEASON_LEAD_DAYS = 42;

/** (A4 fix) The season a text is about when that season isn't the market's now (nor the next one, starting within
 *  SEASON_LEAD_DAYS), and the text names no season that is: a summer trend in a northern December. Product names are
 *  left out ("Summer Linen Dress" is a name). Season words come from the language registry. */
export function offSeason(text: string, today: string, seasons: RegionSeasons | null | undefined, products: readonly string[] = [], opts: { items?: boolean } = {}): Season | null {
  const now = seasonOn(today, seasons);
  if (!now) return null;
  const ahead = new Date(`${today}T00:00:00Z`);
  ahead.setUTCDate(ahead.getUTCDate() + SEASON_LEAD_DAYS);
  const soon = seasonOn(ahead.toISOString().slice(0, 10), seasons);
  let t = text;
  for (const p of products) if (p.trim()) t = t.replace(new RegExp(escRe(p.trim()), "giu"), " ");
  const hit = new Set<Season>();
  for (const f of allLanguageFacts()) for (const s of Object.keys(f.seasons) as Season[]) if (wordHit(t, f.seasons[s])) hit.add(s);
  // (A6 fix) A product's kind can name its season ("Swim Shorts"): read only for products, from the registry's lists.
  if (opts.items) for (const f of allLanguageFacts()) for (const [s, items] of Object.entries(f.seasonItems ?? {}) as [Season, string[]][]) if (wordHit(t, items)) hit.add(s);
  if (!hit.size || hit.has(now) || (soon && hit.has(soon))) return null;
  return [...hit][0];
}

/** A hashtag's words ("#SummerCollection" → "Summer Collection"). */
const tagWords = (tag: string) => tag.replace(/^#+/, "").replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2").replace(/[_-]+/g, " ");

type SeasonProduct = { name: string; tags?: readonly string[]; category?: string; type?: string };
const productText = (p: SeasonProduct) => [p.name, ...(p.tags ?? []), p.category ?? "", p.type ?? ""].join(" · ");

/** (A5 fix) A product is out of season when its name, tags or category name another season than the market's now (or
 *  the next one): a "Summer Linen Dress" in a northern December. (A6 fix) Or when they name a kind of product that
 *  belongs to another season (the registry's `seasonItems`): "Swim Shorts" in a northern December. */
export const offSeasonProduct = (p: SeasonProduct, date: string, seasons: RegionSeasons | null | undefined): boolean => !!offSeason(productText(p), date, seasons, [], { items: true });

/** (A5 fix) Words that only out-of-season products use ("linen" when only the summer dress is linen), so a hashtag like
 *  #LinenSeason is out of season too. Words of 4+ letters; words an in-season product shares don't count. */
export function offSeasonWords(products: readonly SeasonProduct[], date: string, seasons: RegionSeasons | null | undefined): Set<string> {
  const words = (p: SeasonProduct) => new Set(fold(productText(p)).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4));
  const off = new Set<string>();
  const on = new Set<string>();
  for (const p of products) for (const w of words(p)) (offSeasonProduct(p, date, seasons) ? off : on).add(w);
  for (const w of on) off.delete(w);
  return off;
}

/** (A5 fix) A hashtag about another season ("#SummerCollection" in a northern December), or one that uses a word only
 *  out-of-season products use (`offWords`). */
export function offSeasonTag(tag: string, date: string, seasons: RegionSeasons | null | undefined, offWords: ReadonlySet<string> = new Set()): boolean {
  if (!seasonOn(date, seasons)) return false;
  const words = tagWords(tag);
  if (offSeason(words, date, seasons)) return true;
  const flatTag = fold(tag.replace(/^#+/, ""));
  return [...offWords].some((w) => fold(words).split(/[^\p{L}\p{N}]+/u).includes(w) || flatTag.startsWith(w));
}

/** (A4 fix) A holiday of the market's calendar the text names although it is far away (not within the look-ahead),
 *  e.g. Black Friday in mid-December: null when none. `far`: the calendar's holidays outside the window. */
export function farHoliday(text: string, near: readonly string[], far: readonly string[]): string | null {
  const t = flat(text);
  const named = (n: string) => t.includes(flat(n)) || t.includes(flat(n).replace(/'/g, ""));
  if (near.some(named)) return null;
  return far.find(named) ?? null;
}

/** A finding may state a figure ("searches rose 40%"): that's a statistic, not an offer. Its offer and giveaway words
 *  still follow A3's rule (none unless the business set one). Null when it's fine, else the reason. (BT1) For a software
 *  business a finding may talk about trials (the market's, a competitor's): it says nothing about its own. */
export function findingOfferProblem(text: string, offers = "", software: SoftwareFacts | null = null): string | null {
  const t = text.replace(/\d+(?:[.,]\d+)?\s?[%٪﹪％]|[%٪﹪％]\s?\d+(?:[.,]\d+)?/gu, " ");
  return ideaOfferProblem(software ? withoutTrial(t) : t, { offers, software });
}

const FALLBACK_WHY: Record<ResearchFallback, string> = { off: "the AI is off", cap: "the AI budget is used up", failed: "the AI couldn’t finish the research just now" };

/** (A4 fix) The toast after Run again, saying what really happened: a new AI report (how many findings changed), the
 *  kept report of this week (and why no new one), or the simple version (and why). */
export function researchRunToast(before: Pick<ResearchReport, "findings"> | null, after: Pick<ResearchReport, "findings" | "by" | "fallback">): { text: string; changed: number } {
  const had = new Set((before?.findings ?? []).map((f) => f.title));
  const changed = after.findings.filter((f) => !had.has(f.title)).length;
  if (after.fallback && after.by === "ai") return { text: `No new research: ${FALLBACK_WHY[after.fallback]}, so this week’s report stays.`, changed: 0 };
  if (after.fallback) return { text: `Simple version made: ${FALLBACK_WHY[after.fallback]}.`, changed };
  return { text: `Research updated · ${changed ? `${changed} ${changed === 1 ? "finding" : "findings"} changed` : "same findings as before"}`, changed };
}

const SIMPLE_VERSION: Record<ResearchFallback, { why: string; then?: string }> = {
  off: { why: "the AI is off" },
  cap: { why: "the AI budget is used up" },
  failed: { why: "the AI couldn't finish this week's research", then: " Try Run again later." },
};
/** Why the report is the simple version, and what it comes from. `many` (BT1): what the business sells ("products",
 *  "plans and features"). */
export const researchFallbackText = (fallback: ResearchFallback, many = "products"): string => {
  const { why, then = "" } = SIMPLE_VERSION[fallback];
  return `Simple version: ${why}, so this report comes from your holiday calendar, your own results and your ${many}.${then}`;
};

/* ---------- the code-made simple version ---------- */

export type StandInInput = {
  country: string;
  today: string;
  /** Holidays of the market pack in the coming weeks (dated), the nearest first. */
  holidays: readonly { id: string; name: string; date: string; idea: string }[];
  insights: readonly { id: string; label: ResearchLabel; title: string; evidence: string; undone?: boolean; browser?: boolean }[];
  /** Products that may be promoted (in stock or stock not given). */
  products: readonly string[];
  /** The last report's content mix (kept when there is one). */
  lastMix?: readonly { pillar: string; percent: number }[];
  fmtDate: (date: string) => string;
  /** (R1) Platform signal groups read in the customer's browser this week (newest reads). */
  signals?: readonly SignalGroup[];
  /** (BT1) The business type (what it sells decides the ideas; missing = goods) and what a software business's own
   *  words back. */
  businessType?: string;
  software?: SoftwareFacts | null;
};

export type ResearchDraftFinding = Omit<ResearchReport["findings"][number], "id"> & { evidence: Evidence[]; rejected?: { url: string; quote: string }[] };
export type ResearchDraft = {
  week: number;
  region: string;
  top: ResearchReport["top"] & { evidence: Evidence[] };
  findings: ResearchDraftFinding[];
  competitors: (ResearchReport["competitors"][number] & { evidence: Evidence[] })[];
  mix: ResearchReport["mix"];
  /** Every web source of the run (URL, title, date). */
  sources: ResearchSource[];
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** (R1) The signal groups a simple report turns into findings: a clear leading format on 3+ posts, at most 2. */
export function signalFindingGroups(groups: readonly SignalGroup[]): SignalGroup[] {
  return groups.filter((g) => leadingFormat(g)).slice(0, 2);
}

/** The simple version: the market pack's holidays (verified), the workspace's own insights (their B10 labels) and
 *  ideas for products in stock (AI suggestions). Never a competitor or a trend it can't show. */
export function standInResearch(i: StandInInput): ResearchDraft {
  const groups = i.signals ?? [];
  const ctx: EvidenceContext = { insights: i.insights, results: [], holidays: i.holidays, signals: groups };
  const finding = (topic: ResearchDraftFinding["topic"], title: string, detail: string, evidence: Evidence[]): ResearchDraftFinding => {
    const label = labelFor(evidence, ctx);
    // (A5 fix) An AI suggestion shows no source as backing it.
    const sources = label === "ai" ? [] : sourcesFor(evidence, ctx);
    return { label, topic, title, detail, source: sourceLine(sources, label), confidence: confidenceFor(label), sources, basis: basisFor(evidence, ctx, label), evidence };
  };
  const findings: ResearchDraftFinding[] = [];
  for (const h of i.holidays.slice(0, 3)) findings.push(finding("Seasonal", `${h.name} is on ${i.fmtDate(h.date)}`, h.idea, [{ kind: "calendar", holidayId: h.id }]));
  for (const x of i.insights.filter((x) => !x.undone).slice(0, 3)) findings.push(finding("Audience", x.title, x.evidence, [{ kind: "own", insightId: x.id }]));
  // (R1) What leads the top posts on the niche's pages, counted by code from what the browser read (ESTIMATED).
  for (const g of signalFindingGroups(groups)) {
    const lead = leadingFormat(g)!;
    findings.push(finding("Trends", `${cap(formatWord(lead.format, lead.count))} are ${lead.count} of the ${g.posts} top posts on ${g.title}`, `${g.medianLikes !== null ? `A typical one had ${g.medianLikes} likes. ` : ""}Worth trying ${formatWord(lead.format, 2)} this week; reach isn't promised.`, [{ kind: "platform", signalId: g.id }]));
  }
  const { show, productIdeas: ideaTexts } = businessKind(i.businessType).planner;
  for (const p of i.products.slice(0, 2)) findings.push(finding("Trends", withProduct(show.title, p), show.detail, []));

  const productIdeas = i.products.slice(0, 2).flatMap((p) => ideaTexts.map((t) => withProduct(t, p)));
  const h = i.holidays[0];
  const own = i.insights.find((x) => !x.undone);
  const topEvidence: Evidence[] = h ? [{ kind: "calendar", holidayId: h.id }] : own ? [{ kind: "own", insightId: own.id }] : [];
  const topLabel = labelFor(topEvidence, ctx);
  const topSources = sourcesFor(topEvidence, ctx);
  const top = {
    label: topLabel,
    title: h ? `${h.name} is on ${i.fmtDate(h.date)}. Plan your posts for it now.` : own ? own.title : show.headline,
    ideas: cleanIdeas([...(h ? [h.idea] : []), ...productIdeas, show.behind], 3, null, [], i.software ?? null),
    source: sourceLine(topSources, topLabel),
    sources: topSources,
    basis: basisFor(topEvidence, ctx, topLabel),
    evidence: topEvidence,
  };
  const mix = i.lastMix?.length ? normalizeMix(i.lastMix, i.businessType) : normalizeMix(plannerPillars(i.businessType).map((pillar) => ({ pillar, percent: 1 })), i.businessType);
  return { week: researchWeek(i.today), region: i.country, top, findings, competitors: [], mix, sources: [] };
}
