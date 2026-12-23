/* (R1) The trend-reading suggestions agent: one fast, metered call; code keeps only clean hashtags and competitors from
   the candidate list (never an invented handle). */
import { checkPicks, PICK_LIMITS, type CompetitorCandidate, type TrendPicks } from "@contentbee/shared/rules/trends";
import type { CallRef } from "../meter";
import { TRENDS_PROMPT_VERSION, TrendSuggestAnswerSchema, trendsInput, trendsSystem, type TrendSuggestAnswer } from "../prompts/trends";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import type { LlmRequest } from "../types";

export type TrendSuggestFacts = { business: string; products: string[]; city: string; country: string; language: string; brandHashtags: string[]; candidates: CompetitorCandidate[] };

export async function suggestTrends(rt: Runner, ref: CallRef, f: TrendSuggestFacts, brain: string): Promise<{ picks: TrendPicks; model: string; provider: string }> {
  const candidates = f.candidates.slice(0, 12).map((c, i) => ({ id: `C${i + 1}`, ...c }));
  const res = await callLlm(rt, ref, {
    task: "trends.suggest",
    promptVersion: TRENDS_PROMPT_VERSION,
    model: "research",
    effort: "low",
    system: trendsSystem(),
    brain,
    input: [{ text: trendsInput({ ...f, candidates }) }],
    schema: TrendSuggestAnswerSchema,
    maxOutputTokens: 800,
  });
  return { picks: toPicks(res.value, candidates), model: res.model, provider: res.provider };
}

/** Code decides: hashtags cleaned and capped, competitors only from the list. */
export function toPicks(a: TrendSuggestAnswer, candidates: readonly (CompetitorCandidate & { id: string })[]): TrendPicks {
  const chosen = a.competitors.map((id) => candidates.find((c) => c.id === id.trim().toUpperCase())).filter((c): c is NonNullable<typeof c> => !!c);
  const { picks } = checkPicks({ hashtags: a.hashtags, competitors: chosen.map((c) => ({ platform: c.platform, handle: c.handle })) });
  return { hashtags: picks.hashtags.slice(0, PICK_LIMITS.hashtags.max), competitors: picks.competitors.slice(0, PICK_LIMITS.competitors.max) };
}

/** The fake's answer: hashtags from the input's words, the first two candidates, and one invented id code drops. */
export function fakeTrendsAnswer(req: LlmRequest<unknown>): TrendSuggestAnswer {
  const t = textOf(req);
  const products = (t.match(/^Products: (.*)$/m)?.[1] ?? "").split(";").map((p) => p.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")).filter(Boolean);
  const ids = [...t.matchAll(/^- (C\d+):/gm)].map((m) => m[1]);
  return { hashtags: ["#ShopSmall", "handmade", ...products.slice(0, 4), "giftideas", "local finds", "smallbusiness"], competitors: [...ids.slice(0, 2), "C99"] };
}
