/* The payment provider behind one interface (specs/backend/architecture.md §7). The fake provider implements it now;
   Paddle or Polar plug in in B11b without changing callers. The provider owns the money side (checkout pages, cards,
   charges at the trial's end and at renewals, retries); ContentBee only reacts to its webhooks, which are verified,
   parsed into the normalized events below and applied once each (billing_events). */
import type { PlanId } from "@contentbee/shared/types";
import type { Cycle } from "@contentbee/shared/rules/billing";

/** Ours, passed through the provider and back on every event about it. */
export type Custom = { workspaceId: string; userId?: string | null; pack?: string | null };

export type SubStatus = "trialing" | "active" | "past_due" | "canceled";

/** A subscription as the provider sees it (ISO instants). */
export type SubSnapshot = {
  id: string;
  customerId: string;
  plan: PlanId;
  cycle: Cycle;
  price: number;
  currency: string;
  status: SubStatus;
  trialStart: string | null;
  trialEnd: string | null;
  periodStart: string;
  periodEnd: string;
  /** Cancelled at the period's (or the trial's) end: access until then. */
  cancelAt: string | null;
  /** A downgrade that starts at the period end. */
  pending: { plan: PlanId; cycle: Cycle; price: number } | null;
  custom: Custom;
};

/** The card, for display and the one-trial-per-card rule. Never the number. */
export type CardSnapshot = { brand: string; last4: string; exp: string; fingerprint: string };

export type TxSnapshot = {
  id: string;
  subscriptionId: string | null;
  customerId: string;
  amount: number;
  currency: string;
  kind: "subscription" | "proration" | "topup";
  status: "paid" | "failed";
  at: string;
  description: string;
  custom: Custom;
};

/** (AD2) Money paid back on one payment. `total`: everything refunded on it so far, this refund included. */
export type RefundSnapshot = { id: string; transactionId: string; amount: number; total: number; currency: string; at: string; custom: Custom };

export type SubEvent = { id: string; type: "subscription.created" | "subscription.updated" | "subscription.canceled"; at: string; subscription: SubSnapshot; card: CardSnapshot | null; email: string };
export type BillingEvent =
  | SubEvent
  | { id: string; type: "payment.succeeded" | "payment.failed"; at: string; transaction: TxSnapshot }
  | { id: string; type: "payment.refunded"; at: string; refund: RefundSnapshot }
  | { id: string; type: "payment_method.updated"; at: string; customerId: string; subscriptionId: string | null; card: CardSnapshot; custom: Custom };

export type CheckoutInput = {
  plan: PlanId;
  cycle: Cycle;
  price: number;
  currency: string;
  /** 0: the plan starts now and is charged now (no trial). */
  trialDays: number;
  email: string;
  /** Reuse the customer (and its saved card) when there is one: a resubscribe. */
  customerId?: string | null;
  custom: Custom;
  successUrl: string;
  cancelUrl: string;
};

export type CardUpdateInput = { customerId: string; subscriptionId: string | null; email: string; custom: Custom; successUrl: string; cancelUrl: string };

export interface BillingProvider {
  /** "fake" | "paddle" | "polar": the webhook path's `:provider` and `billing_events.provider`. */
  readonly id: string;
  /** What the Billing page says pays (e.g. "Test payments (fake provider)"). */
  readonly label: string;
  /** A hosted checkout page for a new subscription (with or without the trial). */
  createCheckout(input: CheckoutInput): Promise<{ id: string; url: string }>;
  /** The hosted page where the person changes their card (a failed charge is retried there). */
  updatePaymentMethod(input: CardUpdateInput): Promise<{ url: string }>;
  /** Upgrade (`now`: the pro-rata difference is charged at once) or downgrade (`period_end`). During a trial: no charge. */
  changePlan(subscriptionId: string, to: { plan: PlanId; cycle: Cycle; price: number }, when: "now" | "period_end"): Promise<void>;
  /** Cancel at the end of the trial or the paid period (access until then). */
  cancel(subscriptionId: string): Promise<void>;
  /** Undo a cancel before it takes effect. */
  resume(subscriptionId: string): Promise<void>;
  /** End the trial now and start paying (the plan's first charge is taken at once). */
  endTrial(subscriptionId: string): Promise<void>;
  /** (AD2, staff only) Move a running trial's end, and with it the first charge, to a later instant. A scheduled cancel
   *  moves along. The webhook (`subscription.updated` with the new trial end) confirms it. */
  extendTrial(subscriptionId: string, until: Date): Promise<void>;
  /** End a trial at once without charging (a refused second trial): the subscription is canceled. */
  cancelNow(subscriptionId: string): Promise<void>;
  /** A one-time charge on the saved card (a top-up pack). The webhook confirms it. */
  chargeOnce(input: { customerId: string; amount: number; currency: string; description: string; custom: Custom }): Promise<{ id: string; status: "paid" | "failed" }>;
  /** (AD2, staff only) Pays back a payment, or a part of it, to the card it came from. `payment.refunded` confirms it (at
   *  once, or later when the provider reviews refunds first). `reason` is for the provider's own records. */
  refund(input: { transactionId: string; amount: number; currency: string; reason: string }): Promise<void>;
  /** Checks a webhook's signature against the raw body. */
  verify(rawBody: string, headers: Record<string, string | string[] | undefined>): boolean;
  /** The normalized event in a verified body. */
  parse(rawBody: string): BillingEvent;
  /** The fake's own scheduler (charges at a trial's end and at renewals, retries, the end of dunning). Real providers
   *  run theirs on their side and have none. */
  tick?(now: Date): Promise<number>;
}
