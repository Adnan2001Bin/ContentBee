/* Research rules (A4, specs/ai/architecture.md §9): the honest labels, set by code from the evidence the research
   agent returns, and the code-made simple version that stands in when the AI is off, over budget or failing.
   Pure: the API, the worker, the mock and the tests share it.

   VERIFIED   own analytics the code reads back with B10's verified label (5+ posts a side), a holiday of the
              market pack's calendar on its date, or a web source whose quoted text code finds in the search or fetch
              result with every number of the claim in it.
   ESTIMATED  partial evidence: own analytics with 3–4 posts, a competitor's public page, a web source whose quote
              is not found or lacks the claim's number.
   AI SUGGESTION  everything without evidence. The model may propose a label; code only lowers it. */
import type { ResearchFallback, ResearchLabel, ResearchReport, ResearchSource } from "../types";
import { ideaOfferProblem, plannable } from "./facts";
import { PLANNER_PILLARS } from "./posts";

export const LABEL_RANK: Record<ResearchLabel, number> = { ai: 0, estimated: 1, verified: 2 };
const BY_RANK: ResearchLabel[] = ["ai", "estimated", "verified"];
export const lowerLabel = (a: ResearchLabel, b: ResearchLabel): ResearchLabel => BY_RANK[Math.min(LABEL_RANK[a], LABEL_RANK[b])];
export const higherLabel = (a: ResearchLabel, b: ResearchLabel): ResearchLabel => BY_RANK[Math.max(LABEL_RANK[a], LABEL_RANK[b])];

/** What a finding stands on, after code resolved the agent's references. */
export type Evidence =
  | { kind: "own"; insightId: string }
  | { kind: "web"; url: string; quote: string }
  | { kind: "competitor"; url: string; posts?: number }
  | { kind: "calendar"; holidayId: string };

/** A search or fetch result as code holds it: `text` is every quoted passage and excerpt the provider returned. */
export type WebResult = { url: string; title: string; date: string | null; text: string };

export type EvidenceContext = {
  insights: readonly { id: string; label: ResearchLabel; title: string; undone?: boolean }[];
  results: readonly WebResult[];
  holidays: readonly { id: string; name: string; date: string }[];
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

/** The label one piece of evidence can carry for a claim. */
export function evidenceLabel(e: Evidence, ctx: EvidenceContext, claim = ""): ResearchLabel {
  switch (e.kind) {
    case "own": {
      const i = ctx.insights.find((x) => x.id === e.insightId && !x.undone);
      return i ? i.label : "ai";
    }
    case "calendar":
      return ctx.holidays.some((h) => h.id === e.holidayId) ? "verified" : "ai";
    case "competitor":
      return resultFor(e.url, ctx) ? "estimated" : "ai";
    case "web": {
      const r = resultFor(e.url, ctx);
      if (!r) return "ai";
      if (!quoteFound(e.quote, r.text)) return "estimated";
      const said = new Set(numbersIn(e.quote));
      return numbersIn(claim).every((n) => said.has(n)) ? "verified" : "estimated";
    }
  }
}

/** The label of a finding: the best its evidence supports, never above what the agent proposed. No evidence: an AI
 *  suggestion. */
export function labelFor(evidence: readonly Evidence[], ctx: EvidenceContext, opts: { claim?: string; proposed?: ResearchLabel } = {}): ResearchLabel {
  const best = evidence.reduce<ResearchLabel>((l, e) => higherLabel(l, evidenceLabel(e, ctx, opts.claim ?? "")), "ai");
  return opts.proposed ? lowerLabel(best, opts.proposed) : best;
}

const host = (url: string) => normalizeUrl(url).split("/")[0];

/** The sources shown in the Why? drawer: only what code could read back (a web page among the results, an insight,
 *  a holiday of the calendar). */
export function sourcesFor(evidence: readonly Evidence[], ctx: EvidenceContext): ResearchSource[] {
  const out: ResearchSource[] = [];
  for (const e of evidence) {
    if (e.kind === "own") {
      const i = ctx.insights.find((x) => x.id === e.insightId && !x.undone);
      if (i) out.push({ kind: "own", title: `Your results: ${i.title}` });
    } else if (e.kind === "calendar") {
      const h = ctx.holidays.find((x) => x.id === e.holidayId);
      if (h) out.push({ kind: "calendar", title: `${h.name} (holiday calendar of your market)`, date: h.date });
    } else {
      const r = resultFor(e.url, ctx);
      if (!r) continue;
      const quote = e.kind === "web" && quoteFound(e.quote, r.text) ? e.quote.trim().slice(0, 300) : undefined;
      if (!out.some((s) => s.url === r.url && s.quote === quote)) out.push({ kind: "web", title: r.title || host(r.url), url: r.url, date: r.date, ...(quote ? { quote } : {}) });
    }
  }
  return out;
}

/** What the label is based on, in a few words ("Quoted from example.com", "Based on 3 public pages"). Said from the
 *  evidence itself, so it stays true when the agent proposed a lower label than the evidence allows. */
export function basisFor(evidence: readonly Evidence[], ctx: EvidenceContext, label: ResearchLabel, claim = ""): string {
  if (label === "ai") return "An idea from the AI, not a measured fact.";
  const comp = evidence.filter((e) => e.kind === "competitor" && resultFor(e.url, ctx)) as Extract<Evidence, { kind: "competitor" }>[];
  const own = evidence.find((e): e is Extract<Evidence, { kind: "own" }> => e.kind === "own" && ctx.insights.some((i) => i.id === e.insightId && !i.undone));
  const cal = evidence.find((e) => e.kind === "calendar" && ctx.holidays.some((h) => h.id === e.holidayId));
  if (own) {
    const i = ctx.insights.find((x) => x.id === own.insightId)!;
    return i.label === "verified" ? `From your own results (5 or more posts on each side): ${i.title}` : `From your own results, on a few posts so far: ${i.title}`;
  }
  if (cal) return "The holiday calendar of your market.";
  if (comp.length) {
    const posts = comp.reduce((n, c) => n + (c.posts ?? 0), 0);
    return posts ? `Based on ${posts} public posts on ${comp.length} ${comp.length === 1 ? "page" : "pages"}.` : `Based on ${comp.length} public ${comp.length === 1 ? "page" : "pages"}.`;
  }
  const web = evidence.filter((e): e is Extract<Evidence, { kind: "web" }> => e.kind === "web" && !!resultFor(e.url, ctx));
  if (web.length) {
    const hosts = (list: typeof web) => [...new Set(list.map((e) => host(e.url)))].join(", ");
    const found = web.filter((e) => quoteFound(e.quote, resultFor(e.url, ctx)!.text));
    if (!found.length) return `From ${hosts(web)}; the quoted words couldn't be found on the page.`;
    const exact = found.filter((e) => evidenceLabel(e, ctx, claim) === "verified");
    return exact.length ? `Quoted from ${hosts(found)}.` : `From ${hosts(found)}, without the exact figure in the quote.`;
  }
  return "";
}

export const confidenceFor = (label: ResearchLabel): "High" | "Medium" | "Try it" => (label === "verified" ? "High" : label === "estimated" ? "Medium" : "Try it");

/** The one-line source the list and older clients show. */
export function sourceLine(sources: readonly ResearchSource[], label: ResearchLabel): string {
  if (!sources.length) return label === "ai" ? "AI suggestion" : "";
  const s = sources[0];
  const rest = sources.length > 1 ? ` (+${sources.length - 1} more)` : "";
  if (s.kind === "web" && s.url) return `${s.title} · ${host(s.url)}${s.date ? ` · ${s.date}` : ""}${rest}`;
  return `${s.title}${rest}`;
}

/** A content mix that adds up to 100 (whole numbers, at most 6 pillars, no empty ones). */
export function normalizeMix(mix: readonly { pillar: string; percent: number }[]): { pillar: string; percent: number }[] {
  const seen = new Map<string, number>();
  for (const m of mix) {
    const name = m.pillar.trim().slice(0, 40);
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

/** The research ideas the planner may make: no offer or giveaway nobody set (A3's rule), no duplicates, short. */
export function cleanIdeas(ideas: readonly string[], max = 4): string[] {
  const out: string[] = [];
  for (const raw of ideas) {
    const t = raw.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").slice(0, 80);
    if (t && plannable(t) && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** A finding may state a figure ("searches rose 40%"): that's a statistic, not an offer. Its offer and giveaway words
 *  still follow A3's rule (none unless the business set one). Null when it's fine, else the reason. */
export function findingOfferProblem(text: string, offers = ""): string | null {
  return ideaOfferProblem(text.replace(/\d+(?:[.,]\d+)?\s?[%٪﹪％]|[%٪﹪％]\s?\d+(?:[.,]\d+)?/gu, " "), { offers });
}

export const RESEARCH_FALLBACK_TEXT: Record<ResearchFallback, string> = {
  off: "Simple version: the AI is off, so this report comes from your holiday calendar, your own results and your products.",
  cap: "Simple version: the AI budget is used up, so this report comes from your holiday calendar, your own results and your products.",
  failed: "Simple version: the AI couldn't finish this week's research, so this report comes from your holiday calendar, your own results and your products. Try Run again later.",
};

/* ---------- the code-made simple version ---------- */

export type StandInInput = {
  country: string;
  today: string;
  /** Holidays of the market pack in the coming weeks (dated), the nearest first. */
  holidays: readonly { id: string; name: string; date: string; idea: string }[];
  insights: readonly { id: string; label: ResearchLabel; title: string; evidence: string; undone?: boolean }[];
  /** Products that may be promoted (in stock or stock not given). */
  products: readonly string[];
  /** The last report's content mix (kept when there is one). */
  lastMix?: readonly { pillar: string; percent: number }[];
  fmtDate: (date: string) => string;
};

export type ResearchDraftFinding = Omit<ResearchReport["findings"][number], "id"> & { evidence: Evidence[] };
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

/** The simple version: the market pack's holidays (verified), the workspace's own insights (their B10 labels) and
 *  ideas for products in stock (AI suggestions). Never a competitor or a trend it can't show. */
export function standInResearch(i: StandInInput): ResearchDraft {
  const ctx: EvidenceContext = { insights: i.insights, results: [], holidays: i.holidays };
  const finding = (topic: ResearchDraftFinding["topic"], title: string, detail: string, evidence: Evidence[]): ResearchDraftFinding => {
    const label = labelFor(evidence, ctx);
    const sources = sourcesFor(evidence, ctx);
    return { label, topic, title, detail, source: sourceLine(sources, label), confidence: confidenceFor(label), sources, basis: basisFor(evidence, ctx, label), evidence };
  };
  const findings: ResearchDraftFinding[] = [];
  for (const h of i.holidays.slice(0, 3)) findings.push(finding("Seasonal", `${h.name} is on ${i.fmtDate(h.date)}`, h.idea, [{ kind: "calendar", holidayId: h.id }]));
  for (const x of i.insights.filter((x) => !x.undone).slice(0, 3)) findings.push(finding("Audience", x.title, x.evidence, [{ kind: "own", insightId: x.id }]));
  for (const p of i.products.slice(0, 2)) findings.push(finding("Trends", `Show the ${p} in use`, "A close look at the product, how it is used and what people ask about it.", []));

  const productIdeas = i.products.slice(0, 2).flatMap((p) => [`${p} up close`, `Questions people ask about the ${p}`]);
  const h = i.holidays[0];
  const own = i.insights.find((x) => !x.undone);
  const topEvidence: Evidence[] = h ? [{ kind: "calendar", holidayId: h.id }] : own ? [{ kind: "own", insightId: own.id }] : [];
  const topLabel = labelFor(topEvidence, ctx);
  const topSources = sourcesFor(topEvidence, ctx);
  const top = {
    label: topLabel,
    title: h ? `${h.name} is on ${i.fmtDate(h.date)}. Plan your posts for it now.` : own ? own.title : "Show your products in use this week.",
    ideas: cleanIdeas([...(h ? [h.idea] : []), ...productIdeas, "Behind the scenes of the business"], 3),
    source: sourceLine(topSources, topLabel),
    sources: topSources,
    basis: basisFor(topEvidence, ctx, topLabel),
    evidence: topEvidence,
  };
  const mix = i.lastMix?.length ? normalizeMix(i.lastMix) : normalizeMix(PLANNER_PILLARS.map((pillar) => ({ pillar, percent: 1 })));
  return { week: researchWeek(i.today), region: i.country, top, findings, competitors: [], mix, sources: [] };
}
