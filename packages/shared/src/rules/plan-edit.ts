/* (AD2) The admin Plans page: what staff may change on a plan row (prices in the billing currency, limits, gates,
   feature lines) and on the free trial, and what is refused. Pure: the API, the mock and the editor share the rules.
   The names, taglines, order and "Most popular" stay in the shared plan data (fixtures/billing.ts, `syncPlans`). */
import { GATE_LABELS, GATES, TRIAL, type Gate, type TrialSettings } from "./billing";
import { REGISTRY_TOKENS } from "./registry-text";

/** The editable part of a plan. Prices are in ContentBee's billing currency, never per country. */
export type PlanEdit = { month: number; year: number; posts: number; workspaces: number; seats: number; gates: Gate[]; features: string[] };
export type PlanEditRow = PlanEdit & { id: string; name: string };

export const PLAN_LIMITS = {
  price: { min: 1, max: 100_000 },
  posts: { min: 1, max: 100_000 },
  workspaces: { min: 1, max: 1_000 },
  seats: { min: 1, max: 1_000 },
  features: { max: 12, length: 80 },
} as const;

/** The honest line above the save button: what an edit does to people who already have the plan. */
export const PLAN_EDIT_NOTE =
  "New prices apply to new subscriptions and plan changes. People already on the plan, and people in a free trial, keep the price they signed up with until they change plan. Limits and features change for everyone on the plan at once.";
export const TRIAL_EDIT_NOTE =
  "The length applies to trials that start from now on. The limits, the AI cost cap and the reminders also change for trials that are running. One trial for every plan.";

const money = (n: number) => Number.isFinite(n) && Math.abs(Math.round(n * 100) - n * 100) < 1e-6;
const whole = (n: number, r: { min: number; max: number }) => Number.isInteger(n) && n >= r.min && n <= r.max;
const TOKEN = /\{[^}]*\}/g;

/** What is wrong with an edited plan, by field (empty: nothing). `catalogue`: every plan in order, this one included
 *  with its stored values. Bigger plans must cost more (upgrades are told from downgrades by price) and never offer
 *  less (the comparison table ticks a feature from the first plan that has it). */
export function planEditProblems(edit: PlanEditRow, catalogue: readonly PlanEditRow[]): Partial<Record<keyof PlanEdit, string>> {
  const out: Partial<Record<keyof PlanEdit, string>> = {};
  const p = PLAN_LIMITS;
  for (const k of ["month", "year"] as const) {
    if (!money(edit[k]) || edit[k] < p.price.min || edit[k] > p.price.max) out[k] = `A price from ${p.price.min} to ${p.price.max.toLocaleString("en")}, with at most 2 decimals.`;
  }
  if (!out.month && !out.year && edit.year > Math.round(edit.month * 1200) / 100) out.year = "A year can't cost more than 12 months.";
  if (!out.month && !out.year && edit.year < edit.month) out.year = "A year can't cost less than one month.";
  if (!whole(edit.posts, p.posts)) out.posts = `A whole number from ${p.posts.min} to ${p.posts.max.toLocaleString("en")}.`;
  if (!whole(edit.workspaces, p.workspaces)) out.workspaces = `A whole number from ${p.workspaces.min} to ${p.workspaces.max.toLocaleString("en")}.`;
  if (!whole(edit.seats, p.seats)) out.seats = `A whole number from ${p.seats.min} to ${p.seats.max.toLocaleString("en")}.`;

  const unknown = edit.gates.filter((g) => !(GATES as readonly string[]).includes(g));
  if (unknown.length || new Set(edit.gates).size !== edit.gates.length) out.gates = "Pick each feature once, from the list.";
  else if (edit.gates.includes("clients") !== edit.workspaces > 1) out.gates = edit.workspaces > 1 ? `More than 1 workspace needs "${GATE_LABELS.clients}".` : `"${GATE_LABELS.clients}" needs more than 1 workspace.`;

  const lines = edit.features.map((f) => f.trim());
  const badToken = lines.flatMap((l) => l.match(TOKEN) ?? []).find((t) => !(REGISTRY_TOKENS as readonly string[]).includes(t));
  if (!lines.length || lines.some((l) => !l)) out.features = "Each line needs some text.";
  else if (lines.length > p.features.max) out.features = `At most ${p.features.max} lines.`;
  else if (lines.some((l) => l.length > p.features.length)) out.features = `Keep each line under ${p.features.length} characters.`;
  else if (new Set(lines.map((l) => l.toLowerCase())).size !== lines.length) out.features = "Two lines say the same.";
  else if (badToken) out.features = `${badToken} isn't a placeholder. Use ${REGISTRY_TOKENS.join(", ")}.`;

  const at = catalogue.findIndex((c) => c.id === edit.id);
  const below = at > 0 ? catalogue[at - 1] : null;
  const above = at >= 0 && at < catalogue.length - 1 ? catalogue[at + 1] : null;
  for (const k of ["month", "year"] as const) {
    if (out[k]) continue;
    if (below && edit[k] <= below[k]) out[k] = `Must be more than ${below.name}'s ${below[k]}.`;
    else if (above && edit[k] >= above[k]) out[k] = `Must be less than ${above.name}'s ${above[k]}.`;
  }
  for (const k of ["posts", "workspaces", "seats"] as const) {
    if (out[k]) continue;
    if (below && edit[k] < below[k]) out[k] = `${below.name} has ${below[k]}; a bigger plan can't have fewer.`;
    else if (above && edit[k] > above[k]) out[k] = `${above.name} has ${above[k]}; a smaller plan can't have more.`;
  }
  if (!out.gates) {
    const missing = below?.gates.filter((g) => !edit.gates.includes(g)) ?? [];
    const extra = above ? edit.gates.filter((g) => !above.gates.includes(g)) : [];
    if (missing.length) out.gates = `${below!.name} has ${missing.map((g) => GATE_LABELS[g]).join(", ")}; a bigger plan can't lack it.`;
    else if (extra.length) out.gates = `Add ${extra.map((g) => GATE_LABELS[g]).join(", ")} to ${above!.name} first: a bigger plan can't lack it.`;
  }
  return out;
}

/** The plan as it is stored: gates in catalogue order, feature lines trimmed. */
export const cleanPlanEdit = (e: PlanEdit): PlanEdit => ({
  month: e.month, year: e.year, posts: e.posts, workspaces: e.workspaces, seats: e.seats,
  gates: GATES.filter((g) => e.gates.includes(g)), features: e.features.map((f) => f.trim()),
});

/** The fields that differ, each with its old and new value (the audit row's detail; empty: nothing changed). */
export function changedFields<T extends Record<string, unknown>>(from: T, to: T): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of Object.keys(to)) if (JSON.stringify(from[k]) !== JSON.stringify(to[k])) out[k] = { from: from[k], to: to[k] };
  return out;
}

/* ---------- the free trial ---------- */

/** What staff may change (the plan whose features a trial has stays in code). */
export type TrialEdit = Omit<TrialSettings, "featuresOf" | "remindDays"> & { remindDays: number[] };
export const TRIAL_LIMITS = {
  /** At least 2: a reminder goes out a whole day or more before the first charge. */
  days: { min: 2, max: 60 },
  posts: { min: 1, max: 1_000 },
  workspaces: { min: 1, max: 10 },
  seats: { min: 1, max: 50 },
  researchRuns: { min: 0, max: 50 },
  weekPlans: { min: 0, max: 50 },
  aiCapUsd: { min: 0.1, max: 100 },
} as const;
export const TRIAL_REMINDERS_MAX = 3;

export const trialEditOf = (t: TrialSettings = TRIAL): TrialEdit => ({
  days: t.days, posts: t.posts, workspaces: t.workspaces, seats: t.seats, researchRuns: t.researchRuns, weekPlans: t.weekPlans, aiCapUsd: t.aiCapUsd, remindDays: [...t.remindDays],
});

/** What is wrong with edited trial settings, by field (empty: nothing). */
export function trialEditProblems(e: TrialEdit): Partial<Record<keyof TrialEdit, string>> {
  const out: Partial<Record<keyof TrialEdit, string>> = {};
  for (const k of ["days", "posts", "workspaces", "seats", "researchRuns", "weekPlans"] as const) {
    const r = TRIAL_LIMITS[k];
    if (!whole(e[k], r)) out[k] = `A whole number from ${r.min} to ${r.max.toLocaleString("en")}.`;
  }
  if (!money(e.aiCapUsd) || e.aiCapUsd < TRIAL_LIMITS.aiCapUsd.min || e.aiCapUsd > TRIAL_LIMITS.aiCapUsd.max) out.aiCapUsd = `From ${TRIAL_LIMITS.aiCapUsd.min} to ${TRIAL_LIMITS.aiCapUsd.max}, with at most 2 decimals.`;
  const r = e.remindDays;
  if (!r.length || r.length > TRIAL_REMINDERS_MAX || r.some((d) => !Number.isInteger(d) || d < 1) || new Set(r).size !== r.length) out.remindDays = `1 to ${TRIAL_REMINDERS_MAX} different whole numbers of days.`;
  else if (!out.days && r.some((d) => d >= e.days)) out.remindDays = "A reminder must come after the trial starts: fewer days than the trial has.";
  return out;
}

export const cleanTrialEdit = (e: TrialEdit): TrialEdit => ({ ...e, remindDays: [...e.remindDays].sort((a, b) => b - a) });
