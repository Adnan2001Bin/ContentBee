/* A4 research agent on fakes (specs/ai/testing.md): the provider-neutral search (FakeSearch, the Claude adapter on
   hand-written HTTP answers), the metering of searches, and code deciding labels, sources, competitors, ideas and mix. */
import { describe, expect, it } from "vitest";
import type { Meter } from "../meter";
import { fakeResearchAnswer, handleOf, runResearch, toDraft, type ResearchFacts } from "../agents/research";
import { AnthropicSearch, pageDate, readResults } from "../providers/anthropic-search";
import { FakeLlm } from "../providers/fake";
import { researchInput, searchBrief, ResearchAnswerSchema } from "../prompts/research";
import { fakeHandlers } from "../runtime";
import { callSearch, cleanResults, FakeSearch, fakeResults, RecordedSearch } from "../search";
import { researchDue, weekStartInstant } from "../research-run";
import { AiError, type Usage } from "../types";

function memMeter(o: { refuse?: boolean } = {}) {
  const log: { reserved: number[]; recorded: Usage[]; released: number } = { reserved: [], recorded: [], released: 0 };
  const meter = {
    reserve: async (_r: unknown, _t: unknown, _p: unknown, _m: unknown, est: number) => {
      if (o.refuse) throw new AiError("cap", "This month's AI budget for this workspace is used up.", { retryable: false });
      log.reserved.push(est);
      return `r${log.reserved.length}`;
    },
    record: async (_r: unknown, _id: unknown, _m: unknown, u: Usage) => void log.recorded.push(u),
    release: async () => void log.released++,
  } as unknown as Meter;
  return { meter, log };
}
const ref = { workspaceId: "w", memberId: "m" };

const FACTS: ResearchFacts = {
  today: "2026-12-14",
  country: "United States",
  countryCode: "US",
  timezone: "America/Chicago",
  uiLanguage: "en",
  language: "en",
  business: "Fashion boutique. Light cotton clothes for women.",
  insights: [{ id: "ins-1", label: "verified", title: "Reels get 2× the reach of photos", evidence: "Based on 12 posts." }],
  holidays: [{ id: "christmas", name: "Christmas Day", date: "2026-12-25", idea: "Gift ideas" }],
  products: ["Linen Dress", "Cotton Tunic"],
  campaigns: [],
  offer: null,
  lastMix: [],
};

describe("the research agent on FakeLlm + FakeSearch", () => {
  it("searches at most AI_RESEARCH_MAX_SEARCHES times in the region, meters the searches, and code sets every label", async () => {
    const search = new FakeSearch();
    const { meter, log } = memMeter();
    const r = await runResearch({ provider: new FakeLlm(fakeHandlers()), meter, search, researchMaxSearches: 3 }, ref, FACTS, "BRAIN");
    expect(search.calls).toHaveLength(1);
    expect(search.calls[0]).toMatchObject({ maxSearches: 3, location: { country: "US", timezone: "America/Chicago" }, language: "en" });
    // Search + analysis: two reservations; the search's reservation covers every allowed search at $0.01.
    expect(log.reserved).toHaveLength(2);
    expect(log.reserved[0]).toBeGreaterThanOrEqual(3 * 10_000);
    expect(log.recorded[0].searches).toBe(2);
    expect(r.searches).toBe(2);
    const d = r.draft;
    // S1's quote is in the source with its number: VERIFIED, with the source's URL, date and quote.
    const s1 = d.findings.find((f) => f.title.startsWith("Searches for linen dresses rose 40%"))!;
    expect(s1.label).toBe("verified");
    expect(s1.sources?.[0]).toMatchObject({ kind: "web", url: "https://trends.example.org/linen-2026", date: "2026-12-10", quote: "Searches for linen dresses rose 40% in the last four weeks." });
    // S2's "quote" is not in the source: lowered to ESTIMATED; no quote shown.
    const s2 = d.findings.find((f) => f.title.startsWith("Gift guides are up 75%"))!;
    expect(s2.label).toBe("estimated");
    expect(s2.sources?.[0].quote).toBeUndefined();
    // Own verified result and a holiday of the calendar: VERIFIED; no evidence: AI SUGGESTION though "verified" was proposed.
    expect(d.findings.find((f) => f.topic === "Audience")!.label).toBe("verified");
    expect(d.findings.find((f) => f.topic === "Seasonal")!.label).toBe("verified");
    expect(d.findings.find((f) => f.title.startsWith("Behind-the-scenes"))!.label).toBe("ai");
    // The competitor's public page is among the results: ESTIMATED at best, with its page; followers never guessed.
    expect(d.competitors).toEqual([expect.objectContaining({ name: "Rival Boutique", handle: "@example.rival.boutique", label: "estimated", url: "https://www.facebook.com/example.rival.boutique", followers: 0, engagementRate: 0 })]);
    // A3's offer rule: the giveaway idea is dropped (no offer set).
    expect(d.top.ideas).toEqual(["Fabric close-up video", "How to style it"]);
    expect(d.top.label).toBe("verified");
    expect(d.mix.reduce((n, m) => n + m.percent, 0)).toBe(100);
    expect(d.week).toBe(51);
  });

  it("a competitor whose page is not among the results is dropped; a model's 'verified' never raises a label", () => {
    const a = fakeResearchAnswer({ task: "research.run", model: "writer", system: "", input: [{ text: researchInput({ ...FACTS, insights: [], holidays: [], sources: [] }) }], schema: ResearchAnswerSchema, maxOutputTokens: 1 });
    const d = toDraft(a, { results: [], insights: [], holidays: [], f: FACTS });
    expect(d.competitors).toEqual([]);
    expect(d.findings.every((f) => f.label === "ai")).toBe(true);
    expect(d.top.label).toBe("ai");
  });

  it("an offer finding is kept only when the business set an offer", () => {
    const a = { top: { title: "Gifts", ideas: ["Gift guide"], evidence: [], label: "ai" as const }, findings: [{ topic: "Trends" as const, title: "Run a 20% off weekend sale", detail: "Discounts sell.", evidence: [], label: "ai" as const }], competitors: [], mix: [] };
    expect(toDraft(a, { results: [], insights: [], holidays: [], f: FACTS }).findings).toEqual([]);
    expect(toDraft(a, { results: [], insights: [], holidays: [], f: { ...FACTS, offer: "Winter sale: 20% off" } }).findings).toHaveLength(1);
  });

  it("a failing search leaves the analysis to the business's own data; a reached cap stops before any call", async () => {
    const search = new FakeSearch().failNext("unavailable");
    const fake = new FakeLlm(fakeHandlers());
    const { meter, log } = memMeter();
    const r = await runResearch({ provider: fake, meter, search, researchMaxSearches: 3 }, ref, FACTS, "BRAIN");
    expect(r.searchFailed).toBe(true);
    expect(r.draft.competitors).toEqual([]);
    expect(log.released).toBe(1);
    expect(fake.calls[0].req.input[0]).toMatchObject({ text: expect.stringContaining("none: the web search found nothing") });

    const capped = memMeter({ refuse: true });
    const fake2 = new FakeLlm(fakeHandlers());
    await expect(runResearch({ provider: fake2, meter: capped.meter, search: new FakeSearch(), researchMaxSearches: 3 }, ref, FACTS, "BRAIN")).rejects.toMatchObject({ kind: "cap" });
    expect(fake2.calls).toHaveLength(0);
  });

  it("no search provider (or 0 searches allowed): research works from own data, no search metered", async () => {
    const { meter, log } = memMeter();
    const r = await runResearch({ provider: new FakeLlm(fakeHandlers()), meter, search: null, researchMaxSearches: 3 }, ref, FACTS, "BRAIN");
    expect(r.searches).toBe(0);
    expect(log.reserved).toHaveLength(1);
    const search = new FakeSearch();
    await runResearch({ provider: new FakeLlm(fakeHandlers()), meter, search, researchMaxSearches: 0 }, ref, FACTS, "BRAIN");
    expect(search.calls).toHaveLength(0);
  });

  it("the prompts: web text as untrusted data, no offers unless set, labels decided by code; the brief names no business", async () => {
    const fake = new FakeLlm(fakeHandlers());
    await runResearch({ provider: fake, meter: memMeter().meter, search: new FakeSearch(), researchMaxSearches: 3 }, ref, FACTS, "BRAIN");
    const req = fake.calls[0].req;
    expect(req.system).toMatch(/never suggest a discount, sale, giveaway/);
    expect(req.system).toMatch(/Code checks every label/);
    expect(req.input.filter((p) => "untrusted" in p)).toHaveLength(3);
    expect(req.input[0]).toMatchObject({ text: expect.stringContaining("No offer is set") });
    const brief = searchBrief({ business: FACTS.business, country: FACTS.country, products: FACTS.products, holidays: [], today: FACTS.today });
    expect(brief).toContain("United States");
    expect(brief).not.toMatch(/@|https?:/);
  });
});

describe("callSearch and the results", () => {
  it("merges duplicate URLs, drops non-http links and short quotes, keeps at most 12", () => {
    const r = cleanResults([
      { url: "https://a.example/x", title: "A", date: null, quotes: ["A long enough quote here."] },
      { url: "https://a.example/x", title: "A again", date: "2026-12-01", quotes: ["Another long quote here.", "short"] },
      { url: "javascript:alert(1)", title: "bad", date: null, quotes: [] },
    ]);
    expect(r).toEqual([{ url: "https://a.example/x", title: "A", date: "2026-12-01", quotes: ["A long enough quote here.", "Another long quote here."] }]);
  });

  it("a cap refuses the search before the provider is called; a failed search releases its reservation", async () => {
    const search = new FakeSearch();
    await expect(callSearch({ search, meter: memMeter({ refuse: true }).meter }, ref, { task: "research.run", brief: "b", maxSearches: 3, location: {}, language: "en" })).rejects.toMatchObject({ kind: "cap" });
    expect(search.calls).toHaveLength(0);
    const m = memMeter();
    await expect(callSearch({ search: new FakeSearch().failNext("invalid"), meter: m.meter }, ref, { task: "research.run", brief: "b", maxSearches: 3, location: {}, language: "en" })).rejects.toMatchObject({ kind: "invalid" });
    expect(m.log.released).toBe(1);
  });

  it("RecordedSearch replays a saved answer and refuses a missing one", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "cb-search-"));
    const file = join(dir, "s.json");
    const req = { task: "research.run" as const, brief: "b", maxSearches: 1, location: { country: "US" }, language: "en" };
    writeFileSync(file, JSON.stringify([{ key: RecordedSearch.key(req), results: fakeResults(req), usage: { inputTokens: 1, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 1, searches: 1, images: 0, renders: 0, costMicros: 10_001 }, model: "claude-haiku-5-5", provider: "anthropic" }]));
    const rs = new RecordedSearch(file);
    expect((await rs.search(req)).usage.searches).toBe(1);
    await expect(rs.search({ ...req, brief: "other" })).rejects.toThrow(/No recorded search/);
  });
});

describe("the Claude search adapter (hand-written HTTP answers, no network)", () => {
  const blocks = [
    { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "linen trend" }, caller: { type: "direct" } },
    { type: "web_search_tool_result", tool_use_id: "s1", caller: { type: "direct" }, content: [{ type: "web_search_result", url: "https://a.example/linen", title: "Linen is back", encrypted_content: "x", page_age: "December 10, 2026" }, { type: "web_search_result", url: "https://b.example/gifts", title: "Gifts", encrypted_content: "y", page_age: null }] },
    { type: "web_search_tool_result", tool_use_id: "s2", caller: { type: "direct" }, content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" } },
    { type: "web_fetch_tool_result", tool_use_id: "f1", caller: { type: "direct" }, content: { type: "web_fetch_result", url: "https://b.example/gifts", retrieved_at: "2026-12-15T10:00:00Z", content: { type: "document", title: "Gift guide 2026", citations: null, source: { type: "text", media_type: "text/plain", data: "Shoppers   start with gift guides." } } } },
    { type: "text", text: "Linen is trending.", citations: [{ type: "web_search_result_location", url: "https://a.example/linen", title: "Linen is back", cited_text: "Linen searches rose 40% this month.", encrypted_index: "e" }] },
  ];

  it("keeps URL, title, date and the quoted text; skips tool errors; never the model's own words", () => {
    const r = readResults(blocks as never);
    expect(r).toEqual([
      { url: "https://a.example/linen", title: "Linen is back", date: "2026-12-10", quotes: ["Linen searches rose 40% this month."] },
      { url: "https://b.example/gifts", title: "Gifts", date: "2026-12-15", quotes: ["Shoppers start with gift guides."] },
    ]);
    expect(JSON.stringify(r)).not.toContain("Linen is trending.");
    expect(pageDate("3 days ago")).toBeNull();
  });

  it("sends web search + fetch called directly, localised, with the search limit; counts searches; resumes a paused turn", async () => {
    const sent: Record<string, unknown>[] = [];
    let n = 0;
    const f = (async (_i: string | URL | Request, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      n++;
      const body = {
        id: `msg_${n}`,
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        stop_reason: n === 1 ? "pause_turn" : "end_turn",
        stop_sequence: null,
        content: n === 1 ? blocks.slice(0, 2) : blocks.slice(3),
        usage: { input_tokens: 5000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: n === 1 ? 1 : 1, web_fetch_requests: n === 1 ? 0 : 1 } },
      };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const s = new AnthropicSearch({ apiKey: "k", model: "claude-haiku-5-5", fetch: f, maxRetries: 0 });
    const r = await s.search({ task: "research.run", brief: "Find trends", maxSearches: 3, location: { country: "US", timezone: "America/Chicago" }, language: "en" });
    expect(sent).toHaveLength(2);
    const tools = sent[0].tools as Record<string, unknown>[];
    expect(tools[0]).toMatchObject({ type: "web_search_20260318", name: "web_search", max_uses: 3, allowed_callers: ["direct"], user_location: { type: "approximate", country: "US", timezone: "America/Chicago" } });
    expect(tools[1]).toMatchObject({ type: "web_fetch_20260318", name: "web_fetch", allowed_callers: ["direct"] });
    expect(sent[0].output_config).toEqual({ effort: "low" });
    // The paused turn's content goes back unchanged as the assistant's message.
    expect((sent[1].messages as { role: string }[]).map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(r.usage.searches).toBe(2);
    expect(r.usage.costMicros).toBeGreaterThanOrEqual(20_000);
    expect(r.results.map((x) => x.url)).toEqual(["https://a.example/linen", "https://b.example/gifts"]);
  });
});

describe("the weekly schedule (region's week start, local time)", () => {
  it("is due from 05:00 local on the week-start day, once per week", () => {
    // Monday 2026-12-14 in Chicago (UTC-6): 04:30 local is too early, 05:30 is due.
    const w = { timezone: "America/Chicago", weekStart: "monday", lastAt: new Date("2026-12-08T12:00:00Z") };
    expect(researchDue(new Date("2026-12-14T10:30:00Z"), w)).toBe(false);
    expect(researchDue(new Date("2026-12-14T11:30:00Z"), w)).toBe(true);
    // A report made this week: not again.
    expect(researchDue(new Date("2026-12-15T11:30:00Z"), { ...w, lastAt: new Date("2026-12-14T11:31:00Z") })).toBe(false);
    // A missed day still runs later that week; a new workspace runs at once.
    expect(researchDue(new Date("2026-12-16T11:30:00Z"), w)).toBe(true);
    expect(researchDue(new Date("2026-12-16T11:30:00Z"), { ...w, lastAt: null })).toBe(true);
  });

  it("the week starts on the region's day: Saturday in Dhaka, Sunday in the US", () => {
    expect(weekStartInstant(new Date("2026-12-16T06:00:00Z"), "Asia/Dhaka", "saturday").toISOString()).toBe("2026-12-11T18:00:00.000Z");
    expect(weekStartInstant(new Date("2026-12-16T18:00:00Z"), "America/New_York", "sunday").toISOString()).toBe("2026-12-13T05:00:00.000Z");
  });

  it("handleOf reads a social handle or the site's host", () => {
    expect(handleOf("https://www.instagram.com/rival.shop/")).toBe("@rival.shop");
    expect(handleOf("https://shop.example.com/about")).toBe("shop.example.com");
  });
});
