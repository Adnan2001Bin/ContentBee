/* The research agent (A4, specs/ai/architecture.md §9). Two metered calls: the web search (SearchProvider, at most
   AI_RESEARCH_MAX_SEARCHES searches; plain results with URL, title, date and quoted text) and one structured answer
   that turns the sources, the business's own results (B10 insights), the market pack's holidays, its products and
   campaigns into the weekly report. Code decides afterwards: references are resolved to evidence, labels are set by
   `labelFor` (lowered, never raised), sources shown only when code can read them back, competitors kept only when
   their own public page is among the results (ESTIMATED at best), ideas pass A3's offer rule, the mix adds up to 100. */
import { cleanIdeas, findingOfferProblem, confidenceFor, basisFor, labelFor, lowerLabel, normalizeMix, normalizeUrl, researchWeek, sourceLine, sourcesFor, type Evidence, type EvidenceContext, type ResearchDraft, type ResearchDraftFinding, type WebResult } from "@contentbee/shared/rules/research";
import type { ResearchLabel, ResearchSource } from "@contentbee/shared/types";
import type { CallRef, Meter } from "../meter";
import { RESEARCH_PROMPT_VERSION, ResearchAnswerSchema, researchInput, researchMaxTokens, researchSystem, searchBrief, type ResearchAnswer } from "../prompts/research";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import { callSearch, type SearchProvider, type SearchResult } from "../search";
import { AiError, type LlmRequest } from "../types";

export type ResearchFacts = {
  today: string;
  /** The region's description ("United States") and ISO country code / time zone for the search. */
  country: string;
  countryCode?: string;
  timezone?: string;
  uiLanguage: string;
  /** The language the business writes in (its first caption language): the pages the search prefers. */
  language: string;
  /** One line about the business (from the brain: what it sells, for whom). */
  business: string;
  insights: { id: string; label: ResearchLabel; title: string; evidence: string; undone?: boolean }[];
  holidays: { id: string; name: string; date: string; idea: string }[];
  /** A date (YYYY-MM-DD) as the interface language writes it for the region (Intl, code). */
  fmtDate?: (date: string) => string;
  products: string[];
  campaigns: { name: string; goal: string }[];
  offer: string | null;
  lastMix: { pillar: string; percent: number }[];
};

export type ResearchRun = { draft: ResearchDraft; searches: number; model: string; provider: string; searchFailed: boolean };

/** Runs the search and the analysis. Throws AiError (a cap before any call, or the analysis failing). A search that
 *  fails (not a cap) leaves the analysis to the business's own data. */
export async function runResearch(rt: Runner & { search: SearchProvider | null; researchMaxSearches: number }, ref: CallRef, f: ResearchFacts, brain: string, opts: { signal?: AbortSignal } = {}): Promise<ResearchRun> {
  let results: SearchResult[] = [];
  let searches = 0;
  let searchFailed = false;
  if (rt.search && rt.researchMaxSearches > 0) {
    try {
      const s = await callSearch(rt as { search: SearchProvider; meter: Meter }, ref, {
        task: "research.run",
        brief: searchBrief({ business: f.business, country: f.country, products: f.products, holidays: f.holidays.map((h) => `${h.name} (${h.date})`), today: f.today }),
        maxSearches: rt.researchMaxSearches,
        location: { ...(f.countryCode ? { country: f.countryCode } : {}), ...(f.timezone ? { timezone: f.timezone } : {}) },
        language: f.language,
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      results = s.results;
      searches = s.usage.searches;
    } catch (e) {
      if (e instanceof AiError && e.kind === "cap") throw e;
      searchFailed = true;
    }
  }
  const sources = results.map((r, i) => ({ ref: `S${i + 1}`, r }));
  const insights = f.insights.filter((i) => !i.undone).slice(0, 8);
  const holidays = f.holidays.slice(0, 6);
  const res = await callLlm(rt, ref, {
    task: "research.run",
    promptVersion: RESEARCH_PROMPT_VERSION,
    model: "writer",
    effort: "medium",
    system: researchSystem(),
    brain,
    cache: "long",
    input: [
      {
        text: researchInput({
          today: f.today,
          ...(f.fmtDate ? { todayText: f.fmtDate(f.today) } : {}),
          country: f.country,
          uiLanguage: f.uiLanguage,
          insights: insights.map((x, i) => ({ ref: `I${i + 1}`, title: x.title, evidence: x.evidence, label: x.label })),
          holidays: holidays.map((h, i) => ({ ref: `H${i + 1}`, name: h.name, when: f.fmtDate ? f.fmtDate(h.date) : h.date, idea: h.idea })),
          products: f.products.slice(0, 12),
          campaigns: f.campaigns.slice(0, 4),
          offer: f.offer,
          lastMix: f.lastMix,
          sources: sources.map(({ ref: id, r }) => ({ ref: id, url: r.url, title: r.title, date: r.date })),
        }),
      },
      ...sources.map(({ ref: id, r }) => ({ untrusted: r.quotes.join("\n").slice(0, 4_000), source: `${id} ${r.url}` })),
    ],
    schema: ResearchAnswerSchema,
    maxOutputTokens: researchMaxTokens,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  const draft = toDraft(res.value, { results: sources.map(({ ref: id, r }) => ({ id, url: r.url, title: r.title, date: r.date, text: r.quotes.join("\n") })), insights, holidays, f });
  return { draft, searches, model: res.model, provider: res.provider, searchFailed };
}

type Ctx = { results: (WebResult & { id: string })[]; insights: ResearchFacts["insights"]; holidays: ResearchFacts["holidays"]; f: ResearchFacts };

/** The answer as a report draft, decided by code (exported for the tests). */
export function toDraft(a: ResearchAnswer, c: Ctx): ResearchDraft {
  const ctx: EvidenceContext = { insights: c.insights, results: c.results, holidays: c.holidays };
  const resolve = (refs: ResearchAnswer["top"]["evidence"]): Evidence[] => {
    const out: Evidence[] = [];
    for (const e of refs) {
      const id = e.ref.trim().toUpperCase();
      const n = Number(id.slice(1)) - 1;
      if (id.startsWith("S") && c.results[n]) out.push({ kind: "web", url: c.results[n].url, quote: e.quote });
      else if (id.startsWith("I") && c.insights[n]) out.push({ kind: "own", insightId: c.insights[n].id });
      else if (id.startsWith("H") && c.holidays[n]) out.push({ kind: "calendar", holidayId: c.holidays[n].id });
    }
    return out;
  };
  // A claim's offer words are checked like A3's ideas: none unless the business set an offer.
  const allowed = (t: string) => !findingOfferProblem(t, c.f.offer ?? "");

  const findings: ResearchDraftFinding[] = [];
  for (const x of a.findings) {
    const title = x.title.replace(/\s+/g, " ").trim().slice(0, 160);
    const detail = x.detail.replace(/\s+/g, " ").trim().slice(0, 400);
    if (!title || !allowed(`${title} ${detail}`)) continue;
    const evidence = resolve(x.evidence);
    let label = labelFor(evidence, ctx, { claim: `${title} ${detail}`, proposed: x.label });
    // Competitor findings are about public pages: ESTIMATED at best.
    if (x.topic === "Competitors") label = lowerLabel(label, "estimated");
    const sources = sourcesFor(evidence, ctx);
    findings.push({ label, topic: x.topic, title, detail, source: sourceLine(sources, label), confidence: confidenceFor(label), sources, basis: basisFor(evidence, ctx, label, `${title} ${detail}`), evidence });
    if (findings.length >= 8) break;
  }

  const competitors: ResearchDraft["competitors"] = [];
  for (const x of a.competitors) {
    const n = Number(x.sourceRef.trim().toUpperCase().replace(/^S/, "")) - 1;
    const r = c.results[n];
    if (!r || !x.name.trim()) continue;
    const posts = x.postsPerWeek != null && x.postsPerWeek > 0 && x.postsPerWeek < 100 ? Math.round(x.postsPerWeek * 10) / 10 : 0;
    const evidence: Evidence[] = [{ kind: "competitor", url: r.url, ...(posts ? { posts } : {}) }];
    const label = lowerLabel(labelFor(evidence, ctx), "estimated");
    competitors.push({ name: x.name.trim().slice(0, 80), handle: handleOf(r.url), postsPerWeek: posts, formats: x.formats.trim().slice(0, 120), themes: x.themes.trim().slice(0, 160), followers: 0, engagementRate: 0, label, basis: `From their public page (${handleOf(r.url)}).`, url: r.url, evidence });
    if (competitors.length >= 4) break;
  }

  const topEvidence = resolve(a.top.evidence);
  const topTitle = a.top.title.replace(/\s+/g, " ").trim().slice(0, 200);
  const topOk = topTitle && allowed(topTitle);
  const fallbackTop = findings[0];
  const topLabel = topOk ? labelFor(topEvidence, ctx, { claim: topTitle, proposed: a.top.label }) : (fallbackTop?.label ?? "ai");
  const topSources = topOk ? sourcesFor(topEvidence, ctx) : (fallbackTop?.sources ?? []);
  // Idea chips become idea posts: the planner's rule applies (an offer or giveaway idea needs its campaign first).
  const ideas = cleanIdeas(a.top.ideas);
  const top = {
    label: topLabel,
    title: topOk ? topTitle : (fallbackTop?.title ?? "Show your products in use this week."),
    ideas: ideas.length ? ideas : cleanIdeas(c.f.products.slice(0, 2).map((p) => `${p} up close`)),
    source: sourceLine(topSources, topLabel),
    sources: topSources,
    basis: topOk ? basisFor(topEvidence, ctx, topLabel, topTitle) : (fallbackTop?.basis ?? ""),
    evidence: topOk ? topEvidence : (fallbackTop?.evidence ?? []),
  };

  const mix = normalizeMix(a.mix);
  const used = new Set([...findings.flatMap((x) => x.sources ?? []), ...topSources].filter((s) => s.url).map((s) => normalizeUrl(s.url!)));
  const sources: ResearchSource[] = c.results.filter((r) => used.has(normalizeUrl(r.url)) || competitors.some((x) => x.url === r.url)).map((r) => ({ kind: "web", title: r.title, url: r.url, date: r.date }));
  return { week: researchWeek(c.f.today), region: c.f.country, top, findings, competitors, mix: mix.length ? mix : normalizeMix(c.f.lastMix), sources };
}

/** "@name" from a social profile URL, else the site's host. */
export function handleOf(url: string): string {
  const n = normalizeUrl(url);
  const [hostName, ...path] = n.split("?")[0].split("/");
  const first = path.find((p) => p && !/^(pages|people|p|profile\.php)$/i.test(p));
  return first && /(facebook|instagram|tiktok|threads|x|twitter|linkedin|youtube|pinterest)\./i.test(hostName) ? `@${first.replace(/^@/, "")}` : hostName;
}

/* ---------- fake answer (FakeLlm handler) ---------- */

/** Deterministic and built from the input: the top opportunity quotes the first source exactly (VERIFIED when its
 *  number is in the quote), one finding quotes words that are not in the source (code lowers it), one stands on the
 *  first own result, one on the first holiday, a competitor from the third source, and one idea proposes a giveaway
 *  (code drops it when no offer is set). */
export function fakeResearchAnswer(req: LlmRequest<unknown>): ResearchAnswer {
  const t = textOf(req);
  const firstQuote = (id: string) => {
    const block = req.input.find((p) => "untrusted" in p && p.source.startsWith(`${id} `)) as { untrusted: string } | undefined;
    return block?.untrusted.split("\n")[0]?.trim() ?? "";
  };
  const has = (id: string) => new RegExp(`^- ${id}[: (]`, "m").test(t);
  const findings: ResearchAnswer["findings"] = [];
  if (has("S1")) findings.push({ topic: "Trends", title: firstQuote("S1").replace(/\.$/, ""), detail: "Show the fabric up close in a short video.", evidence: [{ ref: "S1", quote: firstQuote("S1") }], label: "verified" });
  if (has("S2")) findings.push({ topic: "Trends", title: "Gift guides are up 75% this month", detail: "A gift guide post can help.", evidence: [{ ref: "S2", quote: "Gift guides are up 75% this month." }], label: "verified" });
  if (has("I1")) findings.push({ topic: "Audience", title: "Your audience responds to this", detail: "Keep doing it.", evidence: [{ ref: "I1", quote: "" }], label: "verified" });
  if (has("H1")) findings.push({ topic: "Seasonal", title: "A holiday is coming", detail: "Plan a post for it.", evidence: [{ ref: "H1", quote: "" }], label: "verified" });
  findings.push({ topic: "Trends", title: "Behind-the-scenes posts feel personal", detail: "An idea worth trying.", evidence: [], label: "verified" });
  return {
    top: { title: has("S1") ? firstQuote("S1").replace(/\.$/, "") : "Show your products in use", ideas: ["Fabric close-up video", "Giveaway: win a dress", "How to style it"], evidence: has("S1") ? [{ ref: "S1", quote: firstQuote("S1") }] : [], label: "verified" },
    findings,
    competitors: has("S3") ? [{ name: "Rival Boutique", sourceRef: "S3", formats: "Try-on videos", themes: "New arrivals", postsPerWeek: 1 }] : [{ name: "Made Up Shop", sourceRef: "S9", formats: "Reels", themes: "Sales", postsPerWeek: 7 }],
    mix: [
      { pillar: "Product", percent: 50 },
      { pillar: "Styling", percent: 30 },
      { pillar: "Behind the scenes", percent: 15 },
    ],
  };
}
