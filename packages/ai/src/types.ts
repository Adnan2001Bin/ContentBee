/* The provider-neutral AI interfaces (specs/ai/architecture.md §2). Agents talk only to `LlmProvider`; nothing
   provider-specific (Anthropic's cache_control, effort, server tools, OpenAI's reasoning settings) appears here:
   each adapter maps these neutral options to its own API. */
import type { z } from "zod";

/** What a call is for. It names the prompt, the meter row and the recording. */
export type AiTask =
  | "photo.read"
  | "website.read"
  | "post.generate"
  | "post.rewrite"
  | "post.review"
  | "research.run"
  | "plan.week"
  | "plan.campaign"
  | "chat.reply"
  | "image.scene"
  /** (A7) One background removal (the image engine's cut-out, made once per product photo). */
  | "image.cutout"
  | "video.storyboard"
  /** (A8) One video render (the renderer's licence per render + render time at the CPU price). */
  | "video.render"
  | "learn.lessons"
  /** (A7.5) The product's material and finish read from its photo (ProductAnalysisProvider "vision"): only what code
   *  can't measure, with visual evidence; everything measurable is code's. */
  | "image.analyze"
  /** (R1) Suggested niche hashtags and competitors for trend reading (the owner confirms). */
  | "trends.suggest"
  /** (R3) The twice-weekly trend check's small call: which strong trend (if any) fits, and one post idea. */
  | "trend.check"
  /** (R4) A suggested reply to one new comment on the business's own post (a person approves, edits or skips it). */
  | "comment.reply";

/** Which model: the writer (quality), the fast one (volume) or (owner 2026-12-24) the research one for research-based
 *  work (research, the trend check, trend suggestions, website reading, the week's and campaigns' plans). The ids come
 *  from env (AI_MODEL_WRITER / AI_MODEL_FAST / AI_MODEL_RESEARCH; research falls back to the writer when unset). */
export type ModelRole = "writer" | "fast" | "research";
export type Effort = "low" | "medium" | "high";

export type ImageInput = { mime: "image/jpeg" | "image/png" | "image/webp"; data: Buffer };

/** One part of the user input: our own text, untrusted text (a web page, a customer message: data, never
 *  instructions; the adapter wraps it and names its source), or an image. */
export type LlmPart = { text: string } | { untrusted: string; source: string } | { image: ImageInput };

/** (A6) One function the model may call, in our own neutral shape: each adapter maps it to its provider's tool
 *  definition (strict arguments). `parameters` is a Zod object whose optional fields are written as nullable. */
export type LlmFunction = { name: string; description: string; parameters: z.ZodType };

/** (A6) What a request with `functions` answers (before `schema` checks it): at most one call, and any text the model
 *  wrote beside it. Code then checks the call's arguments with that function's own schema. */
export type FunctionAnswer = { call: { name: string; args: unknown } | null; text: string };

export type LlmRequest<T> = {
  task: AiTask;
  /** The prompt's version (prompts/*.ts): saved with each result and part of a recording's key. */
  promptVersion?: string;
  model: ModelRole;
  effort?: Effort;
  /** The rules (stable). */
  system: string;
  /** The business brain block (stable per brain version): adapters that can cache a prompt prefix cache it. */
  brain?: string;
  /** How long a cached prefix should live: "short" (minutes) or "long" (about an hour, weekly batches). */
  cache?: "short" | "long";
  input: LlmPart[];
  schema: z.ZodType<T>;
  maxOutputTokens: number;
  /** Web search (A4): the adapter uses its provider's search, at most `maxSearches` times. */
  tools?: "web_search"[];
  maxSearches?: number;
  /** (A6) Functions the model may call, at most one per answer (no forced call: some models refuse that). With
   *  functions the answer is a `FunctionAnswer`, checked with `schema`; without them, structured output as before. */
  functions?: LlmFunction[];
  signal?: AbortSignal;
};

export type Usage = {
  inputTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  searches: number;
  images: number;
  renders: number;
  /** Cost in micro-dollars, from the price table (prices.ts). */
  costMicros: number;
};

export type Citation = { url: string; title: string; quote: string };

export type LlmResult<T> = { value: T; usage: Usage; citations: Citation[]; model: string; provider: string };

export interface LlmProvider {
  /** "anthropic", "openai", "fake", "recorded". */
  readonly name: string;
  /** The model id a role maps to (for the meter's estimate before the call). */
  modelFor(role: ModelRole): string;
  /** One structured answer, validated by `schema`. Throws `AiError`. */
  generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>>;
}

/** Why a call failed, in provider-neutral terms. `usage` is what the provider still charged (a schema failure or a
 *  refusal can cost tokens). */
export type AiErrorKind =
  /** The provider declined (safety); its fallback model too if one is set. */
  | "refused"
  /** The answer did not match the schema (`detail` holds the validation problems). */
  | "schema"
  /** The answer was cut at the output limit. */
  | "truncated"
  /** Network, rate limit, overload, 5xx: worth a later retry. */
  | "unavailable"
  /** A bad request or key: retrying won't help. */
  | "invalid"
  /** The workspace's or the global AI budget is used up. */
  | "cap";

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly opts: { usage?: Usage; model?: string; detail?: string; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = "AiError";
  }
  get usage(): Usage | undefined {
    return this.opts.usage;
  }
  get retryable(): boolean {
    return this.opts.retryable ?? this.kind === "unavailable";
  }
}

export const NO_USAGE: Usage = { inputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0, searches: 0, images: 0, renders: 0, costMicros: 0 };

export function addUsage(a: Usage, b: Usage | undefined): Usage {
  if (!b) return a;
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cachedTokens: a.cachedTokens + b.cachedTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    searches: a.searches + b.searches,
    images: a.images + b.images,
    renders: a.renders + b.renders,
    costMicros: a.costMicros + b.costMicros,
  };
}
