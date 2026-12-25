/* (AD2) The admin Plans page: prices, limits, features and gates of each plan, and the free trial. The rules (what may be
   saved) are in shared/rules/plan-edit.ts; the web's form and the mock use the same. An edited plan is marked, so
   `syncPlans` (every migrate) keeps the edit; people who already have the plan keep the price they signed up with. */
import type { z } from "zod";
import { adminBusinessRepo, billingRepo, settingsRepo, withSystem, type SystemTx } from "@contentbee/db";
import type { AdminPlansSchema, PlanValuesSchema } from "@contentbee/shared/contract";
import { billing as billingInfo, plans as standardPlans } from "@contentbee/shared/fixtures";
import { TRIAL } from "@contentbee/shared/rules/billing";
import { changedFields, cleanPlanEdit, cleanTrialEdit, planEditProblems, trialEditOf, trialEditProblems, type PlanEdit, type PlanEditRow, type TrialEdit } from "@contentbee/shared/rules/plan-edit";
import { HttpError } from "../errors";
import { recordIn } from "./audit";
import type { AdminDeps, StaffCtx } from "./gate";
import { iso } from "./services";

type Plans = z.infer<typeof AdminPlansSchema>;
type Values = z.infer<typeof PlanValuesSchema>;
type PlanRow = Awaited<ReturnType<typeof adminBusinessRepo.plansForAdmin>>[number];

/** ContentBee's billing currency: the only one the page edits. */
const CURRENCY = billingInfo.currency;

const valuesOf = (r: PlanRow): Values => ({ ...billingRepo.planPrice(r, CURRENCY), ...billingRepo.limitsOf(r), gates: billingRepo.gatesOf(r), features: r.features as string[] });
const editRow = (r: PlanRow): PlanEditRow => ({ ...valuesOf(r), id: r.id, name: r.name });
/** The shared plan data's own values (null: a plan that isn't in it any more). */
function standardOf(id: string): Values | null {
  const p = standardPlans.find((x) => x.id === id);
  return p ? { month: p.month, year: p.year, posts: p.posts, workspaces: p.workspaces, seats: p.seats, gates: [...p.gates], features: [...p.features] } : null;
}

export async function plans(d: AdminDeps): Promise<Plans> {
  const { rows, trial, trialAt } = await withSystem(d.db, async (s) => ({ rows: await adminBusinessRepo.plansForAdmin(s), trial: await settingsRepo.trial(s), trialAt: await settingsRepo.changedAt(s, "trial") }));
  return {
    plans: rows.map((r) => ({ ...valuesOf(r), id: r.id, name: r.name, for: r.tagline, popular: r.popular, editedAt: iso(r.editedAt), subscribers: r.subscribers, standard: standardOf(r.id) ?? valuesOf(r) })),
    billing: { currency: CURRENCY, locale: billingInfo.locale, taxNote: billingInfo.taxNote, localNote: billingInfo.localNote },
    trial: { ...trialEditOf(trial), editedAt: iso(trialAt), standard: trialEditOf(TRIAL) },
  };
}

const refuse = (problems: Partial<Record<string, string>>, message = "Some values can't be saved. Check the marked fields.") => {
  const fields = Object.fromEntries(Object.entries(problems).filter((x): x is [string, string] => !!x[1]));
  if (Object.keys(fields).length) throw new HttpError("invalid", message, fields);
};

/** The plan and the whole catalogue, locked for this change (two edits at once are checked one after the other). */
async function locked(s: SystemTx, id: string) {
  const rows = await adminBusinessRepo.plansForAdmin(s, { lock: true });
  const row = rows.find((r) => r.id === id);
  if (!row) throw new HttpError("not_found", "That plan doesn't exist.");
  return { row, catalogue: rows.map(editRow) };
}

export async function updatePlan(d: AdminDeps, c: StaffCtx, id: string, body: PlanEdit & { reason: string }): Promise<Plans> {
  const { reason, ...edit } = body;
  await withSystem(d.db, async (s) => {
    const { row, catalogue } = await locked(s, id);
    refuse(planEditProblems({ ...edit, id, name: row.name }, catalogue));
    const next = cleanPlanEdit(edit);
    const changes = changedFields<Record<string, unknown>>(valuesOf(row), next);
    if (!Object.keys(changes).length) return;
    await adminBusinessRepo.editPlan(s, id, next, CURRENCY, d.clock.now());
    await recordIn(s, d, c, { permission: "plans.manage", action: "plan.changed", targetType: "plan", targetId: id, targetLabel: row.name, reason, detail: { changes, currency: CURRENCY } });
  });
  return plans(d);
}

/** Back to the shared plan data; a new release may then update the plan again. */
export async function resetPlan(d: AdminDeps, c: StaffCtx, id: string, reason: string): Promise<Plans> {
  await withSystem(d.db, async (s) => {
    const { row, catalogue } = await locked(s, id);
    const std = standardOf(id);
    if (!std) throw new HttpError("conflict", "This plan isn't in the standard plan data any more.");
    if (!row.editedAt) return;
    const problems = Object.values(planEditProblems({ ...std, id, name: row.name }, catalogue));
    if (problems.length) throw new HttpError("conflict", `The standard values don't fit the other plans now: ${problems[0]} Change the other plan first.`);
    const changes = changedFields<Record<string, unknown>>(valuesOf(row), std);
    await adminBusinessRepo.resetPlan(s, id);
    await recordIn(s, d, c, { permission: "plans.manage", action: "plan.reset", targetType: "plan", targetId: id, targetLabel: row.name, reason, detail: { changes, currency: CURRENCY } });
  });
  return plans(d);
}

/* ---------- the free trial (one for every plan) ---------- */

export async function updateTrial(d: AdminDeps, c: StaffCtx, body: TrialEdit & { reason: string }): Promise<Plans> {
  const { reason, ...edit } = body;
  refuse(trialEditProblems(edit));
  const next = cleanTrialEdit(edit);
  await withSystem(d.db, async (s) => {
    const changes = changedFields<Record<string, unknown>>(trialEditOf(await settingsRepo.trial(s)), next);
    if (!Object.keys(changes).length) return;
    await settingsRepo.put(s, "trial", next, c.user.id, d.clock.now());
    await recordIn(s, d, c, { permission: "plans.manage", action: "trial.changed", targetType: "setting", targetId: "trial", targetLabel: "Free trial", reason, detail: { changes } });
  });
  await d.services.settings.refresh();
  return plans(d);
}

export async function resetTrial(d: AdminDeps, c: StaffCtx, reason: string): Promise<Plans> {
  await withSystem(d.db, async (s) => {
    const changes = changedFields<Record<string, unknown>>(trialEditOf(await settingsRepo.trial(s)), trialEditOf(TRIAL));
    if (!(await settingsRepo.clear(s, "trial"))) return;
    await recordIn(s, d, c, { permission: "plans.manage", action: "trial.reset", targetType: "setting", targetId: "trial", targetLabel: "Free trial", reason, detail: { changes } });
  });
  await d.services.settings.refresh();
  return plans(d);
}
