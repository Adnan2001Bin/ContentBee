/* Shared by the @live files (specs/ai/testing.md §6): the root .env read without printing anything, the live budget
   (AI_LIVE_MAX_USD) as an in-memory meter, and the real provider from env (with AI_RECORD=1 wrapped in the recorder
   that saves answers to test/recordings/live). Not a test file. */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AiConfig } from "@contentbee/config";
import type { Meter } from "../meter";
import { usd } from "../prices";
import { RecordedLlm } from "../providers/recorded";
import { AnthropicSearch } from "../providers/anthropic-search";
import { RecordedSearch, recordedPages, type SearchProvider } from "../search";
import { CHECK_PAGE_TEXT, providerFor } from "../runtime";
import { safePageFetcher, type PageFetcher } from "../web";
import { NO_USAGE, addUsage, type LlmProvider, type Usage } from "../types";

/** The root .env, read without printing anything (values stay in this process). */
export function loadRootEnv() {
  const p = fileURLToPath(new URL("../../../../.env", import.meta.url));
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadRootEnv();

export const LIVE = process.env.AI_LIVE === "1" && !!(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY);
export const MAX_MICROS = Math.round(Number(process.env.AI_LIVE_MAX_USD ?? "1") * 1e6);

export const dollars = (m: number) => `$${usd(m).toFixed(4)}`;
let spent: Usage = NO_USAGE;
export const spentSoFar = () => spent;
/** An in-memory meter: refuses once the live budget would be passed. */
export const meter = {
  reserve: async (_r: unknown, _t: unknown, _p: unknown, _m: unknown, est: number) => {
    if (spent.costMicros + est > MAX_MICROS) throw new Error(`@live budget reached (${dollars(spent.costMicros)} of ${dollars(MAX_MICROS)})`);
    return "live";
  },
  record: async (_r: unknown, _id: unknown, _m: unknown, u: Usage) => {
    spent = addUsage(spent, u);
  },
  release: async () => {},
} as unknown as Meter;

/** The real provider from env (keys never printed); AI_RECORD=1 saves every answer as a recording. */
export function liveProvider(): { provider: LlmProvider; label: string } {
  const e = process.env;
  const kind = (e.AI_PROVIDER as AiConfig["provider"] | undefined) ?? (e.ANTHROPIC_API_KEY ? "anthropic" : "openai");
  const cfg = { provider: kind, apiKey: kind === "openai" ? e.OPENAI_API_KEY : e.ANTHROPIC_API_KEY, models: { writer: e.AI_MODEL_WRITER || "claude-haiku-5-5", fast: e.AI_MODEL_FAST || "claude-haiku-5-5", ...(e.AI_MODEL_FALLBACK ? { fallback: e.AI_MODEL_FALLBACK } : {}) }, caps: { monthlyUsd: 1, dailyUsd: 1, globalMonthlyUsd: 1 }, researchMaxSearches: 1, researchAutorun: false } satisfies AiConfig;
  const p = providerFor(cfg, { ...process.env, AI_LIVE: "1" });
  if (!p) throw new Error("No live provider configured.");
  const provider = e.AI_RECORD === "1" ? new RecordedLlm([], { record: { provider: p, dir: fileURLToPath(new URL("../../test/recordings/live", import.meta.url)) } }) : p;
  return { provider, label: `provider=${cfg.provider} fast=${cfg.models.fast} writer=${cfg.models.writer} budget=${dollars(MAX_MICROS)}` };
}

/** (A4) The real web search from env (Claude's search on the fast model; keys never printed). AI_RECORD=1 saves the
 *  results to test/recordings/live/research-search.json. Null when the provider has no search adapter yet. */
export function liveSearch(): SearchProvider | null {
  const e = process.env;
  if (!e.ANTHROPIC_API_KEY || (e.AI_PROVIDER && e.AI_PROVIDER !== "anthropic")) return null;
  const s = new AnthropicSearch({ apiKey: e.ANTHROPIC_API_KEY, model: e.AI_MODEL_FAST || "claude-haiku-5-5" });
  return e.AI_RECORD === "1" ? new RecordedSearch(fileURLToPath(new URL("../../test/recordings/live/research-search.json", import.meta.url)), { record: s }) : s;
}

/** (A4 fix) Our own safe page reader for the quote checks ($0; real HTTP). AI_RECORD=1 saves what it read to
 *  test/recordings/live/research-pages.json so the recorded test replays the same pages. */
export function livePages(): PageFetcher {
  const read = safePageFetcher({ maxText: CHECK_PAGE_TEXT, timeoutMs: 8_000 });
  return process.env.AI_RECORD === "1" ? recordedPages(fileURLToPath(new URL("../../test/recordings/live/research-pages.json", import.meta.url)), { record: read }) : read;
}
