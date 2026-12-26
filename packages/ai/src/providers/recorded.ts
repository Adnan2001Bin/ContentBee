/* RecordedLlm (specs/ai/testing.md §1): replays real answers recorded once by hand (`pnpm --filter @contentbee/ai
   record`, with a key) and stored as JSON in packages/ai/test/recordings/. A recording is keyed by task + prompt
   version + a hash of the whole request (rules, brain block, input, image bytes, schema), so a prompt change
   without a new recording fails the test instead of replaying a stale answer. Recordings hold no keys or personal data. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { BRAND } from "@contentbee/shared/brand";
import { parseAnswer } from "../structured";
import type { Citation, LlmProvider, LlmRequest, LlmResult, ModelRole, Usage } from "../types";

export type Recording = {
  key: string;
  task: string;
  promptVersion: string;
  model: string;
  provider: string;
  /** The model's answer (JSON), exactly as it came back. */
  answer: unknown;
  usage: Usage;
  citations: Citation[];
  recordedAt: string;
};

/** (BR1) The product's name in the prompts when the answers were recorded. A rename changes no answer and recording
 *  again costs money, so the fingerprint is made with this name; everything else in a prompt still counts. */
const RECORDED_NAME = "ContentBee";

/** The request's fingerprint. Images count by their bytes' hash; the schema by its JSON schema. */
export function requestKey(req: LlmRequest<unknown>): string {
  const h = createHash("sha256");
  const parts = req.input.map((p) => ("image" in p ? { image: createHash("sha256").update(p.image.data).digest("hex"), mime: p.image.mime } : p));
  // (2026-12-24) "research" keys like "writer": the research-based tasks were "writer" when recorded, and the role only
  // picks the model id, which a recording keeps itself
  const request = JSON.stringify({ task: req.task, v: req.promptVersion ?? "", model: req.model === "research" ? "writer" : req.model, effort: req.effort ?? null, system: req.system, brain: req.brain ?? null, input: parts, max: req.maxOutputTokens, tools: req.tools ?? [], ...(req.functions?.length ? { functions: req.functions.map((f) => ({ name: f.name, description: f.description, parameters: z.toJSONSchema(f.parameters, { unrepresentable: "any" }) })) } : {}), schema: z.toJSONSchema(req.schema, { unrepresentable: "any" }) });
  h.update(request.replaceAll(BRAND.name, RECORDED_NAME));
  return `${req.task}@${req.promptVersion ?? "0"}:${h.digest("hex").slice(0, 24)}`;
}

export function loadRecordings(dir: string): Recording[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => {
      const data = JSON.parse(readFileSync(join(dir, f), "utf8")) as Recording | Recording[];
      return Array.isArray(data) ? data : [data];
    });
}

export class MissingRecordingError extends Error {
  constructor(readonly key: string) {
    super(`No recording for ${key}. The prompt or input changed: record it again with \`pnpm --filter @contentbee/ai record\` (needs a key in .env).`);
    this.name = "MissingRecordingError";
  }
}

export class RecordedLlm implements LlmProvider {
  readonly name = "recorded";
  private readonly byKey: Map<string, Recording>;

  /** `record`: a real provider whose answers are saved to `dir` (record mode); without it, replay only. */
  constructor(
    recordings: Recording[],
    private readonly opts: { models?: { writer: string; fast: string; research?: string }; record?: { provider: LlmProvider; dir: string } } = {},
  ) {
    this.byKey = new Map(recordings.map((r) => [r.key, r]));
  }

  modelFor(role: ModelRole): string {
    return this.opts.record?.provider.modelFor(role) ?? (role === "research" ? (this.opts.models?.research ?? this.opts.models?.writer) : this.opts.models?.[role]) ?? "claude-haiku-5-5";
  }

  async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    const key = requestKey(req as LlmRequest<unknown>);
    const hit = this.byKey.get(key);
    if (hit) {
      const value = parseAnswer(JSON.stringify(hit.answer), req.schema, { model: hit.model, usage: hit.usage });
      return { value, usage: hit.usage, citations: hit.citations, model: hit.model, provider: this.name };
    }
    const rec = this.opts.record;
    if (!rec) throw new MissingRecordingError(key);
    const res = await rec.provider.generate(req);
    const r: Recording = { key, task: req.task, promptVersion: req.promptVersion ?? "0", model: res.model, provider: res.provider, answer: res.value, usage: res.usage, citations: res.citations, recordedAt: new Date().toISOString() };
    mkdirSync(rec.dir, { recursive: true });
    writeFileSync(join(rec.dir, `${key.replace(/[^\w.@-]/g, "_")}.json`), `${JSON.stringify(r, null, 2)}\n`);
    this.byKey.set(key, r);
    return res;
  }
}
