/* @live A4 (specs/ai/testing.md §6): one real research run, by hand only
   (`AI_LIVE=1 AI_LIVE_MAX_USD=0.50 pnpm --filter @contentbee/ai exec vitest run --config vitest.live.config.ts research`).
   Claude's web search (at most 3 searches) and the research agent on the writer model; what comes back goes through
   the same code as production: labels set by code from evidence it can read back, competitor notes only from public
   pages among the results (ESTIMATED at best), no offer or giveaway idea, a mix that adds up to 100. The search count
   and the cost are printed. AI_RECORD=1 saves the search results and the analysis answer. */
import { describe, expect, it } from "vitest";
import { normalizeUrl, quoteFound } from "@contentbee/shared/rules/research";
import { isGiveawayText, isOfferText } from "@contentbee/shared/rules/facts";
import { runResearch } from "../agents/research";
import type { SearchProvider } from "../search";
import type { LlmProvider } from "../types";
import { dollars, LIVE, livePages, liveProvider, liveSearch, meter, spentSoFar } from "./live-env";
import { RESEARCH_BRAIN, RESEARCH_FACTS as FACTS } from "./text-fixtures";


describe.skipIf(!LIVE)("@live A4: one research run with real web search", () => {
  let provider: LlmProvider;
  let search: SearchProvider | null = null;

  it("is configured from env (keys never printed)", () => {
    const live = liveProvider();
    provider = live.provider;
    search = liveSearch();
    console.log(`@live ${live.label} search=${search ? search.name : "none"}`);
    expect(search).not.toBeNull();
  });

  it("searches at most 3 times and code decides labels, sources and competitors", async () => {
    const r = await runResearch({ provider, meter, search, researchMaxSearches: 3, checkPage: livePages() }, { workspaceId: "live", memberId: null }, FACTS, RESEARCH_BRAIN);
    const d = r.draft;
    console.log(`@live A4 searches=${r.searches} searchFailed=${r.searchFailed} pagesChecked=${r.pagesChecked} findings=${d.findings.length} competitors=${d.competitors.length} sources=${d.sources.length} cost=${dollars(spentSoFar().costMicros)} (searches metered: ${spentSoFar().searches})`);
    for (const f of d.findings) console.log(`@live A4 [${f.label}] ${f.topic}: ${f.title} — ${f.basis ?? ""} ${f.sources?.map((s) => `${s.url ?? s.title} ${s.date ?? ""} ${s.check ?? ""}`).join(" ; ") ?? ""}`);
    console.log(`@live A4 top [${d.top.label}] ${d.top.title} | ideas: ${d.top.ideas.join(" / ")}`);
    for (const c of d.competitors) console.log(`@live A4 competitor ${c.name} ${c.url} (${c.label}) ${c.formats} · ${c.themes}`);
    expect(r.searches).toBeLessThanOrEqual(3);
    expect(r.pagesChecked).toBeLessThanOrEqual(5);
    expect(spentSoFar().searches).toBeLessThanOrEqual(3);
    expect(d.findings.length).toBeGreaterThan(0);
    const urls = new Set(d.sources.map((s) => normalizeUrl(s.url ?? "")));
    for (const f of d.findings) {
      // Every shown web source is a page the search returned; a VERIFIED web finding has its quote shown.
      for (const s of f.sources ?? []) if (s.kind === "web") expect(urls.has(normalizeUrl(s.url!))).toBe(true);
      // (A4 fix) A VERIFIED web finding: our reader found the quote on the live page, and the quote is shown.
      if (f.label === "verified" && f.sources?.every((s) => s.kind === "web")) expect(f.sources.some((s) => s.check === "found" && s.quote && quoteFound(s.quote, s.quote))).toBe(true);
      if (!f.sources?.length) expect(f.label).toBe("ai");
    }
    for (const c of d.competitors) {
      expect(c.label).not.toBe("verified");
      expect(urls.has(normalizeUrl(c.url!))).toBe(true);
      expect(c.followers).toBe(0);
    }
    for (const i of d.top.ideas) expect(isGiveawayText(i) || isOfferText(i)).toBe(false);
    expect(d.mix.reduce((n, m) => n + m.percent, 0)).toBe(100);
  });
});
