/* The provider-neutral web search (A4, specs/ai/architecture.md §9). The research agent asks a `SearchProvider` for
   pages about the business's market and gets back plain results: URL, title, date and the quoted text the provider
   read, never a vendor's blocks. Claude's web search + web fetch is the testing adapter (providers/anthropic-search.ts);
   `FakeSearch` answers in tests; `RecordedSearch` replays a real answer saved once. `callSearch` meters every search
   like an LLM call: a reservation for the worst case (tokens + every allowed search at its unit price) before, the
   real usage (with the search count) after. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { costMicros, estimateInputTokens, estimateMicros } from "./prices";
import { PageError, type Page, type PageFetcher } from "./web";
import type { CallRef, Meter } from "./meter";
import { AiError, type AiTask, type Usage } from "./types";

/** One page the search found. `quotes`: exact text the provider read on the page (cited passages, fetched text). */
export type SearchResult = { url: string; title: string; date: string | null; quotes: string[] };

export type SearchRequest = {
  task: AiTask;
  /** What to look for, in plain words (our own text, built by code from the workspace's facts). */
  brief: string;
  /** Hard limit on searches for this call (AI_RESEARCH_MAX_SEARCHES). */
  maxSearches: number;
  /** Where the business is: results are localised to it (ISO country code, IANA time zone). */
  location: { country?: string; timezone?: string };
  /** The language the pages should preferably be in (registry code). */
  language: string;
  signal?: AbortSignal;
};

export type SearchResponse = { results: SearchResult[]; usage: Usage; model: string; provider: string };

export interface SearchProvider {
  readonly name: string;
  /** The model id the search runs on (for the meter's estimate). */
  model(): string;
  search(req: SearchRequest): Promise<SearchResponse>;
}

/** Tokens a search call reads besides our brief: each search's result list and a fetched page or two. */
export const SEARCH_TOKENS_PER_USE = 12_000;
export const SEARCH_MAX_OUTPUT = 1_500;

/** One metered search. Throws AiError ("cap" before any call; "unavailable"/"invalid" from the provider). */
export async function callSearch(rt: { search: SearchProvider | null; meter: Meter }, ref: CallRef, req: SearchRequest): Promise<SearchResponse> {
  if (!rt.search) throw new AiError("unavailable", "Web search isn't available.", { retryable: false });
  if (req.maxSearches <= 0) return { results: [], usage: zeroUsage(), model: rt.search.model(), provider: rt.search.name };
  const model = rt.search.model();
  const estimate = estimateMicros(model, { inputTokens: estimateInputTokens([req.brief], 0) + SEARCH_TOKENS_PER_USE * (req.maxSearches + 1), maxOutputTokens: SEARCH_MAX_OUTPUT * 3, searches: req.maxSearches });
  const reservation = await rt.meter.reserve(ref, req.task, rt.search.name, model, estimate);
  try {
    const res = await rt.search.search(req);
    await rt.meter.record(ref, reservation, res.model, res.usage);
    return { ...res, results: cleanResults(res.results) };
  } catch (e) {
    const usage = e instanceof AiError ? e.usage : undefined;
    if (usage && usage.costMicros > 0) await rt.meter.record(ref, reservation, model, usage);
    else await rt.meter.release(ref, reservation);
    throw e;
  }
}

const zeroUsage = (): Usage => ({ inputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0, searches: 0, images: 0, renders: 0, costMicros: 0 });

/** One result per URL (quotes merged), http(s) only, trimmed sizes, at most 12. */
export function cleanResults(results: SearchResult[]): SearchResult[] {
  const byUrl = new Map<string, SearchResult>();
  for (const r of results) {
    if (!/^https?:\/\//i.test(r.url)) continue;
    const quotes = r.quotes.map((q) => q.replace(/\s+/g, " ").trim().slice(0, 1_500)).filter((q) => q.length >= 8);
    const had = byUrl.get(r.url);
    if (had) {
      had.quotes = [...new Set([...had.quotes, ...quotes])].slice(0, 6);
      had.date ??= r.date;
      continue;
    }
    byUrl.set(r.url, { url: r.url, title: r.title.replace(/\s+/g, " ").trim().slice(0, 200) || r.url, date: r.date, quotes: [...new Set(quotes)].slice(0, 6) });
  }
  return [...byUrl.values()].slice(0, 12);
}

/* ---------- fakes for tests ---------- */

/** Deterministic results built from the brief, so tests see the location and language flow through. */
export class FakeSearch implements SearchProvider {
  readonly name = "fake";
  readonly calls: SearchRequest[] = [];
  /** Pages the research opened to check quotes (URLs). */
  readonly opened: string[] = [];
  private fail: "unavailable" | "invalid" | null = null;
  private last: SearchResult[] = [];

  constructor(private readonly answer?: (req: SearchRequest) => SearchResult[]) {}

  model() {
    return "fake-fast";
  }

  failNext(kind: "unavailable" | "invalid"): this {
    this.fail = kind;
    return this;
  }

  async search(req: SearchRequest): Promise<SearchResponse> {
    this.calls.push(req);
    if (this.fail) {
      const kind = this.fail;
      this.fail = null;
      throw new AiError(kind, kind === "unavailable" ? "The search service is busy." : "The search service refused the request.", { model: "fake-fast", retryable: kind === "unavailable" });
    }
    const results = this.answer ? this.answer(req) : fakeResults(req);
    this.last = results;
    const searches = Math.min(req.maxSearches, 2);
    const base = { inputTokens: Math.ceil(req.brief.length / 3) + 3_000 * searches, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 300, searches, images: 0, renders: 0 };
    return { results, usage: { ...base, costMicros: costMicros("fake-fast", base) }, model: "fake-fast", provider: this.name };
  }

  /** (A4 fix) The live page of a result the last search returned (its quotes as the page's text, its date as the
   *  published date); any other URL can't be opened. A PageFetcher for research's quote checks. */
  readonly readPage: PageFetcher = async (url) => {
    this.opened.push(url);
    const r = this.last.find((x) => x.url === url);
    if (!r) throw new PageError("We couldn't open that website.");
    return { url, title: r.title, description: "", text: `${r.title}\n${r.quotes.join("\n")}`, published: r.date };
  };
}

export function fakeResults(req: SearchRequest): SearchResult[] {
  const where = req.location.country ?? "the region";
  return [
    { url: "https://trends.example.org/linen-2026", title: `Linen searches rise in ${where}`, date: "2026-12-10", quotes: ["Searches for linen dresses rose 40% in the last four weeks.", "Short videos showing fabric up close get the most saves."] },
    { url: "https://news.example.com/holiday-gifting", title: "Gift guides lead holiday shopping", date: "2026-12-08", quotes: ["Shoppers start with gift guides two weeks before the holidays."] },
    { url: "https://www.facebook.com/example.rival.boutique", title: "Rival Boutique | Facebook", date: null, quotes: ["Rival Boutique posts new arrivals every Friday with a short try-on video."] },
  ];
}

/** Replays a saved search answer (no network): keyed by the request's brief, limits and location. With `record`, a
 *  real provider answers a missing key and the answer is saved to `file`. */
export class RecordedSearch implements SearchProvider {
  readonly name = "recorded";
  private readonly byKey: Map<string, SearchResponse & { key: string }>;

  constructor(
    private readonly file: string,
    private readonly opts: { record?: SearchProvider } = {},
  ) {
    const list = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as (SearchResponse & { key: string })[]) : [];
    this.byKey = new Map(list.map((r) => [r.key, r]));
  }

  model() {
    return this.opts.record?.model() ?? "claude-haiku-5-5";
  }

  static key(req: SearchRequest): string {
    return `search:${createHash("sha256").update(JSON.stringify({ t: req.task, b: req.brief, n: req.maxSearches, l: req.location, g: req.language })).digest("hex").slice(0, 24)}`;
  }

  async search(req: SearchRequest): Promise<SearchResponse> {
    const key = RecordedSearch.key(req);
    const hit = this.byKey.get(key);
    if (hit) return { results: hit.results, usage: hit.usage, model: hit.model, provider: this.name };
    if (!this.opts.record) throw new Error(`No recorded search for ${key}: record it again from the @live suite (AI_RECORD=1).`);
    const res = await this.opts.record.search(req);
    this.byKey.set(key, { ...res, key });
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify([...this.byKey.values()], null, 2)}\n`);
    return res;
  }
}

/** (A4 fix) Replays pages research opened in a recorded run (no network): `{url, text|null, published}` by URL; a
 *  page missing from the file can't be opened. With `record`, a real reader answers and the file is saved. */
export function recordedPages(file: string, opts: { record?: PageFetcher } = {}): PageFetcher {
  type Saved = { url: string; title: string; text: string | null; published: string | null };
  const saved = new Map<string, Saved>((existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Saved[]) : []).map((p) => [p.url, p]));
  const save = () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify([...saved.values()], null, 2)}\n`);
  };
  return async (url): Promise<Page> => {
    let hit = saved.get(url);
    if (!hit && opts.record) {
      try {
        const p = await opts.record(url);
        hit = { url, title: p.title, text: p.text, published: p.published ?? null };
      } catch {
        hit = { url, title: "", text: null, published: null };
      }
      saved.set(url, hit);
      save();
    }
    if (!hit || hit.text == null) throw new PageError("We couldn't open that website.");
    return { url, title: hit.title, description: "", text: hit.text, published: hit.published };
  };
}
