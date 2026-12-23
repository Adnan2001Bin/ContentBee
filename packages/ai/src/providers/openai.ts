/* The OpenAI adapter, SKELETON (production's provider, owner's choice 2026-12-15; finished, run live and compared in
   A10). It maps the same neutral request onto the Responses API (POST /v1/responses, checked in OpenAI's docs
   2026-12-15): `instructions` for the rules and brain block, `input` with input_text / input_image parts,
   `text.format` = strict json_schema, `reasoning.effort`, `max_output_tokens`; it reads `output[].content[]`
   (`output_text` or `refusal`), `status: "incomplete"` and `usage`. It talks plain HTTP through an injectable fetch,
   so the provider contract tests run it on hand-written answers without a key. Not done yet (A10): web search
   (behind the SearchProvider of A4), prompt-cache keys, retries/backoff on 429/5xx (here a single try), and a live run. */
import { costMicros } from "../prices";
import { parseAnswer, strictJsonSchema, wrapUntrusted } from "../structured";
import { AiError, type LlmProvider, type LlmRequest, type LlmResult, type ModelRole, type Usage } from "../types";

export type OpenAiOptions = {
  apiKey: string;
  models: { writer: string; fast: string; research?: string; fallback?: string };
  fetch?: typeof fetch;
  baseURL?: string;
  timeoutMs?: number;
};

type ResponsesAnswer = {
  model?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: Array<{ type: string; name?: string; arguments?: string; content?: Array<{ type: string; text?: string; refusal?: string }> }>;
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
  error?: { message?: string } | null;
};

export class OpenAiLlm implements LlmProvider {
  readonly name = "openai";
  constructor(private readonly o: OpenAiOptions) {}

  modelFor(role: ModelRole): string {
    return role === "research" ? (this.o.models.research ?? this.o.models.writer) : this.o.models[role];
  }

  async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    if (req.tools?.length) throw new AiError("invalid", "Web search on OpenAI comes with the SearchProvider (A4/A10).", { retryable: false });
    const model = this.modelFor(req.model);
    const fns = req.functions ?? [];
    const body = {
      model,
      instructions: req.brain ? `${req.system}\n\n${req.brain}` : req.system,
      input: [
        {
          role: "user",
          content: req.input.map((p) => {
            if ("image" in p) return { type: "input_image", image_url: `data:${p.image.mime};base64,${p.image.data.toString("base64")}` };
            if ("untrusted" in p) return { type: "input_text", text: wrapUntrusted(p.untrusted, p.source) };
            return { type: "input_text", text: p.text };
          }),
        },
      ],
      // (A6) With functions: strict function tools, at most one call, and plain text beside it; else structured output.
      ...(fns.length
        ? { tools: fns.map((f) => ({ type: "function", name: f.name, description: f.description, parameters: strictJsonSchema(f.parameters), strict: true })), tool_choice: "auto", parallel_tool_calls: false }
        : { text: { format: { type: "json_schema", name: req.task.replace(/[^a-z0-9_]/gi, "_"), strict: true, schema: strictJsonSchema(req.schema) } } }),
      ...(req.effort ? { reasoning: { effort: req.effort } } : {}),
      max_output_tokens: req.maxOutputTokens,
      store: false,
    };

    let res: Response;
    try {
      res = await (this.o.fetch ?? fetch)(`${(this.o.baseURL ?? "https://api.openai.com/v1").replace(/\/$/, "")}/responses`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.o.apiKey}` },
        body: JSON.stringify(body),
        signal: req.signal ?? AbortSignal.timeout(this.o.timeoutMs ?? 60_000),
      });
    } catch {
      throw new AiError("unavailable", "The AI service can't be reached.", { model });
    }
    if (res.status === 429 || res.status >= 500) throw new AiError("unavailable", `The AI service answered with an error (${res.status}).`, { model });
    if (!res.ok) throw new AiError("invalid", `The AI service refused the request (${res.status}).`, { model, retryable: false });

    const a = (await res.json()) as ResponsesAnswer;
    const usage = this.usageOf(a, model);
    if (a.status === "incomplete" && a.incomplete_details?.reason === "max_output_tokens") throw new AiError("truncated", "The answer was cut off.", { model, usage });
    const parts = (a.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
    const refusal = parts.find((p) => p.type === "refusal");
    if (refusal) throw new AiError("refused", "The AI declined this request.", { model, usage, detail: refusal.refusal?.slice(0, 200) });
    const text = parts
      .filter((p) => p.type === "output_text")
      .map((p) => p.text ?? "")
      .join("");
    if (fns.length) {
      const fc = (a.output ?? []).find((o) => o.type === "function_call");
      let args: unknown = null;
      if (fc) {
        try {
          args = JSON.parse(fc.arguments ?? "{}");
        } catch {
          throw new AiError("schema", "The answer was not valid JSON.", { model, usage, detail: "function arguments not JSON" });
        }
      }
      const value = parseAnswer(JSON.stringify({ call: fc ? { name: fc.name ?? "", args } : null, text }), req.schema, { model, usage });
      return { value, usage, citations: [], model: a.model ?? model, provider: this.name };
    }
    const value = parseAnswer(text, req.schema, { model, usage });
    return { value, usage, citations: [], model: a.model ?? model, provider: this.name };
  }

  private usageOf(a: ResponsesAnswer, model: string): Usage {
    const cached = a.usage?.input_tokens_details?.cached_tokens ?? 0;
    // OpenAI counts cached tokens inside input_tokens; ours are separate (they are billed at the cached rate).
    const base = { inputTokens: Math.max(0, (a.usage?.input_tokens ?? 0) - cached), cachedTokens: cached, cacheWriteTokens: 0, outputTokens: a.usage?.output_tokens ?? 0, searches: 0, images: 0, renders: 0 };
    return { ...base, costMicros: costMicros(model, base) };
  }
}
