/* (AD2) What staff change in the admin area reaches the customer's side of the mock API the same way as on the real one:
   an edited price is for new subscriptions (the demo shop keeps its own until it changes plan), limits and the free trial
   follow at once, a caption language that is off can't be picked any more but stays where it is used, a switch that is off
   shows on the Accounts page, and support's billing actions show on the customer's Billing page, in the bell and in the
   activity log. */
import { beforeEach, describe, expect, it } from "vitest";
import { adminDb } from "@/mocks/admin";
import { mockApi as api } from "@/mocks/api";
import { demoPlanId } from "@/mocks/api/billing";
import { getDb } from "@/mocks/state";
import { SUPPORT_LABEL, TRIAL } from "@contentbee/shared/rules/billing";
import { languages } from "@contentbee/shared/markets/languages";
import type { Plan, PlanId } from "@contentbee/shared/types";

beforeEach(() => {
  sessionStorage.clear();
  adminDb().twoFactor = { enabled: true, verified: true, backupCodes: [] };
});

const planOf = (id: string) => getDb().plans.find((p) => p.id === id)!;
const values = ({ month, year, posts, workspaces, seats, gates, features }: Plan) => ({ month, year, posts, workspaces, seats, gates: [...gates], features: [...features] });
const trial = (over: object = {}) => ({ days: TRIAL.days, posts: TRIAL.posts, workspaces: TRIAL.workspaces, seats: TRIAL.seats, researchRuns: TRIAL.researchRuns, weekPlans: TRIAL.weekPlans, aiCapUsd: TRIAL.aiCapUsd, remindDays: [...TRIAL.remindDays], reason: "Holiday offer", ...over });
/** A new owner on the plan page (one workspace, nothing paid yet). */
const newOwner = async () => {
  getDb().clients = getDb().clients.slice(0, 1);
  await api.auth.signUp({ name: "Sam", email: "sam@new.example", password: "longenough1" });
};
const session = async (plan: PlanId) => {
  const { url } = await api.billing.checkout({ plan, cycle: "month", trial: true });
  return api.billing.fakeSession(new URL(url, "http://x").searchParams.get("session")!);
};

describe("an edited plan", () => {
  it("the demo shop keeps the price it signed up with and gets the new limits at once; the pricing page and a new checkout have the new price", async () => {
    const id = demoPlanId();
    const before = await api.billing.get();
    const p = planOf(id);
    const old = values(p);
    await api.admin.updatePlan(id, { ...old, month: old.month + 9, posts: old.posts + 50, reason: "New price list" });
    const after = await api.billing.get();
    expect(after.price).toBe(before.price);
    expect(after.nextCharge).toEqual(before.nextCharge);
    expect(after.posts.plan).toBe(old.posts + 50);
    expect((await api.plans.list()).plans.find((x) => x.id === id)!.month).toBe(old.month + 9);

    await newOwner();
    expect(await session(id)).toMatchObject({ plan: { id, price: old.month + 9 } });
  });

  it("nothing really changed: no audit row; a plan that would cost less than the one below it is refused with the field", async () => {
    const rows = adminDb().audit.length;
    await api.admin.updatePlan("growth", { ...values(planOf("growth")), reason: "nothing new" });
    expect(adminDb().audit).toHaveLength(rows);
    await expect(api.admin.updatePlan("growth", { ...values(planOf("growth")), month: 1, reason: "a typo" })).rejects.toMatchObject({ code: "invalid", fields: { month: expect.any(String) } });
    await expect(api.admin.updatePlan("growth", { ...values(planOf("growth")), month: 80, reason: "ab" })).rejects.toMatchObject({ code: "invalid", fields: { reason: "required" } });
  });
});

describe("the free trial", () => {
  it("a new length and new limits: the checkout, the trial that starts and the reminder of days left follow", async () => {
    await api.admin.updateTrial(trial({ days: 30, posts: 40 }));
    await newOwner();
    const s = await session("growth");
    expect(s.trialDays).toBe(30);
    await api.billing.fakePay(s.id, { card: "4242424242424242", exp: "12/30", cvc: "123" });
    expect(await api.billing.get()).toMatchObject({ state: "trialing", trial: { daysLeft: 30, posts: { of: 40 } } });
    // smaller limits hold for a trial that runs, its end stays
    await api.admin.updateTrial(trial({ days: 7, posts: 5, remindDays: [1] }));
    expect(await api.billing.get()).toMatchObject({ trial: { daysLeft: 30, posts: { of: 5 } } });
    expect((await api.system.settings()).trial).toMatchObject({ days: 7, posts: 5, remindDays: [1] });
  });
});

describe("caption languages", () => {
  it("one that is off can't be added; a workspace that uses it keeps it; the site counts one less", async () => {
    const all = languages.captionLanguages().map((l) => l.code as string);
    const used = getDb().workspace.languages.captions as string[];
    const free = all.find((c) => !used.includes(c))!;
    await api.admin.updateSettings({ captionsOff: [free, used[used.length - 1]], reason: "Weak captions for now" });
    const { languages: l } = await api.workspace.get();
    await expect(api.settings.saveWorkspace({ languages: { ...l, captions: [...l.captions, free as never] } }, "the languages")).rejects.toMatchObject({ code: "invalid" });
    await expect(api.settings.saveWorkspace({ languages: { ...l, captions: [...l.captions] } }, "the languages")).resolves.toBeTruthy();
    expect((await api.workspace.get()).languages.captions).toEqual(used);
    expect((await api.system.settings()).captionLanguages).toEqual(all.filter((c) => c !== free && c !== used[used.length - 1]));
    const site = JSON.stringify([await api.plans.list(), await api.faq.list()]);
    expect(site).toContain(`${all.length - 2} languages`);
    expect(site).not.toContain(`${all.length} languages`);
  });

  it("not every language can be off, and an unknown one is refused", async () => {
    const all = languages.captionLanguages().map((l) => l.code as string);
    await expect(api.admin.updateSettings({ captionsOff: all, reason: "all of them" })).rejects.toMatchObject({ code: "invalid" });
    await expect(api.admin.updateSettings({ captionsOff: ["xx"], reason: "a typo" })).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("a feature switch", () => {
  it("posting from the browser off: the Accounts page says so for every connected account; on again, it works", async () => {
    const states = async () => {
      const s = await api.browser.status();
      return { off: s.switchedOff, accounts: s.health.filter((h) => h.accountId).map((h) => h.state) };
    };
    const before = await states();
    expect(before.off).toBe(false);
    expect(before.accounts.length).toBeGreaterThan(0);
    await api.admin.updateSettings({ switches: { browser_posting: false }, reason: "A platform changed its page" });
    expect(await states()).toEqual({ off: true, accounts: before.accounts.map(() => "off") });
    expect((await api.system.settings()).switches.browser_posting).toBe(false);
    await api.admin.updateSettings({ switches: { browser_posting: true }, reason: "Fixed in the new extension" });
    expect(await states()).toEqual(before);
  });
});

describe("support helps the demo shop", () => {
  it("a refund, extra posts, cancel and keep: the customer's Billing page, bell and activity log say so", async () => {
    const inv = getDb().invoices.find((i) => i.status === "paid")!;
    const had = (await api.billing.get()).posts.topup;
    await api.admin.refundInvoice("ws1", { invoice: inv.id, amount: 5, reason: "Billed twice" });
    await api.admin.grantPosts("ws1", { posts: 10, reason: "Sorry for the outage" });
    const v = await api.billing.get();
    expect(v.invoices.find((i) => i.id === inv.id)).toMatchObject({ amount: inv.amount, refunded: 5 });
    expect(v.posts.topup).toBe(had + 10);
    await api.admin.cancelPlan("ws1", "They asked by email");
    expect((await api.billing.get()).billing.cancelAt).toBeTruthy();
    await api.admin.resumePlan("ws1", "They changed their mind");
    expect((await api.billing.get()).billing.cancelAt).toBeNull();
    const activity = (await api.audit.list()).filter((e) => e.who === SUPPORT_LABEL);
    expect(activity).toHaveLength(4);
    // newest first
    const bell = (await api.notifications.list()).slice(0, 4).map((n) => n.text);
    for (const [i, says] of [/kept your plan/, /cancelled your plan as asked/, /added 10 extra posts/, /^We refunded /].entries()) expect(bell[i]).toMatch(says);
  });
});
