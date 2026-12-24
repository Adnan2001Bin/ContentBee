/* (R3) The trend check's agent: one fast, metered call that picks at most one of code's strong trends and names one post
   idea about the business's own products in its format. Code checks what comes back (trend-check-run.ts with
   shared/rules/trend-check.ts `trendIdeaProblem`): an unknown trend id, an idea that doesn't fit, names an offer the
   business didn't set or repeats the week's plan never becomes a post. */
import type { TrendCandidate, TrendIdea } from "@contentbee/shared/rules/trend-check";
import { formatWord } from "@contentbee/shared/rules/trends";
import type { SoftwareFacts } from "@contentbee/shared/rules/facts";
import type { CallRef } from "../meter";
import { trendCheckPromptVersion, TrendCheckAnswerSchema, trendCheckBlock, trendCheckInput, trendCheckSystem, type TrendCheckAnswer } from "../prompts/trend-check";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import type { LlmRequest } from "../types";

export type TrendCheckFacts = {
  uiLanguage: string;
  today: string;
  business: string;
  products: { id: string; name: string }[];
  offer: string | null;
  candidates: TrendCandidate[];
  planned: { title: string }[];
  /** Platform names from the registry. */
  name: (platform: string) => string;
  /** A date as the interface language writes it. */
  fmtDate: (isoDate: string) => string;
  /** (BT1) What a software business's own words back: the software rules apply. */
  software?: SoftwareFacts | null;
};

export async function trendCheckAi(rt: Runner, ref: CallRef, f: TrendCheckFacts, brain: string): Promise<{ idea: TrendIdea | null; model: string; provider: string }> {
  const trends = f.candidates.map((c, i) => ({
    ref: `T${i + 1}`,
    title: c.title,
    platform: f.name(c.platform),
    format: formatWord(c.format, 1),
    seen: `${c.leadCount} of ${c.posts} top posts on ${c.pages.slice(0, 3).join(", ")}, read ${f.fmtDate(c.readAt.slice(0, 10))}`,
    support: [...(c.support.own ? [`the business's own insights: ${c.support.own.title}`] : []), ...(c.support.web ? [`this week's web research: ${c.support.web.title}`] : []), ...(c.support.pages ? [`seen on ${c.support.pages + 1} pages`] : [])],
  }));
  const products = f.products.slice(0, 12).map((p, i) => ({ ref: `R${i + 1}`, name: p.name }));
  const block = trendCheckBlock(
    f.candidates.flatMap((c, i) => [...c.hooks.map((h) => `T${i + 1} opening line: "${h}"`), ...c.sounds.map((s) => `T${i + 1} sound: "${s}"`)]),
  );
  const res = await callLlm(rt, ref, {
    task: "trend.check",
    promptVersion: trendCheckPromptVersion(!!f.software),
    model: "research",
    effort: "low",
    system: trendCheckSystem(!!f.software),
    brain,
    input: [{ text: trendCheckInput({ uiLanguage: f.uiLanguage, today: f.today, business: f.business, products, offer: f.offer, trends, planned: f.planned.slice(0, 20).map((p) => p.title), ...(f.software ? { forSoftware: { trial: f.software.trial } } : {}) }) }, ...(block ? [block] : [])],
    schema: TrendCheckAnswerSchema,
    maxOutputTokens: 500,
  });
  return { idea: toIdea(res.value, f.candidates, f.products), model: res.model, provider: res.provider };
}

/** The answer as an idea (null: the model said none fits). The product only from the list; the key from the trend id. */
export function toIdea(a: TrendCheckAnswer, candidates: readonly TrendCandidate[], products: readonly { id: string; name: string }[]): TrendIdea | null {
  const id = a.pick.trim().toUpperCase();
  if (!/^T\d+$/.test(id)) return null;
  const c = candidates[Number(id.slice(1)) - 1];
  const p = /^R\d+$/i.test(a.product.trim()) ? products[Number(a.product.trim().slice(1)) - 1] : undefined;
  return { key: c?.key ?? `unknown:${id}`, title: a.idea.replace(/\s+/g, " ").trim().slice(0, 80), productId: p?.id ?? null, reason: a.reason.replace(/\s+/g, " ").trim().slice(0, 200), fitsBusiness: a.fitsBusiness };
}

/** The fake's answer: the first trend and the first product ("How to style the …"; (BT1) "How to get started with …" for
 *  software); a business whose description says "off-brand" gets fitsBusiness false (golden case). */
export function fakeTrendCheckAnswer(req: LlmRequest<unknown>): TrendCheckAnswer {
  const t = textOf(req);
  const product = t.match(/^- R1: (.+)$/m)?.[1]?.trim() ?? "";
  const first = t.match(/^- (T\d+):/m)?.[1] ?? "none";
  if (/off-brand/i.test(t.match(/^The business: (.*)$/m)?.[1] ?? "")) return { pick: "none", idea: "", product: "", reason: "None of these suits the business.", fitsBusiness: false };
  if (/^Free trial: /m.test(t)) return { pick: first, idea: product ? `How to get started with ${product}` : "Behind the scenes: how we build it", product: product ? "R1" : "", reason: "Your niche's top posts use this format and it shows what your software does.", fitsBusiness: true };
  return { pick: first, idea: product ? `How to style the ${product}` : "Behind the scenes at the studio", product: product ? "R1" : "", reason: "Your niche's top posts use this format and it shows your products well.", fitsBusiness: true };
}
