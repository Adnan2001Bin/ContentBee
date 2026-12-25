/* (AD2) What ContentBee staff may do with a customer's billing, and why not. Pure: packages/billing checks it before it
   asks the payment provider, the admin page shows it (a greyed button with its reason), and the mock uses the same. */
import type { SubStatus } from "./billing";
import { currencyDecimals } from "./format";

export const SUPPORT_ACTIONS = ["extendTrial", "cancel", "resume", "refund", "grantPosts"] as const;
export type SupportAction = (typeof SUPPORT_ACTIONS)[number];
/** Null: allowed now. A text: why not. */
export type SupportActions = Record<SupportAction, string | null>;

export type SupportState = {
  /** A payment provider is set up on this server. */
  provider: boolean;
  status: SubStatus;
  /** The provider has the subscription and it still runs (not ended, not read-only). */
  running: boolean;
  trialEndsAt: Date | null;
  cancelAt: Date | null;
  invoices: readonly PaidInvoice[];
};

export type PaidInvoice = { status: string; amount: number; refunded: number };

const NO_PROVIDER = "Billing isn't set up on this server.";
const NOT_RUNNING = "There's no running plan or trial.";

export function supportActions(x: SupportState, now: Date): SupportActions {
  const need = (reason: string | null) => (x.provider ? reason : NO_PROVIDER);
  const trialOn = x.running && x.status === "trialing" && !!x.trialEndsAt && x.trialEndsAt.getTime() > now.getTime();
  return {
    extendTrial: need(trialOn ? null : "Only a running free trial can be extended."),
    cancel: need(!x.running ? NOT_RUNNING : x.cancelAt ? "It's already set to end." : null),
    resume: need(!x.running ? NOT_RUNNING : x.cancelAt ? null : "It isn't set to end."),
    refund: need(x.invoices.some((i) => refundLeft(i) > 0) ? null : "There's no paid invoice to refund."),
    grantPosts: need(x.running ? null : NOT_RUNNING),
  };
}

/** What can still be paid back on an invoice (0: nothing, or it was never paid). */
export function refundLeft(i: PaidInvoice): number {
  return i.status === "paid" ? Math.max(0, Math.round((i.amount - i.refunded) * 100) / 100) : 0;
}

/** The amount a refund sends (left out: everything that is left), or what is wrong with it. */
export function refundAmount(i: PaidInvoice & { currency: string }, wanted?: number): { amount: number } | { problem: string } {
  const left = refundLeft(i);
  if (left <= 0) return { problem: i.status === "paid" ? "This invoice is already refunded in full." : "Only a paid invoice can be refunded." };
  if (wanted === undefined) return { amount: left };
  const unit = 10 ** currencyDecimals(i.currency);
  if (!Number.isFinite(wanted) || wanted <= 0 || Math.abs(wanted * unit - Math.round(wanted * unit)) > 1e-6) return { problem: "Enter an amount like the invoice's, above zero." };
  if (wanted > left) return { problem: "That's more than is left to refund on this invoice." };
  return { amount: wanted };
}
