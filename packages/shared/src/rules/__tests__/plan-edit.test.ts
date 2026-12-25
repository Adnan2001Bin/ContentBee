/* (AD2) What staff may change on a plan and on the free trial, and what is refused. */
import { describe, expect, it } from "vitest";
import { plans } from "../../fixtures/billing";
import { GATES, TRIAL } from "../billing";
import { changedFields, cleanPlanEdit, cleanTrialEdit, PLAN_EDIT_NOTE, planEditProblems, trialEditOf, trialEditProblems, type PlanEditRow } from "../plan-edit";

const catalogue: PlanEditRow[] = plans.map((p) => ({ id: p.id, name: p.name, month: p.month, year: p.year, posts: p.posts, workspaces: p.workspaces, seats: p.seats, gates: [...p.gates], features: [...p.features] }));
const [starter, growth, agency] = catalogue;
const edit = (row: PlanEditRow, patch: Partial<PlanEditRow>) => planEditProblems({ ...row, ...patch }, catalogue);

describe("plan edits", () => {
  it("the shared plan data passes its own rules", () => {
    for (const p of catalogue) expect(edit(p, {}), p.id).toEqual({});
    for (const p of catalogue) expect(cleanPlanEdit(p)).toMatchObject({ gates: p.gates, features: p.features });
  });

  it("prices: positive, two decimals, a year between 1 and 12 months, rising from plan to plan", () => {
    expect(edit(growth, { month: 59, year: 590 })).toEqual({});
    expect(edit(growth, { month: 49.99, year: 499.5 })).toEqual({});
    for (const month of [0, -1, 49.999, Number.NaN, Infinity]) expect(edit(growth, { month }).month, `${month}`).toMatch(/A price from/);
    expect(edit(growth, { month: 49, year: 600 }).year).toMatch(/12 months/);
    expect(edit(growth, { month: 60, year: 55 }).year).toMatch(/one month/);
    expect(edit(growth, { month: 19 }).month).toMatch(/more than Starter's 19/);
    expect(edit(growth, { month: 129, year: 1280 }).month).toMatch(/less than Agency's 129/);
    expect(edit(starter, { month: 60, year: 600 })).toMatchObject({ month: expect.stringMatching(/less than Growth/), year: expect.stringMatching(/less than Growth/) });
  });

  it("limits: whole numbers, a bigger plan never has fewer", () => {
    expect(edit(growth, { posts: 120 })).toEqual({});
    for (const posts of [0, 1.5, 100_001]) expect(edit(growth, { posts }).posts, `${posts}`).toMatch(/whole number/);
    expect(edit(growth, { posts: 20 }).posts).toMatch(/Starter has 30/);
    expect(edit(starter, { seats: 9 }).seats).toMatch(/Growth has 5/);
  });

  it("gates: from the list, once each, never fewer than a smaller plan; more than one workspace needs client workspaces", () => {
    expect(edit(growth, { gates: ["autopilot", "autopilot"] }).gates).toMatch(/once/);
    expect(edit(growth, { gates: ["made_up" as never] }).gates).toMatch(/from the list/);
    expect(edit(agency, { workspaces: 1 }).gates).toMatch(/needs more than 1 workspace/);
    expect(edit(agency, { gates: agency.gates.filter((g) => g !== "clients") }).gates).toMatch(/More than 1 workspace needs/);
    expect(edit(agency, { gates: agency.gates.filter((g) => g !== "campaigns") }).gates).toMatch(/Growth has Campaigns/);
    expect(edit(starter, { gates: ["autopilot"] })).toEqual({});
    // Growth can't lose what Starter has
    const withAutopilot = catalogue.map((p) => (p.id === "starter" ? { ...p, gates: ["autopilot" as const] } : p));
    expect(planEditProblems({ ...growth, gates: growth.gates.filter((g) => g !== "autopilot") }, withAutopilot).gates).toMatch(/Starter has/);
    expect(cleanPlanEdit({ ...agency, gates: [...agency.gates].reverse() }).gates).toEqual(GATES.filter((g) => agency.gates.includes(g)));
  });

  it("feature lines: some text, not too long, no two alike, only known placeholders", () => {
    expect(edit(growth, { features: ["{enabledPlatforms}", "Captions in {captionLanguageCount} languages"] })).toEqual({});
    expect(edit(growth, { features: [] }).features).toMatch(/some text/);
    expect(edit(growth, { features: ["ok", "  "] }).features).toMatch(/some text/);
    expect(edit(growth, { features: ["x".repeat(81)] }).features).toMatch(/under 80/);
    expect(edit(growth, { features: ["Same", "same "] }).features).toMatch(/say the same/);
    expect(edit(growth, { features: ["Only {price} a month"] }).features).toMatch(/\{price\} isn't a placeholder/);
    expect(edit(growth, { features: Array.from({ length: 13 }, (_, i) => `line ${i}`) }).features).toMatch(/At most 12/);
  });

  it("the audit detail holds only what changed, old and new", () => {
    expect(changedFields(cleanPlanEdit(growth), cleanPlanEdit({ ...growth, month: 59 }))).toEqual({ month: { from: 49, to: 59 } });
    expect(changedFields(cleanPlanEdit(growth), cleanPlanEdit(growth))).toEqual({});
  });

  it("says what happens to people who already have the plan", () => {
    expect(PLAN_EDIT_NOTE).toMatch(/keep the price they signed up with/);
    expect(PLAN_EDIT_NOTE).toMatch(/for everyone on the plan at once/);
  });
});

describe("trial edits", () => {
  const e = trialEditOf();
  it("the code defaults pass", () => {
    expect(trialEditProblems(e)).toEqual({});
    expect("featuresOf" in e).toBe(false);
    expect(e.remindDays).toEqual([...TRIAL.remindDays]);
  });
  it("whole numbers in range, a cap above 0, reminders inside the trial", () => {
    expect(trialEditProblems({ ...e, days: 1 }).days, "no room for a reminder").toMatch(/2 to 60/);
    expect(trialEditProblems({ ...e, posts: 2.5 }).posts).toMatch(/whole number/);
    expect(trialEditProblems({ ...e, aiCapUsd: 0 }).aiCapUsd).toMatch(/From 0.1/);
    expect(trialEditProblems({ ...e, researchRuns: 0, weekPlans: 0 })).toEqual({});
    expect(trialEditProblems({ ...e, days: 3 }).remindDays).toMatch(/fewer days than the trial/);
    expect(trialEditProblems({ ...e, remindDays: [] }).remindDays).toMatch(/1 to 3/);
    expect(trialEditProblems({ ...e, remindDays: [3, 3] }).remindDays).toMatch(/different/);
    expect(cleanTrialEdit({ ...e, remindDays: [1, 5, 3] }).remindDays).toEqual([5, 3, 1]);
  });
});
