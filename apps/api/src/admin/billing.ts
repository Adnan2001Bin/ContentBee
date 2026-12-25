/* (AD2) The admin Billing pages (specs/backend/api.md §2.13): every subscription, one customer's billing, and what
   support may do about it. Nothing here moves money by itself: packages/billing `support.ts` asks the payment provider,
   and a longer trial, an ended plan or a refund shows once the provider's webhook confirms it. Every action needs a
   reason and writes its admin audit row before the provider is asked. A card is its brand and last four digits. */
import type { z } from "zod";
import { actionsOf, supportCancel, supportExtendTrial, supportGrantPosts, supportRefund, supportResume, type BillingDeps, type SupportChange } from "@contentbee/billing";
import { adminBusinessRepo, billingRepo, withSystem, withWorkspace } from "@contentbee/db";
import { ADMIN_SUB_FILTERS, type AdminInvoiceSchema, type AdminSubscriptionDetailSchema, type AdminSubscriptionRowSchema, type AdminSubscriptionsPageSchema } from "@contentbee/shared/contract";
import type { Cycle, SubStatus } from "@contentbee/shared/rules/billing";
import { HttpError } from "../errors";
import { isUuid } from "../plugins/contract";
import { billingDeps, wrap } from "../services/billing";
import { audited } from "./audit";
import type { AdminDeps, StaffCtx } from "./gate";
import { iso, PAGE, workspaceOr404 } from "./services";

type Row = z.infer<typeof AdminSubscriptionRowSchema>;
type Page = z.infer<typeof AdminSubscriptionsPageSchema>;
type Detail = z.infer<typeof AdminSubscriptionDetailSchema>;
type Invoice = z.infer<typeof AdminInvoiceSchema>;
type SubRow = NonNullable<Awaited<ReturnType<typeof adminBusinessRepo.subscriptionById>>>;

/** Invoices and extra-post rows shown on one customer's page (the newest). */
const ROWS = 100;

const cardOf = (r: Pick<SubRow, "paymentMethod">) => r.paymentMethod as { label: string; exp: string } | null;

function rowOf(r: SubRow): Row {
  const cycle = r.cycle as Cycle;
  return {
    workspaceId: r.workspaceId,
    name: r.name,
    owner: r.owner ?? null,
    plan: { id: r.planId, name: r.planName },
    status: r.status as SubStatus,
    cycle,
    price: r.status === "incomplete" ? null : billingRepo.subPrice({ price: r.price, cycle, currency: r.currency }, { prices: r.prices }),
    currency: r.currency,
    trialEndsAt: iso(r.trialEndsAt),
    periodEnd: iso(r.currentPeriodEnd),
    cancelAt: iso(r.cancelAt),
    card: cardOf(r)?.label ?? null,
    createdAt: iso(r.createdAt)!,
  };
}

export async function subscriptions(d: AdminDeps, q: { q?: string; status: (typeof ADMIN_SUB_FILTERS)[number]; page: number }): Promise<Page> {
  const { r, counts } = await withSystem(d.db, async (s) => ({ r: await adminBusinessRepo.subscriptionPage(s, { status: q.status, ...(q.q ? { q: q.q } : {}) }, q.page, PAGE), counts: await adminBusinessRepo.subscriptionCounts(s) }));
  return { items: r.items.map(rowOf), page: q.page, pageSize: PAGE, total: r.total, counts: Object.fromEntries(ADMIN_SUB_FILTERS.map((f) => [f, counts[f] ?? 0])) as Page["counts"] };
}

const invoiceOf = (i: billingRepo.InvoiceRow): Invoice => ({
  number: i.number,
  date: i.date,
  amount: i.amount,
  refunded: i.refunded,
  currency: i.currency,
  status: i.status as Invoice["status"],
  kind: i.kind as Invoice["kind"],
  description: i.description,
});

export async function subscription(d: AdminDeps, id: string): Promise<Detail> {
  const { r, plans } = isUuid(id) ? await withSystem(d.db, async (s) => ({ r: await adminBusinessRepo.subscriptionById(s, id), plans: await billingRepo.catalogue(s) })) : { r: null, plans: [] };
  if (!r) throw new HttpError("not_found", "That workspace has no subscription.");
  const now = d.clock.now();
  const x = await withWorkspace(d.db, id, async (s) => ({ a: await billingRepo.allowance(s), balance: await billingRepo.creditBalance(s), credits: await billingRepo.creditRows(s, ROWS), invoices: await billingRepo.listInvoices(s, ROWS) }));
  return {
    ...rowOf(r),
    workspaceStatus: r.workspaceStatus,
    suspendedAt: iso(r.suspendedAt),
    billingEmail: r.billingEmail ?? null,
    cardExpires: cardOf(r)?.exp || null,
    provider: d.services.billing?.provider.label ?? null,
    trialStartedAt: iso(r.trialStartedAt),
    periodStart: iso(r.currentPeriodStart),
    graceUntil: iso(r.graceUntil),
    readOnlyUntil: iso(r.readOnlyUntil),
    pending: r.pendingPlanId ? { plan: plans.find((p) => p.id === r.pendingPlanId)?.name ?? r.pendingPlanId, cycle: (r.pendingCycle ?? r.cycle) as Cycle } : null,
    trialRefused: r.trialRefused ?? null,
    posts: x.a.enforce ? { used: x.a.posts.used, plan: x.a.posts.plan, topup: x.a.posts.topup, left: x.a.posts.left } : null,
    credits: { balance: x.balance, rows: x.credits.map((c) => ({ at: iso(c.at)!, delta: c.delta, reason: c.reason as "topup" | "used" | "adjust" })) },
    invoices: x.invoices.map(invoiceOf),
    actions: actionsOf(x.a.st, x.invoices, !!d.services.billing, now),
  };
}

/* ---------- what support does ---------- */

/** Checks first (a refusal writes nothing), then the audit row, then the provider. */
async function act(d: AdminDeps, c: StaffCtx, id: string, action: string, reason: string, prepare: (b: BillingDeps) => Promise<SupportChange>): Promise<Detail> {
  const name = await workspaceOr404(d, id);
  if (!d.services.billing) throw new HttpError("conflict", "Billing isn't set up on this server.");
  const change = await wrap(() => prepare(billingDeps(d.services)));
  await audited(d, c, { permission: "billing.manage", action, targetType: "workspace", targetId: id, targetLabel: name, reason, detail: change.detail }, () => wrap(change.run));
  return subscription(d, id);
}

export const extendTrial = (d: AdminDeps, c: StaffCtx, id: string, b: { days: number; reason: string }) => act(d, c, id, "billing.trial_extended", b.reason, (x) => supportExtendTrial(x, id, b.days));
export const cancelPlan = (d: AdminDeps, c: StaffCtx, id: string, reason: string) => act(d, c, id, "billing.plan_canceled", reason, (x) => supportCancel(x, id));
export const resumePlan = (d: AdminDeps, c: StaffCtx, id: string, reason: string) => act(d, c, id, "billing.plan_resumed", reason, (x) => supportResume(x, id));
export const refundInvoice = (d: AdminDeps, c: StaffCtx, id: string, b: { invoice: string; amount?: number; reason: string }) => act(d, c, id, "billing.refunded", b.reason, (x) => supportRefund(x, id, b));
export const grantPosts = (d: AdminDeps, c: StaffCtx, id: string, b: { posts: number; reason: string }) => act(d, c, id, "billing.posts_granted", b.reason, (x) => supportGrantPosts(x, id, b.posts));
