/* The learning loop's rules (A9, specs/ai/architecture.md §25). Pure code, shared by the API, the worker, the AI layer
   and the mock:
   - signals: what a person did that teaches something (an edit of the AI's caption, a rejection with its reasons);
   - rule lessons: what code can read from the signals on its own (two or more of the same kind in 60 days): an hour the
     team keeps rejecting, a reason they keep giving, captions they keep cutting down. The AI may add lessons (each
     points at the signals it stands on; code checks them), never remove code's;
   - effects: what an active lesson or insight changes in code (the planner avoids an hour). An undone lesson or insight
     changes nothing and is never sent to the AI;
   - explanations: the AI explains an insight's numbers in plain words; code checks them (no number the insight
     doesn't state, no claim about people, short) and writes its own when the AI's fails or the AI is off;
   - the weekly experiment: one post a week tries one thing (a question as the hook, another hour or another format),
     labelled as an experiment; one post is a hint, never proof.
   Nothing here names a language, country or platform: hours are formatted by the caller (region), format names come
   from the platform types, reasons are the shared reject chips. */
import { FORMAT_LABEL, type Format } from "../platforms/types";
import type { Insight, Lesson, LessonArea, LessonEffect, LessonEvidence, WallTime } from "../types";
import { unbackedPeopleClaim } from "./facts";
import { numbersIn } from "./research";
import { REJECT_REASONS } from "./telegram";
import type { PlanExperiment } from "./strategy";
export type { PlanExperiment };

/** A lesson needs at least this many signals behind it. */
export const LESSON_MIN_EVIDENCE = 2;
/** Signals older than this teach nothing new. */
export const LESSON_WINDOW_DAYS = 60;
/** A learning run starts after this many new signals (or on the maintenance sweep). */
export const LEARN_AFTER_SIGNALS = 2;
/** The most lessons a workspace keeps active in prompts. */
export const LESSONS_IN_PROMPT = 8;
/** An explanation's longest length. */
export const EXPLANATION_MAX = 280;

/* ---------- signals ---------- */

export type EditDetail = { title: string; platform: string; lang: string; before: string; after: string };
export type RejectDetail = { title: string; reasons: string[]; note: string; hour: number | null; format: string; pillar: string; platforms: string[] };
export type LearnSignal =
  | { id: string; kind: "edit"; postId: string | null; at: WallTime; detail: EditDetail }
  | { id: string; kind: "reject"; postId: string | null; at: WallTime; detail: RejectDetail };

/** The longest before/after text a signal keeps (evidence, not an archive). */
export const SIGNAL_TEXT_MAX = 600;
const cut = (t: string, n = SIGNAL_TEXT_MAX) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** A rejection's reason as the chips it holds and the person's own note (the app joins the chosen chips with ", " and
 *  may add a note; Telegram sends one chip). */
export function parseRejectReason(reason: string | null | undefined): { reasons: string[]; note: string } {
  const raw = (reason ?? "").trim();
  if (!raw) return { reasons: [], note: "" };
  const chips: string[] = [];
  let rest = raw;
  for (const c of [...REJECT_REASONS].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(^|[,;·\\n]\\s*)${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s*([,;·:\\n]|$))`, "i");
    if (re.test(rest)) {
      chips.push(c);
      rest = rest.replace(re, "$1");
    }
  }
  const note = rest.replace(/^[\s,;·:–—-]+|[\s,;·:–—-]+$/g, "").replace(/\s*[,;]\s*[,;]\s*/g, ", ").trim();
  return { reasons: REJECT_REASONS.filter((r) => chips.includes(r)), note: cut(note, 300) };
}

/** Whether a person's edit of the AI's caption teaches something: the text changed by more than a few letters
 *  (a typo fix or one word teaches nothing). */
export function editTeaches(before: string, after: string): boolean {
  const a = before.trim();
  const b = after.trim();
  if (!a || !b || a === b) return false;
  const words = (t: string) => new Set(t.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
  const wa = words(a);
  const wb = words(b);
  const changed = [...wa].filter((w) => !wb.has(w)).length + [...wb].filter((w) => !wa.has(w)).length;
  return changed >= 4 || Math.abs(a.length - b.length) >= Math.max(20, a.length * 0.2) || emojiCount(a) !== emojiCount(b) || bangs(a) !== bangs(b);
}

export const editSignal = (d: { title: string; platform: string; lang: string; before: string; after: string }): EditDetail => ({ ...d, title: cut(d.title, 120), before: cut(d.before), after: cut(d.after) });

const emojiCount = (t: string) => (t.match(/\p{Extended_Pictographic}/gu) ?? []).length;
const bangs = (t: string) => (t.match(/[!¡！]/gu) ?? []).length;

/* ---------- lessons code reads from the signals ---------- */

export type LessonDraft = { key: string; area: LessonArea; text: string; evidence: LessonEvidence[]; summary: string; effect: LessonEffect | null };
export type LearnFmt = { hour: (h: number) => string };

/** One line of evidence for a signal ("Rejected: Timing · ‘Linen dress’"). */
export function evidenceOf(s: LearnSignal): LessonEvidence {
  if (s.kind === "reject") {
    const d = s.detail;
    const why = [d.reasons.join(", "), d.note ? `“${d.note}”` : ""].filter(Boolean).join(" · ");
    return { kind: "reject", postId: s.postId, title: d.title, at: s.at, detail: `Rejected${why ? `: ${why}` : ""}` };
  }
  const d = s.detail;
  return { kind: "edit", postId: s.postId, title: d.title, at: s.at, detail: editSummary(d.before, d.after), before: d.before, after: d.after };
}

/** What an edit changed, in words code can tell. */
export function editSummary(before: string, after: string): string {
  const parts: string[] = [];
  const a = [...before.trim()].length;
  const b = [...after.trim()].length;
  if (b <= a * 0.75) parts.push(`shortened from ${a} to ${b} characters`);
  else if (b >= a * 1.33) parts.push(`lengthened from ${a} to ${b} characters`);
  if (emojiCount(after) < emojiCount(before)) parts.push(emojiCount(after) ? "fewer emojis" : "emojis removed");
  if (bangs(after) < bangs(before)) parts.push("fewer exclamation marks");
  return parts.length ? `Edited the AI's caption: ${parts.join(", ")}` : "Edited the AI's caption";
}

const within = (s: LearnSignal, now: WallTime) => Date.parse(`${now}Z`) - Date.parse(`${s.at}Z`) <= LESSON_WINDOW_DAYS * 864e5;

const REASON_LESSON: Record<string, { key: string; area: LessonArea; text: string }> = {
  Tone: { key: "reject:tone", area: "caption", text: "Keep captions closer to the brand's tone: the team rejected posts for their tone." },
  "Price or offer": { key: "reject:offer", area: "offer", text: "Double-check prices and offers before suggesting a post: the team rejected posts over them." },
  "Wrong product": { key: "reject:product", area: "product", text: "Pick the product that fits the post's idea: the team rejected posts for showing the wrong product." },
  "Wrong plan or feature": { key: "reject:plan", area: "product", text: "Pick the plan or feature that fits the post's idea: the team rejected posts for showing the wrong one." },
  Image: { key: "reject:image", area: "image", text: "Take more care with the picture: the team rejected posts for their image." },
};

/** The lessons code reads from the signals of the last 60 days, each with at least two signals behind it. */
export function ruleLessons(signals: readonly LearnSignal[], now: WallTime, fmt: LearnFmt): LessonDraft[] {
  const recent = signals.filter((s) => within(s, now));
  const rejects = recent.filter((s): s is Extract<LearnSignal, { kind: "reject" }> => s.kind === "reject");
  const edits = recent.filter((s): s is Extract<LearnSignal, { kind: "edit" }> => s.kind === "edit");
  const out: LessonDraft[] = [];
  const add = (key: string, area: LessonArea, text: string, ss: LearnSignal[], summary: string, effect: LessonEffect | null = null) => {
    if (ss.length >= LESSON_MIN_EVIDENCE) out.push({ key, area, text, evidence: ss.slice(0, 6).map(evidenceOf), summary, effect });
  };
  // Timing: the same hour rejected for its time again and again → the planner avoids it.
  const byHour = new Map<number, LearnSignal[]>();
  for (const s of rejects) if (s.detail.reasons.includes("Timing") && s.detail.hour != null) byHour.set(s.detail.hour, [...(byHour.get(s.detail.hour) ?? []), s]);
  for (const [h, ss] of [...byHour].sort((a, b) => b[1].length - a[1].length))
    add(`timing:hour:${h}`, "timing", `Avoid posting at ${fmt.hour(h)}: the team rejected posts at that time for their timing.`, ss, `${ss.length} posts at ${fmt.hour(h)} rejected for their timing`, { kind: "avoid_hour", hour: h });
  for (const [reason, l] of Object.entries(REASON_LESSON)) {
    const ss = rejects.filter((s) => s.detail.reasons.includes(reason));
    add(l.key, l.area, l.text, ss, `${ss.length} posts rejected for “${reason}”`);
  }
  // Edits of the AI's captions.
  const len = (t: string) => [...t.trim()].length;
  const shorter = edits.filter((s) => len(s.detail.after) <= len(s.detail.before) * 0.75);
  add("edit:shorter", "caption", "Write shorter captions: the team cut the AI's captions down.", shorter, `${shorter.length} captions cut down by the team`);
  const longer = edits.filter((s) => len(s.detail.after) >= len(s.detail.before) * 1.33);
  add("edit:longer", "caption", "Write fuller captions: the team added to the AI's captions.", longer, `${longer.length} captions made longer by the team`);
  const emoji = edits.filter((s) => emojiCount(s.detail.after) < emojiCount(s.detail.before));
  add("edit:emoji", "caption", "Use fewer emojis: the team removed them from the AI's captions.", emoji, `${emoji.length} captions with emojis removed`);
  const bang = edits.filter((s) => bangs(s.detail.after) < bangs(s.detail.before));
  add("edit:exclaim", "caption", "Use fewer exclamation marks: the team removed them from the AI's captions.", bang, `${bang.length} captions with exclamation marks removed`);
  return out;
}

/** An AI lesson code keeps: an area it knows, 2+ evidence signals that exist, short, no offer, no claim about people
 *  the evidence doesn't make. `evidence`: the signals it named. */
export function aiLessonProblem(l: { area: string; text: string }, evidence: readonly LearnSignal[]): string | null {
  const t = l.text.trim();
  if (!LESSON_AREAS_ALL.includes(l.area as LessonArea)) return "area";
  if (evidence.length < LESSON_MIN_EVIDENCE) return "evidence";
  if (t.length < 12 || t.length > 200) return "length";
  // An offer is the owner's to set (A3): a lesson never tells the AI to offer anything.
  if (l.area === "offer") return "offer";
  const said = evidence.map((s) => (s.kind === "edit" ? `${s.detail.before}\n${s.detail.after}` : `${s.detail.reasons.join(" ")} ${s.detail.note} ${s.detail.title}`)).join("\n");
  if (unbackedPeopleClaim(t, said)) return "people";
  const nums = new Set(numbersIn(said));
  if (numbersIn(t).some((n) => !nums.has(n))) return "numbers";
  return null;
}
const LESSON_AREAS_ALL: LessonArea[] = ["caption", "topic", "timing", "format", "product", "image", "offer"];

/** The active lessons (not undone), newest evidence first. */
export const activeLessons = (lessons: readonly Pick<Lesson, "undone">[]) => lessons.filter((l) => !l.undone);

/** The lessons the caption writer follows (active, about captions). */
export const captionLessons = (lessons: readonly Pick<Lesson, "undone" | "area" | "text">[]) => lessons.filter((l) => !l.undone && l.area === "caption").map((l) => l.text).slice(0, LESSONS_IN_PROMPT);

/** The hours the planner avoids: active "avoid this hour" lessons and the weaker hour of an active "posts at X beat
 *  posts at Y" insight. An undone lesson or insight avoids nothing. */
export function avoidHours(lessons: readonly Pick<Lesson, "undone" | "effect">[], insights: readonly Pick<Insight, "undone" | "key">[] = []): number[] {
  const out = new Set<number>();
  for (const l of lessons) if (!l.undone && l.effect?.kind === "avoid_hour") out.add(l.effect.hour);
  for (const i of insights) {
    const m = !i.undone && i.key ? /^hour:(\d+):(\d+)$/.exec(i.key) : null;
    if (m) out.add(Number(m[2]));
  }
  return [...out].sort((a, b) => a - b);
}

/* ---------- insight explanations ---------- */

/** Why an AI explanation can't be shown (code's check), or null. Every number it states must be in the insight, it
 *  makes no claim about people the insight doesn't, and it is short. */
export function explanationProblem(text: string, i: Pick<Insight, "title" | "evidence" | "change">): string | null {
  const t = text.trim();
  if (t.length < 20) return "too short";
  if (t.length > EXPLANATION_MAX) return "too long";
  const source = `${i.title}\n${i.evidence}\n${i.change}`;
  const nums = new Set(numbersIn(source));
  const extra = numbersIn(t).find((n) => !nums.has(n));
  if (extra) return `a number the insight doesn't state (${extra})`;
  const who = unbackedPeopleClaim(t, source);
  if (who) return `a claim about people the numbers don't make (${who})`;
  return null;
}

/** Code's own explanation, when the AI is off or its explanation fails the check. Says what the label means. */
export function ruleExplanation(i: Pick<Insight, "label" | "key">): string {
  const kind = i.key?.split(":")[0];
  const what =
    kind === "hour"
      ? "Posts at one hour got more engagement than posts at another in your own results."
      : kind === "format"
        ? "One kind of post reached more people on average than your other posts."
        : kind === "pillar"
          ? "Posts on one topic reached more people on average than your other posts."
          : kind === "audience"
            ? "This comes from your own insights page, read in your browser: what the platform itself shows for your account."
            : "Your own results show a difference between these posts.";
  // (R2) an insight from the platform's own insights page isn't a comparison of your posts: it is a hint to try
  if (kind === "audience") return `${what} Treat it as a hint and keep watching your own results.`;
  const sure = i.label === "verified" ? "There are 5 or more posts on each side, so the difference is worth acting on." : "There are fewer than 5 posts on one side, so treat it as a hint and keep watching.";
  return `${what} ${sure}`;
}

/* ---------- the weekly experiment ---------- */

export type ExperimentKind = "hook" | "time" | "format";
export const EXPERIMENT_KINDS: readonly ExperimentKind[] = ["hook", "time", "format"];

/** Which kind this week tries (a different one each week; `week`: any whole number that grows by one a week). */
export const experimentKindFor = (week: number): ExperimentKind => EXPERIMENT_KINDS[((week % 3) + 3) % 3];

/** Weeks since 1970-01-05 (a Monday) for a date: the experiment's rotation. */
export const weekNumber = (date: string) => Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse("1970-01-05T00:00:00Z")) / (7 * 864e5));

type ExpPost = { at: WallTime; format: Format; campaignId?: string | null; plan?: { why: string; by: string; experiment?: PlanExperiment | null } | null; title: string };

/** One post of the week becomes the week's experiment (none when nothing fits): the rotation's kind first, then the
 *  others. Campaign posts never (their step and offer come first).
 *  - hook: its caption opens with a question;
 *  - time: it moves to a free hour 3+ hours away (9–21, not an avoided hour), the best of the grid;
 *  - format: an image becomes a carousel or a carousel an image, toward the one the business used less; never a video
 *    or reel (the owner would have to film it).
 *  Returns the post's index and the changed post. */
export function pickExperiment<T extends ExpPost>(
  posts: readonly T[],
  o: { week: number; grid?: number[][]; avoid?: readonly number[]; used?: Partial<Record<Format, number>>; fmt: LearnFmt; dow?: (date: string) => number; /** whether every platform of the post takes a format (registry) */ accepts?: (p: T, f: Format) => boolean },
): { index: number; post: T & { plan: NonNullable<ExpPost["plan"]> & { experiment: PlanExperiment } } } | null {
  const free = posts.map((p, i) => ({ p, i })).filter((x) => !x.p.campaignId);
  if (!free.length) return null;
  const first = EXPERIMENT_KINDS.indexOf(experimentKindFor(o.week));
  const kinds = [0, 1, 2].map((k) => EXPERIMENT_KINDS[(first + k) % 3]);
  const pickOne = free[Math.abs(o.week) % free.length];
  for (const kind of kinds) {
    if (kind === "hook") {
      const x = free.find((y) => y.p.format !== "reel" && y.p.format !== "video" && y.p.format !== "story") ?? pickOne;
      return { index: x.i, post: { ...x.p, plan: withExperiment(x.p.plan, { kind, what: "Open the caption with a question to the reader, to see if questions get more comments." }) } };
    }
    if (kind === "time") {
      for (const x of [pickOne, ...free.filter((y) => y !== pickOne)]) {
        const date = x.p.at.slice(0, 10);
        const from = Number(x.p.at.slice(11, 13));
        const taken = posts.filter((p) => p.at.startsWith(date)).map((p) => Number(p.at.slice(11, 13)));
        const row = o.grid?.[o.dow ? o.dow(date) : 0] ?? [];
        const hours = Array.from({ length: 13 }, (_, k) => k + 9).filter((h) => Math.abs(h - from) >= 3 && !taken.includes(h) && !(o.avoid ?? []).includes(h));
        if (!hours.length) continue;
        const to = hours.sort((a, b) => (row[b] ?? 0) - (row[a] ?? 0) || Math.abs(a - from) - Math.abs(b - from))[0];
        const at = `${date}T${String(to).padStart(2, "0")}:00` as WallTime;
        return { index: x.i, post: { ...x.p, at, plan: withExperiment(x.p.plan, { kind, what: `Posted at ${o.fmt.hour(to)} instead of ${o.fmt.hour(from)}, to see if another time reaches more people.`, from: String(from), to: String(to) }) } };
      }
      continue;
    }
    // format
    const x = free.find((y) => y.p.format === "image" || y.p.format === "carousel");
    if (!x) continue;
    const used = o.used ?? {};
    const to: Format = (used.carousel ?? 0) < (used.image ?? 0) ? "carousel" : (used.image ?? 0) < (used.carousel ?? 0) ? "image" : x.p.format === "image" ? "carousel" : "image";
    if (to === x.p.format || (o.accepts && !o.accepts(x.p, to))) continue;
    const from = x.p.format;
    return { index: x.i, post: { ...x.p, format: to, plan: withExperiment(x.p.plan, { kind, what: `A ${FORMAT_LABEL[to].toLowerCase()} instead of a ${FORMAT_LABEL[from].toLowerCase()}, to see which format your audience likes more.`, from, to }) } };
  }
  return null;
}

function withExperiment(plan: ExpPost["plan"], e: PlanExperiment): NonNullable<ExpPost["plan"]> & { experiment: PlanExperiment } {
  // the reason stays the planner's; the experiment shows as its own line and mark ("Experiment")
  return { ...(plan ?? { why: "", by: "rules" }), experiment: e } as NonNullable<ExpPost["plan"]> & { experiment: PlanExperiment };
}

/** The caption writer's instruction for a hook experiment, or null. */
export const hookExperiment = (e: PlanExperiment | null | undefined) => (e?.kind === "hook" ? "Open the caption with a question to the reader." : null);

/** The weekly report's experiment line: last week's (one post is a hint, never proof) or the coming one. */
export function experimentLine(e: { what: string; title: string; result?: { engagementRate: number; average: number } | null; upcoming?: boolean }, fmt: { percent: (n: number) => string }): string {
  if (e.upcoming) return `🧪 This week's experiment: ${e.what.replace(/\.$/, "")} (“${e.title}”).`;
  if (!e.result) return `🧪 Experiment: “${e.title}”: ${e.what.replace(/\.$/, "")}. No results yet.`;
  const vs = e.result.engagementRate > e.result.average ? "above" : e.result.engagementRate < e.result.average ? "below" : "the same as";
  return `🧪 Experiment: “${e.title}” got ${fmt.percent(e.result.engagementRate)} engagement, ${vs} your average of ${fmt.percent(e.result.average)}. One post is a hint, not proof.`;
}

/** Whether two lessons say about the same thing (most of their longer words shared): an AI lesson like one the owner
 *  undid is never added again. */
export function sameLesson(a: string, b: string): boolean {
  const words = (t: string) => new Set((t.toLowerCase().match(/[\p{L}\p{M}]{4,}/gu) ?? []).map((w) => w.replace(/(?:ing|est|ed|er|es|s)$/u, "")));
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return false;
  const both = [...wa].filter((w) => wb.has(w)).length;
  return both / Math.min(wa.size, wb.size) >= 0.6;
}

/** A stable key for an AI lesson (its area and its words), so a rebuild updates it instead of adding it again. */
export function aiLessonKey(area: string, text: string): string {
  const words = [...new Set((text.toLowerCase().match(/[\p{L}\p{M}]{4,}/gu) ?? []))].sort().slice(0, 8).join("-");
  return `ai:${area}:${words}`.slice(0, 120);
}
