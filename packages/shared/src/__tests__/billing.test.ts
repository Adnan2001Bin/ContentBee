/* (B11a) Billing rules: the trial's limits and features, plan credits before top-ups, the 80% / 100% levels,
   pro-rata upgrades, the fake provider's test cards, and plan gates (the source is the plan data, never feature text). */
import { describe, expect, it } from "vitest";
import { plans, topups } from "../fixtures/billing";
import {
  billingDay, daysLeft, effectiveGates, effectiveLimits, fakeCardBehavior, GATES, isUpgrade, lowestPlanWith, postAllowance, prorate, topupsUsed, TRIAL, trialRefusedText, usageLevel,
} from "../rules/billing";

describe("billing rules", () => {
  it("the trial: 14 days of Growth's features with smaller limits, whatever plan was picked", () => {
    expect(TRIAL).toMatchObject({ days: 14, featuresOf: "growth", posts: 15, workspaces: 1, seats: 2, researchRuns: 2, weekPlans: 2, aiCapUsd: 2, remindDays: [3, 1] });
    const starter = plans.find((p) => p.id === "starter")!;
    const growth = plans.find((p) => p.id === "growth")!;
    expect(effectiveLimits(starter, true)).toEqual({ posts: 15, workspaces: 1, seats: 2, researchRuns: 2, weekPlans: 2 });
    expect(effectiveLimits(growth, false)).toEqual({ posts: growth.posts, workspaces: growth.workspaces, seats: growth.seats, researchRuns: null, weekPlans: null });
    expect(effectiveGates(starter.gates, true, growth.gates)).toEqual(growth.gates);
    expect(effectiveGates(starter.gates, false, growth.gates)).toEqual([]);
  });

  it("plan gates come from the plan data: Starter none, Growth the Growth features, Agency also client workspaces", () => {
    const [starter, growth, agency] = ["starter", "growth", "agency"].map((id) => plans.find((p) => p.id === id)!);
    expect(starter.gates).toEqual([]);
    expect(growth.gates).toEqual(["autopilot", "campaigns", "trend_check", "insights", "playbook", "learning_report"]);
    expect(agency.gates).toEqual([...growth.gates, "clients"]);
    expect(agency.gates.every((g) => (GATES as readonly string[]).includes(g))).toBe(true);
    expect(lowestPlanWith(plans, "autopilot")?.id).toBe("growth");
    expect(lowestPlanWith(plans, "clients")?.id).toBe("agency");
    // no plan lists "AI images" any more
    expect(plans.every((p) => !("images" in p) && !p.features.some((f) => /AI images/i.test(f)))).toBe(true);
  });

  it("plan credits first, then top-ups; unused top-ups carry over", () => {
    expect(postAllowance(10, 30, 10)).toEqual({ used: 10, plan: 30, topup: 10, fromTopup: 0, left: 30, level: null });
    expect(postAllowance(34, 30, 10)).toEqual({ used: 34, plan: 30, topup: 10, fromTopup: 4, left: 6, level: 80 });
    expect(postAllowance(40, 30, 10)).toMatchObject({ fromTopup: 10, left: 0, level: 100 });
    // the period's end writes off only what it took from the top-ups
    expect(topupsUsed(34, 30, 10)).toBe(4);
    expect(topupsUsed(20, 30, 10)).toBe(0);
    expect(topupsUsed(50, 30, 10)).toBe(10);
    expect(topups.map((t) => t.id)).toEqual(["posts-10", "posts-30"]);
  });

  it("80% and 100% levels", () => {
    expect(usageLevel(23, 30)).toBeNull();
    expect(usageLevel(24, 30)).toBe(80);
    expect(usageLevel(30, 30)).toBe(100);
    expect(usageLevel(0, 0)).toBe(100);
  });

  it("an upgrade charges the difference for the rest of the period; a downgrade waits", () => {
    const start = new Date("2026-04-01T00:00:00Z");
    const end = new Date("2026-05-01T00:00:00Z");
    expect(prorate(19, 49, start, end, new Date("2026-04-16T00:00:00Z"))).toBe(15);
    expect(prorate(49, 19, start, end, new Date("2026-04-16T00:00:00Z"))).toBe(0);
    expect(prorate(19, 49, start, end, new Date("2026-05-02T00:00:00Z"))).toBe(0);
    const s = { month: 19, year: 190 };
    const g = { month: 49, year: 490 };
    expect(isUpgrade(s, "month", g, "month")).toBe(true);
    expect(isUpgrade(g, "month", s, "month")).toBe(false);
    expect(isUpgrade(g, "month", g, "year")).toBe(true);
    expect(isUpgrade(g, "year", g, "month")).toBe(false);
  });

  it("days left counts a part day; billing dates follow the workspace's language and zone", () => {
    const now = new Date("2026-04-06T15:00:00Z");
    expect(daysLeft(new Date("2026-04-20T15:00:00Z"), now)).toBe(14);
    expect(daysLeft(new Date("2026-04-06T16:00:00Z"), now)).toBe(1);
    expect(daysLeft(new Date("2026-04-01T00:00:00Z"), now)).toBe(0);
    expect(billingDay(new Date("2026-05-06T12:00:00Z"), { locale: "en-GB", timezone: "Europe/London" }, now)).toBe("6 May");
    expect(billingDay(new Date("2027-01-06T12:00:00Z"), { locale: "en-US", timezone: "America/Chicago" }, now)).toBe("January 6, 2027");
  });

  it("the fake provider's test cards: known behaviours, any other Luhn-valid number pays, the rest are invalid", () => {
    expect(fakeCardBehavior("4242 4242 4242 4242")).toBe("ok");
    expect(fakeCardBehavior("4000-0000-0000-0002")).toBe("decline");
    expect(fakeCardBehavior("4000000000000341")).toBe("fail_later");
    expect(fakeCardBehavior("4111111111111111")).toBe("ok");
    expect(fakeCardBehavior("4111111111111112")).toBe("invalid");
    expect(fakeCardBehavior("12")).toBe("invalid");
  });

  it("the second-trial refusal names no platform", () => {
    expect(trialRefusedText("card")).toMatch(/This card already had a free trial/);
    expect(trialRefusedText("page")).not.toMatch(/Facebook|Instagram/);
  });
});
