/* The research agent (A4, specs/ai/architecture.md §9). Two metered calls: the web search (SearchProvider, at most
   AI_RESEARCH_MAX_SEARCHES searches; plain results with URL, title, date and quoted text) and one structured answer
   that turns the sources, the business's own results (B10 insights), the market pack's holidays, its products and
   campaigns into the weekly report. Code decides afterwards: references are resolved to evidence, labels are set by
   `labelFor` (lowered, never raised), sources shown only when code can read them back, competitors kept only when
   their own public page is among the results (ESTIMATED at best), ideas pass A3's offer rule, the mix adds up to 100.
   (A4 fix) A web quote counts only when code finds it on the LIVE page, read by our own safe page reader (at most
   RESEARCH_PAGE_CHECKS pages a run, $0), with the claim's figure in it, first-hand; findings about another season, a
   far-away holiday or that the model itself says don't fit the business are dropped. */
import { audienceWord, unbackedPeopleClaim, type SoftwareFacts } from "@contentbee/shared/rules/facts";
import { businessKind, withProduct } from "@contentbee/shared/rules/business-kind";
import { cleanIdeas, findingOfferProblem, confidenceFor, basisFor, farHoliday, labelFor, lowerLabel, normalizeMix, normalizeUrl, numbersIn, offSeason, rejectedOf, RESEARCH_PAGE_CHECKS, researchWeek, sourceLine, sourcesFor, type Evidence, type EvidenceContext, type PageCheck, type ResearchDraft, type ResearchDraftFinding, type WebResult } from "@contentbee/shared/rules/research";
import type { RegionSeasons } from "@contentbee/shared/markets/types";
import { signalLine, type SignalGroup } from "@contentbee/shared/rules/trends";
import type { ResearchLabel, ResearchSource } from "@contentbee/shared/types";
import type { CallRef, Meter } from "../meter";
import { researchPromptVersion, ResearchAnswerSchema, ResearchAnswerSignalsSchema, researchInput, researchMaxTokens, researchSystem, searchBrief, signalBlock, type ResearchAnswer } from "../prompts/research";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import { callSearch, type SearchProvider, type SearchResult } from "../search";
import { AiError, type LlmRequest } from "../types";
import type { PageFetcher } from "../web";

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
  /** `browser` (R3): an insight made from the page's own insights read in the business's browser (R2, `audience:*`). */
  insights: { id: string; label: ResearchLabel; title: string; evidence: string; undone?: boolean; browser?: boolean }[];
  holidays: { id: string; name: string; date: string; idea: string }[];
  /** A date (YYYY-MM-DD) as the interface language writes it for the region (Intl, code). */
  fmtDate?: (date: string) => string;
  products: string[];
  /** Campaigns running now or starting soon (`when`: "from 20 December", written by code). */
  campaigns: { name: string; goal: string; when?: string }[];
  offer: string | null;
  /** (A5 fix) Every explicit offer the owner set (one per campaign, in a fixed order); `offer` is them in one line. */
  offers?: string[];
  lastMix: { pillar: string; percent: number }[];
  /** (A4 fix) Which seasons the market has (pack region), and the season now in words ("winter"). */
  seasons?: RegionSeasons | null;
  season?: string | null;
  /** (A4 fix) The calendar's holidays that are not within the look-ahead (a finding about one is dropped). */
  farHolidays?: string[];
  /** (R1) Platform signal groups the business's own browser read this week (newest first). */
  signals?: SignalGroup[];
  /** (BT1) The business type (what it sells decides the pillars and the ideas code makes; missing = goods) and, for one
   *  that sells software, what its own words back and whom it is for: the same agent looks for software topics. */
  businessType?: string;
  software?: SoftwareFacts | null;
  audience?: string;
};

export type ResearchRun = { draft: ResearchDraft; searches: number; model: string; provider: string; searchFailed: boolean; pagesChecked: number };

/** Runs the search and the analysis. Throws AiError (a cap before any call, or the analysis failing). A search that
 *  fails (not a cap) leaves the analysis to the business's own data. */
export async function runResearch(rt: Runner & { search: SearchProvider | null; researchMaxSearches: number; checkPage?: PageFetcher | null }, ref: CallRef, f: ResearchFacts, brain: string, opts: { signal?: AbortSignal } = {}): Promise<ResearchRun> {
  let results: SearchResult[] = [];
  let searches = 0;
  let searchFailed = false;
  if (rt.search && rt.researchMaxSearches > 0) {
    try {
      const s = await callSearch(rt as { search: SearchProvider; meter: Meter }, ref, {
        task: "research.run",
        brief: searchBrief({ business: f.business, country: f.country, products: f.products, holidays: f.holidays.map((h) => `${h.name} (${h.date})`), today: f.today, season: f.season ?? null, ...(f.software ? { software: true, audience: f.audience ?? "" } : {}) }),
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
  const signals = (f.signals ?? []).slice(0, 8);
  const day = (iso: string) => (f.fmtDate ? f.fmtDate(iso.slice(0, 10)) : iso.slice(0, 10));
  const signalLines = signals.map((g, i) => signalLine(`P${i + 1}`, g, day));
  // (R3) the trend analyst: platform signals and/or the page's own insights from the browser; neither → research-4 as before
  const trend = signalLines.length > 0 || insights.some((i) => i.browser);
  const res = await callLlm(rt, ref, {
    task: "research.run",
    promptVersion: researchPromptVersion(trend, !!f.software),
    model: "research",
    effort: "medium",
    system: researchSystem(trend, !!f.software),
    brain,
    cache: "long",
    input: [
      {
        text: researchInput({
          today: f.today,
          ...(f.fmtDate ? { todayText: f.fmtDate(f.today) } : {}),
          country: f.country,
          season: f.season ?? null,
          uiLanguage: f.uiLanguage,
          insights: insights.map((x, i) => ({ ref: `I${i + 1}`, title: x.title, evidence: x.evidence, label: x.label, ...(x.browser ? { browser: true } : {}) })),
          holidays: holidays.map((h, i) => ({ ref: `H${i + 1}`, name: h.name, when: f.fmtDate ? f.fmtDate(h.date) : h.date, idea: h.idea })),
          products: f.products.slice(0, 12),
          campaigns: f.campaigns.slice(0, 4),
          offer: f.offer,
          lastMix: f.lastMix,
          sources: sources.map(({ ref: id, r }) => ({ ref: id, url: r.url, title: r.title, date: r.date })),
          signalLines,
          ...(f.software ? { forSoftware: { trial: f.software.trial, pillars: businessKind(f.businessType).planner.week.filter((p, i, all) => all.indexOf(p) === i) } } : {}),
        }),
      },
      ...(signalBlock(signalLines) ? [signalBlock(signalLines)!] : []),
      ...sources.map(({ ref: id, r }) => ({ untrusted: r.quotes.join("\n").slice(0, 4_000), source: `${id} ${r.url}` })),
    ],
    schema: trend ? ResearchAnswerSignalsSchema : ResearchAnswerSchema,
    maxOutputTokens: researchMaxTokens,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  const read = sources.map(({ ref: id, r }) => ({ id, url: r.url, title: r.title, date: r.date, text: r.quotes.join("\n") }));
  // (A4 fix) Open the cited pages ourselves (live, not the search engine's copy) to check the quotes.
  const pages = await checkPages(rt.checkPage ?? null, citedUrls(res.value, read), opts.signal);
  const draft = toDraft(res.value, { results: read, insights, holidays, f, pages, signals });
  return { draft, searches, model: res.model, provider: res.provider, searchFailed, pagesChecked: pages.length };
}

/** The web pages the answer quotes, in the order they matter (the top opportunity, then the findings), at most
 *  RESEARCH_PAGE_CHECKS. */
export function citedUrls(a: ResearchAnswer, results: readonly { url: string }[]): string[] {
  const out: string[] = [];
  for (const e of [...a.top.evidence, ...a.findings.flatMap((x) => x.evidence)]) {
    const id = e.ref.trim().toUpperCase();
    const r = id.startsWith("S") ? results[Number(id.slice(1)) - 1] : undefined;
    if (r && e.quote.trim() && !out.some((u) => normalizeUrl(u) === normalizeUrl(r.url))) out.push(r.url);
    if (out.length >= RESEARCH_PAGE_CHECKS) break;
  }
  return out;
}

/** Reads each page with our own safe page reader (in parallel; a page that fails is "unreachable"). */
export async function checkPages(read: PageFetcher | null, urls: readonly string[], signal?: AbortSignal): Promise<PageCheck[]> {
  if (!read || signal?.aborted) return [];
  return Promise.all(
    urls.slice(0, RESEARCH_PAGE_CHECKS).map(async (url) => {
      try {
        const p = await read(url);
        return { url, text: p.text, published: p.published ?? null };
      } catch {
        return { url, text: null, published: null };
      }
    }),
  );
}

type Ctx = { results: (WebResult & { id: string })[]; insights: ResearchFacts["insights"]; holidays: ResearchFacts["holidays"]; f: ResearchFacts; pages?: PageCheck[]; signals?: SignalGroup[] };

/** The answer as a report draft, decided by code (exported for the tests). */
export function toDraft(a: ResearchAnswer, c: Ctx): ResearchDraft {
  const ctx: EvidenceContext = { insights: c.insights, results: c.results, holidays: c.holidays, pages: c.pages ?? [], signals: c.signals ?? [] };
  const resolve = (refs: ResearchAnswer["top"]["evidence"]): Evidence[] => {
    const out: Evidence[] = [];
    for (const e of refs) {
      const id = e.ref.trim().toUpperCase();
      const n = Number(id.slice(1)) - 1;
      if (id.startsWith("S") && c.results[n]) out.push({ kind: "web", url: c.results[n].url, quote: e.quote, ...(e.attributedTo?.trim() ? { attributedTo: e.attributedTo.trim() } : {}) });
      else if (id.startsWith("I") && c.insights[n]) out.push({ kind: "own", insightId: c.insights[n].id });
      else if (id.startsWith("H") && c.holidays[n]) out.push({ kind: "calendar", holidayId: c.holidays[n].id });
      else if (id.startsWith("P") && c.signals?.[n]) out.push({ kind: "platform", signalId: c.signals[n].id });
    }
    return out;
  };
  // A claim's offer words are checked like A3's ideas: none unless the business set an offer.
  const offers = c.f.offers ?? (c.f.offer ? [c.f.offer] : []);
  const software = c.f.software ?? null;
  const { productIdeas, show } = businessKind(c.f.businessType).planner;
  const allowed = (t: string) => !findingOfferProblem(t, offers.join(" · "), software);
  // (A4 fix) Relevance by code: no other season than the market's (product names don't count), no far-away holiday.
  const near = c.holidays.map((h) => h.name);
  const fitsNow = (t: string) => !offSeason(t, c.f.today, c.f.seasons ?? null, c.f.products) && !farHoliday(t, near, c.f.farHolidays ?? []);

  // (A5 re-test) What a finding's evidence measured, as text: the quotes, the own results' titles and evidence, the
  // holidays. A sentence about people may only say what is in it (no device, motive or way of shopping it doesn't name).
  const measured = (ev: Evidence[]) =>
    ev
      .map((e) => (e.kind === "web" ? e.quote : e.kind === "own" ? ((i) => (i ? `${i.title} ${i.evidence}` : ""))(c.insights.find((i) => i.id === e.insightId)) : e.kind === "calendar" ? (c.holidays.find((h) => h.id === e.holidayId)?.name ?? "") : e.kind === "platform" ? (c.signals?.find((g) => g.id === e.signalId)?.title ?? "") : ""))
      .join(" · ");
  const findings: ResearchDraftFinding[] = [];
  for (const x of a.findings) {
    const title = x.title.replace(/\s+/g, " ").trim().slice(0, 160);
    const detail = x.detail.replace(/\s+/g, " ").trim().slice(0, 400);
    if (!title || !allowed(`${title} ${detail}`)) continue;
    if (x.fitsBusiness === false || x.fitsSeason === false || !fitsNow(`${title} ${detail}`)) continue;
    const evidence = resolve(x.evidence);
    let label = labelFor(evidence, ctx, { claim: `${title} ${detail}`, proposed: x.label });
    // Competitor findings are about public pages: ESTIMATED at best.
    if (x.topic === "Competitors") label = lowerLabel(label, "estimated");
    // (A5 fix) A quote its page didn't hold backs nothing: the finding is an AI suggestion (the quote and URL are kept
    // for audit only), and one that states a figure on it is dropped.
    const rejected = rejectedOf(evidence, ctx);
    if (label === "ai" && rejected.length && numbersIn(`${title} ${detail}`).length) continue;
    // (A5 fix) Without evidence, research never says how customers behave: such a title (or an audience finding) is
    // dropped, and such a sentence leaves the detail.
    let text = detail;
    if (label === "ai") {
      if (x.topic === "Audience" || audienceWord(title)) continue;
      text = detail.split(/(?<=[.!?])\s+/).filter((t) => t && !audienceWord(t)).join(" ");
    }
    // (A5 re-test) Whatever the label, a label covers only what the evidence measured: a title that says more about
    // people than that is dropped, and such a sentence leaves the detail ("Your customers shop on their phones in the
    // evening" on "posts at 20:00 reach more people").
    const ev = measured(evidence);
    if (unbackedPeopleClaim(title, ev)) continue;
    text = text.split(/(?<=[.!?])\s+/).filter((t) => t && !unbackedPeopleClaim(t, ev)).join(" ");
    // (A5 fix) An AI suggestion shows no source as backing it.
    const sources = label === "ai" ? [] : sourcesFor(evidence, ctx);
    findings.push({ label, topic: x.topic, title, detail: text, source: sourceLine(sources, label), confidence: confidenceFor(label), sources, basis: basisFor(evidence, ctx, label, `${title} ${text}`), evidence, ...(rejected.length ? { rejected } : {}) });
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
  const topFirst = topTitle ? labelFor(topEvidence, ctx, { claim: topTitle, proposed: a.top.label }) : "ai";
  // (A5 fix) A top claim whose figure rests on a quote its page didn't hold is not shown; nor one about customers
  // without evidence.
  const topRejected = (topFirst === "ai" && (rejectedOf(topEvidence, ctx).length > 0 && numbersIn(topTitle).length > 0 || !!audienceWord(topTitle))) || !!unbackedPeopleClaim(topTitle, measured(topEvidence));
  const topOk = topTitle && allowed(topTitle) && fitsNow(topTitle) && !topRejected;
  const fallbackTop = findings[0];
  const topLabel = topOk ? topFirst : (fallbackTop?.label ?? "ai");
  const topSources = topOk ? (topLabel === "ai" ? [] : sourcesFor(topEvidence, ctx)) : (fallbackTop?.sources ?? []);
  // Idea chips become idea posts: the planner's rule applies (an offer or giveaway idea needs its campaign first).
  // (A4 fix) With an offer set, ideas may use that offer (only it); the season rule applies to ideas too.
  // (A9 follow-up) an idea titled after a time or a call to action gives way to a post idea about a product
  const spare = c.f.products.slice(0, 3).map((p) => withProduct(productIdeas[0], p));
  const ideas = cleanIdeas(a.top.ideas.filter(fitsNow), 4, offers, spare, software);
  const top = {
    label: topLabel,
    title: topOk ? topTitle : (fallbackTop?.title ?? show.headline),
    ideas: ideas.length ? ideas : cleanIdeas(spare.slice(0, 2), 4, null, [], software),
    source: sourceLine(topSources, topLabel),
    sources: topSources,
    basis: topOk ? basisFor(topEvidence, ctx, topLabel, topTitle) : (fallbackTop?.basis ?? ""),
    evidence: topOk ? topEvidence : (fallbackTop?.evidence ?? []),
  };

  const mix = normalizeMix(a.mix, c.f.businessType);
  const used = new Set([...findings.flatMap((x) => x.sources ?? []), ...topSources].filter((s) => s.url).map((s) => normalizeUrl(s.url!)));
  const sources: ResearchSource[] = c.results.filter((r) => used.has(normalizeUrl(r.url)) || competitors.some((x) => x.url === r.url)).map((r) => ({ kind: "web", title: r.title, url: r.url, date: r.date }));
  return { week: researchWeek(c.f.today), region: c.f.country, top, findings, competitors, mix: mix.length ? mix : normalizeMix(c.f.lastMix, c.f.businessType), sources };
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
 *  number is on the live page), one finding quotes words that are not in the source (code lowers it), one stands on the
 *  first own result, one on the first holiday, a summer trend and a nail-art one (code drops both outside summer / as
 *  not fitting), a competitor from the third source, and one idea proposes a giveaway (code drops it when no offer is
 *  set). (BT1) For software: its own kinds of ideas, plus a shop's one, which code drops. */
export function fakeResearchAnswer(req: LlmRequest<unknown>): ResearchAnswer {
  const t = textOf(req);
  const firstQuote = (id: string) => {
    const block = req.input.find((p) => "untrusted" in p && p.source.startsWith(`${id} `)) as { untrusted: string } | undefined;
    return block?.untrusted.split("\n")[0]?.trim() ?? "";
  };
  const has = (id: string) => new RegExp(`^- ${id}[: (]`, "m").test(t);
  const findings: ResearchAnswer["findings"] = [];
  if (has("S1")) findings.push({ topic: "Trends", title: firstQuote("S1").replace(/\.$/, ""), detail: "Show the fabric up close in a short video.", evidence: [{ ref: "S1", quote: firstQuote("S1"), attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true });
  if (has("S2")) findings.push({ topic: "Trends", title: "Gift guides are up 75% this month", detail: "A gift guide post can help.", evidence: [{ ref: "S2", quote: "Gift guides are up 75% this month.", attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true });
  // (A5 fix) Another quote the live page doesn't hold, without a figure: kept as an AI suggestion with no source.
  if (has("S2")) findings.push({ topic: "Trends", title: "Gift guides are popular again", detail: "A gift guide post can help.", evidence: [{ ref: "S2", quote: "Gift guides are popular again this season.", attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true });
  if (has("I1")) findings.push({ topic: "Audience", title: "Your audience responds to this", detail: "Keep doing it.", evidence: [{ ref: "I1", quote: "", attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true });
  // (R1) a platform signal: the leading format on the first signal page (ESTIMATED at most)
  if (has("P1")) findings.push({ topic: "Trends", title: "Reels lead the top posts on your niche's pages", detail: "Try a short Reel with a clear first line this week.", evidence: [{ ref: "P1", quote: "", attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true });
  // (R3) the trend analyst: the web and the browser agree (both cited); code keeps it ESTIMATED (no figure checked)
  if (has("P1") && has("S1")) findings.push({ topic: "Trends", title: "Short videos of the product are what the web and your niche's top posts show", detail: "Film the product up close in a short Reel.", evidence: [{ ref: "S1", quote: firstQuote("S1"), attributedTo: "" }, { ref: "P1", quote: "", attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true });
  // (R3) an own result read in the business's own browser (the platform's insights page): ESTIMATED at most
  const browserIns = t.match(/^- (I\d+) \([a-z]+, read in the business's own browser\): ([^.\n]+)/m);
  if (browserIns) findings.push({ topic: "Audience", title: browserIns[2].trim(), detail: "Plan the week's posts for those hours.", evidence: [{ ref: browserIns[1], quote: "", attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true });
  if (has("H1")) findings.push({ topic: "Seasonal", title: "A holiday is coming", detail: "Plan a post for it.", evidence: [{ ref: "H1", quote: "", attributedTo: "" }], label: "verified", fitsBusiness: true, fitsSeason: true });
  // Out of season for a market in its winter or spring (code drops it), and one the model itself says doesn't fit.
  findings.push({ topic: "Trends", title: "Summer beach looks are trending", detail: "Show light outfits for hot days.", evidence: [], label: "ai", fitsBusiness: true, fitsSeason: true });
  findings.push({ topic: "Trends", title: "Nail art reels get saved", detail: "Close-ups of nail designs.", evidence: [], label: "ai", fitsBusiness: false, fitsSeason: true });
  findings.push({ topic: "Trends", title: "Behind-the-scenes posts feel personal", detail: "An idea worth trying.", evidence: [], label: "verified", fitsBusiness: true, fitsSeason: true });
  const software = /^Free trial: /m.test(t);
  return {
    top: { title: has("S1") ? firstQuote("S1").replace(/\.$/, "") : software ? "Show what your software does" : "Show your products in use", ideas: software ? ["How to plan a week in ten minutes", "Free delivery this week", "The old way or one shared plan"] : ["Fabric close-up video", "Giveaway: win a dress", "How to style it"], evidence: has("S1") ? [{ ref: "S1", quote: firstQuote("S1"), attributedTo: "" }] : [], label: "verified" },
    findings,
    competitors: has("S3") ? [{ name: "Rival Boutique", sourceRef: "S3", formats: "Try-on videos", themes: "New arrivals", postsPerWeek: 1 }] : [{ name: "Made Up Shop", sourceRef: "S9", formats: "Reels", themes: "Sales", postsPerWeek: 7 }],
    mix: software
      ? [
          { pillar: "feature spotlight", percent: 40 },
          { pillar: "How-to", percent: 35 },
          { pillar: "Tips", percent: 20 },
        ]
      : [
          { pillar: "Product", percent: 50 },
          { pillar: "Styling", percent: 30 },
          { pillar: "Behind the scenes", percent: 15 },
        ],
  };
}
