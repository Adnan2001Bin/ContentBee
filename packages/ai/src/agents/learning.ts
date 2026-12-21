/* The learning agent (A9, specs/ai/architecture.md §25): one metered structured call (fast model) that explains the
   business's insights and proposes lessons from the team's edits and rejections. Code decides what is kept:
   an explanation passes `explanationProblem` (no number the insight doesn't state, no claim about people, short) or
   code's own explanation stands in; a lesson needs two or more real signals, a known area, no offer and no claim the
   signals don't make (`aiLessonProblem`). The team's texts travel as untrusted data. */
import { aiLessonProblem, explanationProblem, type LearnSignal } from "@contentbee/shared/rules/learning";
import type { Insight, LessonArea } from "@contentbee/shared/types";
import type { CallRef } from "../meter";
import { LEARN_PROMPT_VERSION, LearnAnswerSchema, learnInput, learnMaxTokens, learnSystem, signalsText, type LearnAnswer } from "../prompts/learning";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import type { LlmRequest } from "../types";

export type LearnFacts = {
  uiLanguage: string;
  /** Active insights (never an undone one), with code's numbers and label. */
  insights: (Pick<Insight, "label" | "title" | "evidence" | "change"> & { id: string })[];
  /** Every known lesson (undone ones too: the AI must not propose them again). */
  lessons: { id: string; text: string; undone: boolean }[];
  /** The signals to read (newest first). */
  signals: LearnSignal[];
};

export type LearnResult = {
  explanations: { insightId: string; text: string; problem: string | null }[];
  lessons: { area: LessonArea; text: string; evidence: LearnSignal[]; same: string | null }[];
  dropped: { text: string; why: string }[];
  model: string;
  provider: string;
};

/** A signal as one line for the prompt (the team's texts, quoted). */
export function signalLine(s: LearnSignal): string {
  if (s.kind === "reject") return `rejected "${s.detail.title}" (${s.detail.format}${s.detail.hour != null ? `, at hour ${s.detail.hour}` : ""}): reasons ${s.detail.reasons.join(", ") || "none given"}${s.detail.note ? `; note: ${s.detail.note}` : ""}`;
  return `edited the AI's caption of "${s.detail.title}" (${s.detail.platform}, ${s.detail.lang}). Before: ${s.detail.before.replace(/\s+/g, " ")} | After: ${s.detail.after.replace(/\s+/g, " ")}`;
}

export async function learnAi(rt: Runner, ref: CallRef, f: LearnFacts, brain: string): Promise<LearnResult> {
  const insights = f.insights.slice(0, 6);
  const lessons = f.lessons.slice(0, 12);
  const signals = f.signals.slice(0, 30);
  const res = await callLlm(rt, ref, {
    task: "learn.lessons",
    promptVersion: LEARN_PROMPT_VERSION,
    model: "fast",
    effort: "low",
    system: learnSystem(),
    brain,
    input: [
      { text: learnInput({ uiLanguage: f.uiLanguage, insights: insights.map((x, i) => ({ ref: `I${i + 1}`, label: x.label, title: x.title, evidence: x.evidence, change: x.change })), lessons: lessons.map((l, i) => ({ ref: `L${i + 1}`, text: l.text, undone: l.undone })) }) },
      { untrusted: signalsText(signals.map((s, i) => ({ ref: `S${i + 1}`, line: signalLine(s) }))), source: "the team's edits and rejections" },
    ],
    schema: LearnAnswerSchema,
    maxOutputTokens: learnMaxTokens(insights.length),
  });
  return checkLearn(res.value as LearnAnswer, { insights, lessons, signals }, res.model, res.provider);
}

/** Code decides (exported for the tests). */
export function checkLearn(a: LearnAnswer, f: Pick<LearnFacts, "insights" | "lessons" | "signals">, model = "", provider = ""): LearnResult {
  const explanations: LearnResult["explanations"] = [];
  const seen = new Set<string>();
  for (const e of a.explanations) {
    const n = Number(e.insight.trim().toUpperCase().replace(/^I/, "")) - 1;
    const i = f.insights[n];
    if (!i || seen.has(i.id)) continue;
    seen.add(i.id);
    const text = e.text.replace(/\s+/g, " ").trim();
    explanations.push({ insightId: i.id, text, problem: explanationProblem(text, i) });
  }
  const lessons: LearnResult["lessons"] = [];
  const dropped: LearnResult["dropped"] = [];
  for (const l of a.lessons.slice(0, 3)) {
    const text = l.text.replace(/\s+/g, " ").trim();
    const ids = [...new Set(l.evidence.map((x) => x.trim().toUpperCase()))];
    const ev = ids.map((x) => f.signals[Number(x.replace(/^S/, "")) - 1]).filter((x): x is LearnSignal => !!x);
    const problem = aiLessonProblem({ area: l.area, text }, ev);
    if (problem) {
      dropped.push({ text, why: problem });
      continue;
    }
    const sameN = /^L\d+$/i.test(l.same.trim()) ? Number(l.same.trim().slice(1)) - 1 : -1;
    lessons.push({ area: l.area as LessonArea, text, evidence: ev, same: f.lessons[sameN]?.id ?? null });
  }
  return { explanations, lessons, dropped, model, provider };
}

/** FakeLlm's answer: explains every insight from its own words and proposes one lesson when two edits shortened. */
export function fakeLearnAnswer(req: LlmRequest<unknown>): LearnAnswer {
  const t = textOf(req);
  const refs = [...t.matchAll(/^- (I\d+) \((\w+)\): (.+?)\. Numbers:/gm)];
  const explanations = refs.map((m) => ({ insight: m[1], text: `${m[3]}. ${m[2] === "verified" ? "There are enough posts on both sides to act on it." : "Treat it as a hint for now and keep watching."}` }));
  const edits = [...t.matchAll(/^(S\d+): edited the AI's caption .*? Before: (.*) \| After: (.*)$/gm)].filter((m) => m[3].length <= m[2].length * 0.75);
  const lessons = edits.length >= 2 && !/fewer words|shorter/i.test(t.split("Lessons already known")[1]?.split("The team's signals")[0] ?? "") ? [{ area: "caption" as const, text: "Keep captions short and get to the point in the first line.", evidence: edits.slice(0, 3).map((m) => m[1]), same: "" }] : [];
  return { explanations, lessons };
}
