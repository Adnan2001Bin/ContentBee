/* One metered AI call with the recovery rules of specs/ai/architecture.md §7. No call runs without a reservation;
   every attempt that reached the provider is recorded with its real cost (a failed answer can still cost tokens).
   - schema failure → one repair try with the validation problems → (fast model) one try on the writer model → fail
   - cut at the output limit → one try with a larger limit → fail (a cut answer is never saved)
   - refusal → the adapter already tried its fallback model → `refused` (the caller flags it for a person)
   - provider down → `unavailable` (jobs retry later; quick calls fall back to the stand-ins) */
import { Meter, type CallRef } from "./meter";
import { estimateInputTokens, estimateMicros } from "./prices";
import { AiError, type LlmProvider, type LlmRequest, type LlmResult } from "./types";

export type Runner = { provider: LlmProvider; meter: Meter };

async function attempt<T>(rt: Runner, ref: CallRef, req: LlmRequest<T>): Promise<LlmResult<T>> {
  const model = rt.provider.modelFor(req.model);
  const texts = [req.system, req.brain ?? "", ...req.input.map((p) => ("text" in p ? p.text : "untrusted" in p ? p.untrusted : ""))];
  const images = req.input.filter((p) => "image" in p).length;
  const estimate = estimateMicros(model, { inputTokens: estimateInputTokens(texts, images), maxOutputTokens: req.maxOutputTokens, searches: req.tools?.length ? (req.maxSearches ?? 3) : 0 });
  const reservation = await rt.meter.reserve(ref, req.task, rt.provider.name, model, estimate);
  try {
    const res = await rt.provider.generate(req);
    await rt.meter.record(ref, reservation, res.model, res.usage);
    return res;
  } catch (e) {
    const usage = e instanceof AiError ? e.usage : undefined;
    if (usage && usage.costMicros > 0) await rt.meter.record(ref, reservation, e instanceof AiError ? (e.opts.model ?? model) : model, usage);
    else await rt.meter.release(ref, reservation);
    throw e;
  }
}

export async function callLlm<T>(rt: Runner, ref: CallRef, req: LlmRequest<T>): Promise<LlmResult<T>> {
  try {
    return await attempt(rt, ref, req);
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    if (e.kind === "truncated") return attempt(rt, ref, { ...req, maxOutputTokens: req.maxOutputTokens * 2 });
    if (e.kind !== "schema") throw e;
    const repair: LlmRequest<T> = { ...req, input: [...req.input, { text: `Your previous answer did not match the required JSON shape (${e.opts.detail ?? "invalid"}). Answer again with valid JSON only.` }] };
    try {
      return await attempt(rt, ref, repair);
    } catch (e2) {
      if (e2 instanceof AiError && e2.kind === "schema" && req.model === "fast") return attempt(rt, ref, { ...repair, model: "writer" });
      throw e2;
    }
  }
}
