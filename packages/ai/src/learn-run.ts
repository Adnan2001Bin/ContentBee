/* The learning loop's run (A9, specs/ai/architecture.md §25): reads the team's signals of the last 60 days and the
   active insights inside the workspace; code's rule lessons first, then the learning agent (when the AI is on) for
   explanations and lessons, every word checked by code. Writes the lessons (a lesson the owner undid stays undone; an
   AI lesson like an undone one is never added), the insights' explanations (code's own when the AI's fails or the AI
   is off), marks the signals read and writes one audit line when something new was learned. */
import { billingRepo, analyticsRepo, auditRepo, learningRepo, systemRepo, withSystem, withWorkspace, workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { markets } from "@contentbee/shared/markets/registry";
import { formatTime, instantToWallTime, wallTimeToInstant, dayKey } from "@contentbee/shared/rules/format";
import { aiLessonKey, evidenceOf, LEARN_AFTER_SIGNALS, LESSON_WINDOW_DAYS, ruleExplanation, ruleLessons, sameLesson, type EditDetail, type LearnSignal, type RejectDetail } from "@contentbee/shared/rules/learning";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import type { ResearchLabel, WallTime } from "@contentbee/shared/types";
import { learnAi } from "./agents/learning";
import { uiLanguage } from "./agents/text";
import { loadBrain } from "./brain";
import { LEARN_PROMPT_VERSION } from "./prompts/learning";
import type { AiRuntime } from "./runtime";
import { AiError } from "./types";
import { inlineJob, startJob, type JobView } from "./jobs";

export type LearnDeps = { db: Db; now: () => Date; rt: AiRuntime | null };
export type LearnRef = { workspaceId: string; memberId: string | null; runId?: string | null };
export type LearnOutcome = { by: "ai" | "rules"; fallback: "off" | "failed" | "cap" | null; lessons: number; added: number; explained: number; signals: number; model: string; provider: string };

const pad = (n: number) => String(n).padStart(2, "0");

type Loaded = {
  tz: string;
  nowWall: WallTime;
  hour: (h: number) => string;
  signals: LearnSignal[];
  signalIds: string[];
  insights: analyticsRepo.InsightRow[];
  lessons: learningRepo.LessonRow[];
  brain: string;
};

async function load(s: ScopedTx, now: Date): Promise<Loaded> {
  const w = await workspacesRepo.getCurrent(s);
  if (!w) throw new Error("learning: the workspace is gone");
  const region = regionOfStored(w, markets.regions());
  const tz = region.timezone;
  const today = dayKey(now, tz);
  const rows = await learningRepo.signalsSince(s, new Date(now.getTime() - LESSON_WINDOW_DAYS * 864e5), 60);
  const signals = rows.map((r): LearnSignal => {
    const at = instantToWallTime(r.at, tz);
    return r.kind === "edit" ? { id: r.id, kind: "edit", postId: r.postId, at, detail: r.detail as EditDetail } : { id: r.id, kind: "reject", postId: r.postId, at, detail: r.detail as RejectDetail };
  });
  return {
    tz,
    nowWall: instantToWallTime(now, tz),
    hour: (h: number) => formatTime(wallTimeToInstant(`${today}T${pad(h)}:00`, tz), region),
    signals,
    signalIds: rows.filter((r) => !r.learnedAt).map((r) => r.id),
    insights: await analyticsRepo.listInsights(s),
    lessons: await learningRepo.listLessons(s),
    brain: (await loadBrain(s)).text,
  };
}

const explanationFresh = (r: analyticsRepo.InsightRow) => {
  const e = r.explanation as { title?: string; evidence?: string; by?: string } | null;
  return !!e && e.title === r.title && e.evidence === r.evidence;
};

/** One learning run for a workspace (the job's handler, the API's inline run when the AI is off, the sweep). */
export async function learnRun(d: LearnDeps, ref: LearnRef, progress: (pct: number) => Promise<void> = async () => {}): Promise<LearnOutcome> {
  const now = d.now();
  const l = await withWorkspace(d.db, ref.workspaceId, (s) => load(s, now));
  await progress(10);
  const rules = ruleLessons(l.signals, l.nowWall, { hour: l.hour });
  const active = l.insights.filter((i) => !i.undone);
  let by: LearnOutcome["by"] = "rules";
  let fallback: LearnOutcome["fallback"] = d.rt ? null : "off";
  let model = "";
  let provider = "stand-in";
  let ai: Awaited<ReturnType<typeof learnAi>> | null = null;
  // The AI is asked only when there is something to read: new signals, or an insight without its explanation.
  const needAi = l.signalIds.length > 0 || active.some((i) => !explanationFresh(i) || (i.explanation as { by?: string } | null)?.by !== "ai");
  if (d.rt && needAi && (active.length || l.signals.length)) {
    try {
      ai = await learnAi(
        d.rt,
        { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId ?? null, jobId: ref.runId ?? null },
        {
          uiLanguage: uiLanguage(),
          insights: active.map((i) => ({ id: i.id, label: i.label as ResearchLabel, title: i.title, evidence: i.evidence, change: i.change })),
          // known lessons: the stored ones (undone ones too) and code's lessons of this run, so the AI can say "same"
          lessons: [...l.lessons.map((x) => ({ id: x.id, text: x.text, undone: x.undone })), ...rules.filter((r) => !l.lessons.some((x) => x.key === r.key)).map((r) => ({ id: r.key, text: r.text, undone: false }))],
          signals: l.signals,
        },
        l.brain,
      );
      by = "ai";
      model = ai.model;
      provider = ai.provider;
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      fallback = e.kind === "cap" ? "cap" : "failed";
    }
  }
  await progress(70);
  const at = d.now();
  return withWorkspace(d.db, ref.workspaceId, async (s) => {
    const before = new Set(l.lessons.map((x) => x.key));
    let added = 0;
    // 1. Code's lessons (their key keeps the owner's Undo).
    for (const r of rules) {
      await learningRepo.upsertLesson(s, { key: r.key, area: r.area, text: r.text, evidence: r.evidence, summary: r.summary, effect: r.effect, by: "rules" }, at);
      if (!before.has(r.key)) added++;
    }
    // 2. The AI's lessons: not one code already has, not like one the owner undid.
    const known = [...l.lessons.map((x) => ({ text: x.text, undone: x.undone })), ...rules.map((r) => ({ text: r.text, undone: false }))];
    for (const x of ai?.lessons ?? []) {
      if (x.same || known.some((k) => sameLesson(k.text, x.text))) continue;
      const key = aiLessonKey(x.area, x.text);
      await learningRepo.upsertLesson(s, { key, area: x.area, text: x.text, evidence: x.evidence.map(evidenceOf), summary: `${x.evidence.length} edits and rejections`, effect: null, by: "ai", model, promptVersion: LEARN_PROMPT_VERSION }, at);
      known.push({ text: x.text, undone: false });
      if (!before.has(key)) added++;
    }
    // 3. Explanations: the AI's when it passed code's check, else code's own (kept while the numbers stay the same).
    let explained = 0;
    for (const i of active) {
      const e = ai?.explanations.find((x) => x.insightId === i.id);
      const prev = i.explanation as { by?: string } | null;
      if (e && !e.problem) {
        await analyticsRepo.setInsightExplanation(s, i.id, { text: e.text, by: "ai", model, promptVersion: LEARN_PROMPT_VERSION, title: i.title, evidence: i.evidence, at: at.toISOString() });
        explained++;
      } else if (!explanationFresh(i) || (!prev?.by && !e)) {
        const key = (i.source as { key?: string } | null)?.key;
        await analyticsRepo.setInsightExplanation(s, i.id, { text: ruleExplanation({ label: i.label as ResearchLabel, ...(key ? { key } : {}) }), by: "rules", title: i.title, evidence: i.evidence, at: at.toISOString() });
        explained++;
      }
    }
    await learningRepo.markLearned(s, l.signalIds, at);
    if (added) await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: by === "ai" ? "ai" : "system", action: "lessons.learned", detail: { what: `Learned ${added === 1 ? "1 lesson" : `${added} lessons`} from the team's edits and rejections${by === "ai" ? " with the AI" : ""}` } });
    const lessons = (await learningRepo.listLessons(s)).length;
    return { by, fallback, lessons, added, explained, signals: l.signalIds.length, model, provider };
  });
}

/** Starts the learning job for a workspace (joins one already queued or running): the AI's when it is on, else code's
 *  rules right here. The API calls it after a rejection or an edit once enough new signals are waiting, and from the
 *  Refresh button; the sweep calls it for workspaces that have something to learn. */
export async function startLearning(d: { db: Db; clock: { now(): Date }; rt: AiRuntime | null }, ref: { workspaceId: string; memberId: string | null }): Promise<JobView> {
  const day = d.clock.now().toISOString().slice(0, 10);
  if (!d.rt) return inlineJob({ db: d.db, clock: d.clock as AiRuntime["clock"] }, ref, "learn.rebuild", { day }, "learn", (runId) => learnRun({ db: d.db, now: () => d.clock.now(), rt: null }, { ...ref, runId }));
  return startJob(d.rt, ref, "learn.rebuild", { day }, "learn");
}

/** Whether enough new signals wait for a learning run. */
export const learningDue = (db: Db, workspaceId: string) => withWorkspace(db, workspaceId, (s) => learningRepo.unlearnedCount(s)).then((n) => n >= LEARN_AFTER_SIGNALS);

/** (A9) The learning part of the worker's hourly maintenance: workspaces with unread signals or an insight without its
 *  explanation. With the AI on, only with `autorun` (a local worker never spends AI money by itself); with the AI off,
 *  code's rules run right here. */
export async function learnSweep(d: { db: Db; systemDb: Db; clock: { now(): Date }; rt: AiRuntime | null; autorun: boolean }, opts: { limit?: number } = {}): Promise<{ started: number; off?: true }> {
  if (d.rt && !d.autorun) return { started: 0, off: true };
  const all = await withSystem(d.systemDb, (s) => systemRepo.learnCandidates(s, opts.limit ?? 200));
  let started = 0;
  for (const w of all) {
    // (B11a) the weekly learning report is a Growth feature (plan gate "learning_report")
    if (!(await withWorkspace(d.db, w.workspaceId, (s) => billingRepo.gateOn(s, "learning_report")))) continue;
    await startLearning(d, { workspaceId: w.workspaceId, memberId: null }).catch(() => null);
    started++;
  }
  return { started };
}
