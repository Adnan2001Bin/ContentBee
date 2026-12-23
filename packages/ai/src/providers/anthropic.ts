/* The Anthropic adapter (testing provider in Phase 4; specs/ai/architecture.md §2). Uses the official SDK
   (@anthropic-ai/sdk, checked in its current docs 2026-12-15): structured outputs through `output_config.format`
   (the SDK's Zod helper builds the JSON schema; we parse with Zod ourselves), `output_config.effort`, prompt caching
   on the stable system blocks (the rules and the brain block), the web search server tool for research, and a
   client-side fallback model on a refusal (Claude Haiku 5.5 has no server-side fallback). Adaptive thinking is the
   model's default, so it is not set. The SDK retries network errors, 429 and 5xx itself (maxRetries 2). */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { costMicros } from "../prices";
import { parseAnswer, strictJsonSchema, wrapUntrusted } from "../structured";
import { addUsage, AiError, NO_USAGE, type Citation, type LlmProvider, type LlmRequest, type LlmResult, type ModelRole, type Usage } from "../types";

export type AnthropicOptions = {
  apiKey: string;
  models: { writer: string; fast: string; research?: string; fallback?: string };
  /** Tests replay recorded HTTP answers through this (no network). */
  fetch?: typeof fetch;
  baseURL?: string;
  maxRetries?: number;
  timeoutMs?: number;
};

export class AnthropicLlm implements LlmProvider {
  readonly name = "anthropic";
  private readonly client: Anthropic;

  constructor(private readonly o: AnthropicOptions) {
    this.client = new Anthropic({
      apiKey: o.apiKey,
      maxRetries: o.maxRetries ?? 2,
      timeout: o.timeoutMs ?? 60_000,
      ...(o.baseURL ? { baseURL: o.baseURL } : {}),
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });
  }

  modelFor(role: ModelRole): string {
    return role === "research" ? (this.o.models.research ?? this.o.models.writer) : this.o.models[role];
  }

  async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    const model = this.modelFor(req.model);
    const first = await this.call(model, req);
    if (first.stop_reason !== "refusal") return this.read(first, req, model, NO_USAGE);

    const spent = this.usageOf(first, model);
    const fallback = this.o.models.fallback;
    if (fallback && fallback !== model) {
      const second = await this.call(fallback, req);
      if (second.stop_reason !== "refusal") return this.read(second, req, fallback, spent);
      throw new AiError("refused", "The AI declined this request.", { model: fallback, usage: addUsage(spent, this.usageOf(second, fallback)), detail: second.stop_details?.category ?? undefined });
    }
    throw new AiError("refused", "The AI declined this request.", { model, usage: spent, detail: first.stop_details?.category ?? undefined });
  }

  private async call<T>(model: string, req: LlmRequest<T>): Promise<Anthropic.Message> {
    const cache: Anthropic.CacheControlEphemeral = req.cache === "long" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" };
    // Stable first (rules, then the brain block, cached together), volatile input last.
    const system: Anthropic.TextBlockParam[] = [{ type: "text", text: req.system }];
    if (req.brain) system.push({ type: "text", text: req.brain });
    system[system.length - 1] = { ...system[system.length - 1], cache_control: cache };

    const content: Anthropic.ContentBlockParam[] = req.input.map((p) => {
      if ("image" in p) return { type: "image", source: { type: "base64", media_type: p.image.mime, data: p.image.data.toString("base64") } };
      if ("untrusted" in p) return { type: "text", text: wrapUntrusted(p.untrusted, p.source) };
      return { type: "text", text: p.text };
    });

    const tools: Anthropic.ToolUnion[] = (req.tools ?? []).map(() => ({ type: "web_search_20260318", name: "web_search", max_uses: Math.max(1, req.maxSearches ?? 3) }) as Anthropic.ToolUnion);
    // (A6) Our neutral functions as strict custom tools. The choice stays "auto" (newer models refuse a forced call);
    // the prompt asks for exactly one, and at most one is allowed.
    const fns = req.functions ?? [];
    for (const f of fns) tools.push({ name: f.name, description: f.description, input_schema: strictJsonSchema(f.parameters) as Anthropic.Tool.InputSchema, strict: true });

    try {
      return await this.client.messages.create(
        {
          model,
          max_tokens: req.maxOutputTokens,
          system,
          messages: [{ role: "user", content }],
          output_config: fns.length ? { ...(req.effort ? { effort: req.effort } : {}) } : { format: { type: "json_schema", schema: zodOutputFormat(req.schema).schema }, ...(req.effort ? { effort: req.effort } : {}) },
          ...(tools.length ? { tools } : {}),
          ...(fns.length ? { tool_choice: { type: "auto", disable_parallel_tool_use: true } } : {}),
        },
        req.signal ? { signal: req.signal } : undefined,
      );
    } catch (e) {
      throw toAiError(e, model);
    }
  }

  private read<T>(res: Anthropic.Message, req: LlmRequest<T>, model: string, before: Usage): LlmResult<T> {
    const usage = addUsage(before, this.usageOf(res, model));
    if (res.stop_reason === "max_tokens") throw new AiError("truncated", "The answer was cut off.", { model, usage });
    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    // (A6) With functions: the first call (at most one was allowed) and the text beside it.
    const use = req.functions?.length ? res.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use") : undefined;
    const value = req.functions?.length ? parseAnswer(JSON.stringify({ call: use ? { name: use.name, args: use.input } : null, text }), req.schema, { model, usage }) : parseAnswer(text, req.schema, { model, usage });
    const citations: Citation[] = [];
    for (const b of res.content) {
      if (b.type !== "text" || !b.citations) continue;
      for (const c of b.citations) if (c.type === "web_search_result_location") citations.push({ url: c.url, title: c.title ?? "", quote: c.cited_text });
    }
    return { value, usage, citations, model: res.model || model, provider: this.name };
  }

  private usageOf(res: Anthropic.Message, model: string): Usage {
    const u = res.usage;
    const base = {
      inputTokens: u.input_tokens ?? 0,
      cachedTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      outputTokens: u.output_tokens ?? 0,
      searches: u.server_tool_use?.web_search_requests ?? 0,
      images: 0,
      renders: 0,
    };
    return { ...base, costMicros: costMicros(model, base) };
  }
}

/** SDK errors → provider-neutral kinds. The message never includes the key or the request body. */
export function toAiError(e: unknown, model: string): AiError {
  if (e instanceof AiError) return e;
  if (e instanceof Anthropic.APIConnectionError) return new AiError("unavailable", "The AI service can't be reached.", { model });
  if (e instanceof Anthropic.RateLimitError) return new AiError("unavailable", "The AI service is busy.", { model });
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new AiError("invalid", "The AI key was refused.", { model, retryable: false });
  if (e instanceof Anthropic.BadRequestError || e instanceof Anthropic.NotFoundError) return new AiError("invalid", "The AI service refused the request.", { model, retryable: false, detail: e.message.slice(0, 300) });
  if (e instanceof Anthropic.APIError) return new AiError("unavailable", `The AI service answered with an error (${e.status ?? "?"}).`, { model });
  if (e instanceof Error && e.name === "AbortError") return new AiError("unavailable", "The AI call took too long.", { model });
  return new AiError("unavailable", "The AI call failed.", { model });
}
