/* FakeLlm (specs/ai/testing.md §1): deterministic, schema-valid answers built from the input, so tests can check
   that facts flow through, plus switches for every failure the runner handles. Never calls a network. */
import { costMicros } from "../prices";
import { parseAnswer } from "../structured";
import { AiError, type AiTask, type LlmProvider, type LlmRequest, type LlmResult, type ModelRole, type Usage } from "../types";

/** Builds the raw answer (before the schema check) for one request. */
export type FakeHandler = (req: LlmRequest<unknown>) => unknown;

export type FakeFailure =
  /** Answer something that fails the schema (the runner then sends one repair try). */
  | "schema"
  | "refused"
  | "truncated"
  | "unavailable"
  | "invalid";

export class FakeLlm implements LlmProvider {
  readonly name = "fake";
  readonly calls: { task: AiTask; model: string; req: LlmRequest<unknown> }[] = [];
  private failures: FakeFailure[] = [];
  /** Waits this long before answering (timeouts, parallel-cap tests). */
  delayMs = 0;

  constructor(
    private readonly handlers: Partial<Record<AiTask, FakeHandler>> = {},
    private readonly models: { writer: string; fast: string; research?: string } = { writer: "fake-writer", fast: "fake-fast", research: "fake-research" },
  ) {}

  modelFor(role: ModelRole): string {
    return role === "research" ? (this.models.research ?? this.models.writer) : this.models[role];
  }

  /** The next calls fail like this, in order. */
  failNext(...f: FakeFailure[]): this {
    this.failures.push(...f);
    return this;
  }

  /** Drops the failures still queued (a test that stopped early leaves none behind for the next one). */
  clearFailures(): this {
    this.failures.length = 0;
    return this;
  }

  on(task: AiTask, handler: FakeHandler): this {
    this.handlers[task] = handler;
    return this;
  }

  async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    const model = this.modelFor(req.model);
    this.calls.push({ task: req.task, model, req: req as LlmRequest<unknown> });
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (req.signal?.aborted) throw new AiError("unavailable", "The AI call took too long.", { model });
    const fail = this.failures.shift();
    const handler = this.handlers[req.task];
    if (!handler) throw new Error(`FakeLlm: no answer for task ${req.task}`);
    const answer = fail === "schema" ? { unexpected: true } : handler(req as LlmRequest<unknown>);
    const usage = fakeUsage(req, JSON.stringify(answer), model);
    if (fail === "refused") throw new AiError("refused", "The AI declined this request.", { model, usage });
    if (fail === "truncated") throw new AiError("truncated", "The answer was cut off.", { model, usage });
    if (fail === "unavailable") throw new AiError("unavailable", "The AI service is busy.", { model });
    if (fail === "invalid") throw new AiError("invalid", "The AI service refused the request.", { model, retryable: false });
    const value = parseAnswer(JSON.stringify(answer), req.schema, { model, usage });
    return { value, usage, citations: [], model, provider: this.name };
  }
}

/** Token counts that look like a real call's (about 3 characters a token, 1,600 per image). */
export function fakeUsage(req: LlmRequest<unknown>, out: string, model: string): Usage {
  const text = [req.system, req.brain ?? "", ...req.input.map((p) => ("text" in p ? p.text : "untrusted" in p ? p.untrusted : ""))].join("");
  const images = req.input.filter((p) => "image" in p).length;
  const base = { inputTokens: Math.ceil(text.length / 3) + images * 1600, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: Math.ceil(out.length / 3), searches: 0, images: 0, renders: 0 };
  return { ...base, costMicros: costMicros(model, base) };
}

/** The text parts of a request (handlers read the facts they were given). */
export const textOf = (req: LlmRequest<unknown>) => req.input.map((p) => ("text" in p ? p.text : "untrusted" in p ? p.untrusted : "")).join("\n");
