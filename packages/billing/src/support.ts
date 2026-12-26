/* (AD2) What ContentBee support does with a customer's billing in the admin area: extend a free trial, cancel or keep a
   plan, refund an invoice, give extra posts. Each function checks first and returns what to record and the change itself
   (`run`), so the admin services write their audit row before anything happens. Money moves only through the provider: a
   longer trial, an ended plan and a refund show here once its webhook confirms them (core.ts). Extra posts are our own
   ledger and cost the customer nothing, so no provider is asked. */
import { auditRepo, billingRepo, withWorkspace, workspacesRepo } from "@contentbee/db";
import { uuidv7 } from "@contentbee/config";
import { BRAND } from "@contentbee/shared/brand";
import * as F from "@contentbee/shared/fixtures";
import { billingDay, SUPPORT_LABEL, supportText, type SubStatus } from "@contentbee/shared/rules/billing";
import { refundAmount, supportActions, type SupportActions } from "@contentbee/shared/rules/support-billing";
import { BillingError, LIVE, providerCall, tell, type BillingDeps } from "./core";

export type SupportChange = {
  /** For the admin audit row: numbers, dates and ids, never card or customer text. */
  detail: Record<string, string | number | null>;
  run: () => Promise<void>;
};

/** What staff may do now with this subscription (null) or why not. */
export function actionsOf(st: billingRepo.BillingState, invoices: billingRepo.InvoiceRow[], provider: boolean, now: Date): SupportActions {
  const sub = st.sub;
  return supportActions(
    {
      provider,
      status: (sub?.status ?? "incomplete") as SubStatus,
      running: !!sub?.providerSubscriptionId && LIVE.has(sub.status) && st.state !== "read_only",
      trialEndsAt: sub?.trialEndsAt ?? null,
      cancelAt: sub?.cancelAt ?? null,
      invoices,
    },
    now,
  );
}

async function look(d: BillingDeps, workspaceId: string) {
  return withWorkspace(d.db, workspaceId, async (s) => {
    const st = await billingRepo.state(s);
    if (!st.sub) throw new BillingError("not_found", "This workspace has no subscription.");
    const w = (await workspacesRepo.getCurrent(s))!;
    const now = d.clock.now();
    const region = { locale: w.locale || F.billing.locale, timezone: w.timezone || "UTC" };
    return { sub: st.sub, plan: st.plan, actions: actionsOf(st, await billingRepo.listInvoices(s, 100), true, now), day: (x: Date) => billingDay(x, region, now) };
  });
}
function need(reason: string | null) {
  if (reason) throw new BillingError("conflict", reason);
}
/** A line in the workspace's own activity log: customers see what support changed. */
const note = (d: BillingDeps, workspaceId: string, action: string, what: string) =>
  withWorkspace(d.db, workspaceId, (s) => auditRepo.append(s, { actorMemberId: null, actorLabel: SUPPORT_LABEL, via: "system", action, detail: { what } }));

export async function supportExtendTrial(d: BillingDeps, workspaceId: string, days: number): Promise<SupportChange> {
  const { sub, actions } = await look(d, workspaceId);
  need(actions.extendTrial);
  const from = sub.trialEndsAt!;
  const until = new Date(from.getTime() + days * 864e5);
  return { detail: { days, from: from.toISOString(), to: until.toISOString() }, run: () => providerCall(() => d.provider.extendTrial(sub.providerSubscriptionId!, until)) };
}

/** Cancels at the end of the trial or the paid period, like the customer's own Cancel button. */
export async function supportCancel(d: BillingDeps, workspaceId: string): Promise<SupportChange> {
  const { sub, plan, actions, day } = await look(d, workspaceId);
  need(actions.cancel);
  const end = sub.status === "trialing" ? sub.trialEndsAt : sub.currentPeriodEnd;
  return {
    detail: { plan: plan.id, endsAt: end?.toISOString() ?? null },
    run: async () => {
      await providerCall(() => d.provider.cancel(sub.providerSubscriptionId!));
      await note(d, workspaceId, "billing.cancel", "Cancelled the plan (it ends at the end of the period)");
      await tell(d, workspaceId, { text: supportText.canceled(end ? day(end) : "the end of the period"), subject: `Your ${BRAND.name} plan was cancelled`, email: true });
    },
  };
}

export async function supportResume(d: BillingDeps, workspaceId: string): Promise<SupportChange> {
  const { sub, plan, actions } = await look(d, workspaceId);
  need(actions.resume);
  return {
    detail: { plan: plan.id, wouldHaveEnded: sub.cancelAt!.toISOString() },
    run: async () => {
      await providerCall(() => d.provider.resume(sub.providerSubscriptionId!));
      await note(d, workspaceId, "billing.resume", "Kept the plan");
      await tell(d, workspaceId, { text: supportText.resumed(plan.name), subject: `Your ${BRAND.name} plan continues`, email: true });
    },
  };
}

/** Pays an invoice back, or a part of it (`amount` left out: everything not refunded yet). The plan goes on. */
export async function supportRefund(d: BillingDeps, workspaceId: string, input: { invoice: string; amount?: number; reason: string }): Promise<SupportChange> {
  const inv = await withWorkspace(d.db, workspaceId, (s) => billingRepo.invoiceByNumber(s, input.invoice));
  if (!inv) throw new BillingError("not_found", "That invoice doesn't exist in this workspace.");
  const r = refundAmount(inv, input.amount);
  if ("problem" in r) throw new BillingError("invalid", r.problem, { amount: r.problem });
  return {
    detail: { invoice: inv.number, amount: r.amount, of: inv.amount, currency: inv.currency },
    run: () => providerCall(() => d.provider.refund({ transactionId: inv.providerInvoiceId ?? inv.number, amount: r.amount, currency: inv.currency, reason: input.reason })),
  };
}

/** Extra posts for free: used after the plan's posts, and carried over like a pack that was bought. */
export async function supportGrantPosts(d: BillingDeps, workspaceId: string, posts: number): Promise<SupportChange> {
  const { actions } = await look(d, workspaceId);
  need(actions.grantPosts);
  const ref = `grant:${uuidv7()}`;
  return {
    detail: { posts },
    run: async () => {
      await withWorkspace(d.db, workspaceId, async (s) => {
        await billingRepo.addCredit(s, { delta: posts, reason: "adjust", ref, at: d.clock.now() });
        await auditRepo.append(s, { actorMemberId: null, actorLabel: SUPPORT_LABEL, via: "system", action: "billing.posts_given", detail: { what: `Added ${posts} extra post${posts === 1 ? "" : "s"}` } });
      });
      await tell(d, workspaceId, { text: supportText.credits(posts), subject: `Extra posts from ${BRAND.name}`, email: false });
    },
  };
}
