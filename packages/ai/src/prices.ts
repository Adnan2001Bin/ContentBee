/* The price table (specs/ai/providers.md, read 2026-12-15 from the providers' pages). Data, updated by hand when a
   provider changes its prices; A10 re-measures real costs. US dollars per 1 million tokens; per-unit prices per use. */
import type { Usage } from "./types";

export type ModelPrice = {
  input: number;
  output: number;
  /** Cached prompt read and write (5-minute cache), per 1M tokens. */
  cacheRead: number;
  cacheWrite: number;
  /** Prompts longer than `threshold` tokens are billed at these rates (Claude Haiku 5.5 above 100K). */
  long?: { threshold: number; input: number; output: number };
};

export const PRICES: Record<string, ModelPrice> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, long: { threshold: 100_000, input: 0.5, output: 2.5 } },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  // (2026-12-24, read from the pricing page) the research model: no long-context tier (1M context at standard prices)
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  // OpenAI (production, A10): the cheapest model on its pricing page; cached input assumed at 0.1x until A10 measures it.
  "gpt-6-luna": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.1 },
  // Fakes and recordings cost what the testing model costs, so the meter is exercised with real-looking numbers.
  "fake-writer": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "fake-fast": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "fake-research": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

/** A model missing from the table is priced high on purpose: the caps still protect the business until it is added. */
export const UNKNOWN_PRICE: ModelPrice = { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 };

/** Per use, in US dollars. */
export const UNIT_PRICES = { webSearch: 10 / 1000, image: 0.04, cutout: 0.02, render: 0 } as const;

export const priceFor = (model: string): ModelPrice => PRICES[model] ?? UNKNOWN_PRICE;
export const isPriced = (model: string) => model in PRICES;

const MICROS = 1_000_000;

/** The cost of a call in micro-dollars (rounded up, so a tiny call is never free). */
export function costMicros(model: string, u: Omit<Usage, "costMicros">): number {
  const p = priceFor(model);
  const prompt = u.inputTokens + u.cachedTokens + u.cacheWriteTokens;
  const rate = p.long && prompt > p.long.threshold ? { ...p, input: p.long.input, output: p.long.output } : p;
  const dollars =
    (u.inputTokens * rate.input + u.cachedTokens * rate.cacheRead + u.cacheWriteTokens * rate.cacheWrite + u.outputTokens * rate.output) / 1_000_000 +
    u.searches * UNIT_PRICES.webSearch +
    u.images * UNIT_PRICES.image +
    u.renders * UNIT_PRICES.render;
  return Math.ceil(dollars * MICROS);
}

/** Worst case for a call before it runs: the prompt as estimated, the full output limit, the searches allowed. */
export function estimateMicros(model: string, e: { inputTokens: number; maxOutputTokens: number; searches?: number; images?: number }): number {
  return costMicros(model, { inputTokens: e.inputTokens, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: e.maxOutputTokens, searches: e.searches ?? 0, images: e.images ?? 0, renders: 0 });
}

/** A rough prompt size: ~3 characters per token (safe for non-Latin scripts too) and ~1,600 tokens per image. */
export function estimateInputTokens(texts: string[], images: number): number {
  return Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 3) + images * 1600;
}

export const usd = (micros: number) => micros / MICROS;
export const micros = (dollars: number) => Math.round(dollars * MICROS);
