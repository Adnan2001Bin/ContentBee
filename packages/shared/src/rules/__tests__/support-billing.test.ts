/* (AD2) What staff may do with a customer's billing: each action's reason why not, and how much a refund sends. */
import { describe, expect, it } from "vitest";
import { currencyDecimals } from "../format";
import { refundAmount, refundLeft, SUPPORT_ACTIONS, supportActions, type SupportState } from "../support-billing";

const NOW = new Date("2026-04-06T15:00:00Z");
const later = (days: number) => new Date(NOW.getTime() + days * 864e5);
const paid = { status: "paid", amount: 49, refunded: 0 };
const of = (x: Partial<SupportState>) => supportActions({ provider: true, status: "active", running: true, trialEndsAt: null, cancelAt: null, invoices: [paid], ...x }, NOW);
const allowed = (x: Partial<SupportState>) => SUPPORT_ACTIONS.filter((a) => of(x)[a] === null);

describe("supportActions", () => {
  it("says what each state allows", () => {
    expect(allowed({})).toEqual(["cancel", "refund", "grantPosts"]);
    expect(allowed({ cancelAt: later(5) })).toEqual(["resume", "refund", "grantPosts"]);
    expect(allowed({ status: "trialing", trialEndsAt: later(5), invoices: [] })).toEqual(["extendTrial", "cancel", "grantPosts"]);
    // the trial's end has passed (the provider's charge isn't in yet): nothing to extend
    expect(allowed({ status: "trialing", trialEndsAt: NOW, invoices: [] })).toEqual(["cancel", "grantPosts"]);
    expect(allowed({ status: "past_due" })).toEqual(["cancel", "refund", "grantPosts"]);
    // ended: money can still go back
    expect(allowed({ status: "canceled", running: false, cancelAt: later(-5) })).toEqual(["refund"]);
    expect(allowed({ status: "incomplete", running: false, invoices: [] })).toEqual([]);
  });

  it("without a payment provider nothing is possible, and it says so", () => {
    expect(Object.values(of({ provider: false }))).toEqual(SUPPORT_ACTIONS.map(() => "Billing isn't set up on this server."));
  });
});

describe("refunds", () => {
  it("only what was paid and isn't refunded yet", () => {
    expect(refundLeft(paid)).toBe(49);
    expect(refundLeft({ status: "paid", amount: 0.3, refunded: 0.1 })).toBe(0.2);
    expect(refundLeft({ status: "failed", amount: 49, refunded: 0 })).toBe(0);
    expect(refundLeft({ status: "paid", amount: 49, refunded: 49 })).toBe(0);
  });

  it("everything that is left by default; a part in the currency's smallest unit; never more than is left", () => {
    const usd = { ...paid, currency: "USD", refunded: 9 };
    expect(refundAmount(usd)).toEqual({ amount: 40 });
    expect(refundAmount(usd, 12.34)).toEqual({ amount: 12.34 });
    expect(refundAmount(usd, 40)).toEqual({ amount: 40 });
    for (const bad of [0, -5, 12.345, Number.NaN]) expect(refundAmount(usd, bad), String(bad)).toHaveProperty("problem");
    expect(refundAmount(usd, 40.01)).toEqual({ problem: expect.stringMatching(/more than is left/) });
    expect(refundAmount({ ...usd, refunded: 49 })).toEqual({ problem: expect.stringMatching(/already refunded/) });
    expect(refundAmount({ ...usd, status: "failed" })).toEqual({ problem: expect.stringMatching(/Only a paid invoice/) });
    // a currency without cents takes whole amounts only
    expect(currencyDecimals("JPY")).toBe(0);
    expect(currencyDecimals("USD")).toBe(2);
    expect(refundAmount({ ...usd, currency: "JPY" }, 10)).toEqual({ amount: 10 });
    expect(refundAmount({ ...usd, currency: "JPY" }, 10.5)).toHaveProperty("problem");
  });
});
