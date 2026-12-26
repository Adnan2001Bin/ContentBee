/* The billing core (B11a): what ContentBee does with the provider's webhooks, the hourly sweep (the fake provider's
   clock, trial reminders, read-only), and the actions behind the Billing page. State changes only after a webhook
   (applied once each through `billing_events`); actions ask the provider and return. Prices, currencies and dates come
   from the plan data, the billing currency and the workspace's region (never hard-coded). */
import { and, count, eq, sql } from "drizzle-orm";
import type { Clock } from "@contentbee/config";
import {
  auditRepo, billingRepo, membersRepo, notificationsRepo, prefsRepo, schema, settingsRepo, withSystem, withWorkspace, workspacesRepo, type Db, type ScopedTx,
} from "@contentbee/db";
import type { Notifier } from "@contentbee/engine";
import { BRAND } from "@contentbee/shared/brand";
import * as F from "@contentbee/shared/fixtures";
import {
  accessEnd, billingDay, daysLeft, effectiveLimits, GRACE_DAYS, isUpgrade, nextRenewal, paymentFailedText, priceOf, READ_ONLY_TEXT, readOnlyEnd, readOnlyNoticeText, reminderText, SUPPORT_LABEL, supportText, topupsUsed, trialRefusedText, type Cycle,
} from "@contentbee/shared/rules/billing";
import { dayKey, formatMoney } from "@contentbee/shared/rules/format";
import { mergeNotify } from "@contentbee/shared/rules/notify";
import { fillRegistryText } from "@contentbee/shared/rules/registry-text";
import { captionLanguagesOn } from "@contentbee/shared/rules/system-settings";
import type { LiveEvent } from "@contentbee/shared/contract";
import type { Invoice, Plan, PlanId } from "@contentbee/shared/types";
import type { BillingEvent, BillingProvider, CardSnapshot, RefundSnapshot, SubEvent, SubSnapshot, TxSnapshot } from "./provider";

/** A refused billing action, with the person's sentence (the API maps it to its error shape). */
export class BillingError extends Error {
  constructor(
    readonly code: "invalid" | "conflict" | "not_found" | "plan_limit" | "permission_denied",
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

/** Email behind an interface (the API's console or real sender; the worker's console one). */
export type Mailer = { send(msg: { to: string; subject: string; text: string; link?: string; button?: string; kind: "billing" }): Promise<void> };
export type Log = { info: (o: object, msg?: string) => void; warn: (o: object, msg?: string) => void; error: (o: object, msg?: string) => void };

export type BillingDeps = {
  db: Db;
  /** Cross-workspace reads (the sweep, the webhook's workspace check); default: db. */
  systemDb?: Db;
  clock: Clock;
  provider: BillingProvider;
  appOrigin: string;
  notifier?: Notifier | null;
  events?: { emit(workspaceId: string, event: LiveEvent): Promise<void> } | null;
  mailer?: Mailer | null;
  log?: Log | null;
  /** Development only: the Billing page's test tools (move this workspace's billing dates). */
  devTools?: boolean;
};

export const sysDb = (d: BillingDeps) => d.systemDb ?? d.db;

/* ---------- plans in the billing currency ---------- */

/** A catalogue row as the pricing page and the Billing page show it (the billing currency's prices). `captionCodes`: the
 *  caption languages that are on, for the texts that count them (default: every one the AI writes). */
export function toPlan(r: billingRepo.PlanRow, currency: string, captionCodes?: readonly string[]): Plan {
  const p = billingRepo.planPrice(r, currency);
  const l = billingRepo.limitsOf(r);
  return {
    id: r.id as PlanId,
    name: r.name,
    month: p.month,
    year: p.year,
    for: r.tagline,
    posts: l.posts,
    workspaces: l.workspaces,
    seats: l.seats,
    ...(r.popular ? { popular: true } : {}),
    features: (r.features as string[]).map((f) => fillRegistryText(f, captionCodes)),
    gates: billingRepo.gatesOf(r),
  };
}

/** ContentBee's billing currency (the subscription's, else the catalogue's own). */
export const billingCurrency = (sub: billingRepo.SubscriptionRow | null) => sub?.currency || F.billing.currency;

/* ---------- webhooks ---------- */

/** A webhook's raw body: verified, parsed, applied once. Returns `duplicate` for an event seen (and done) before. */
export async function handleWebhook(d: BillingDeps, raw: string, headers: Record<string, string | string[] | undefined>): Promise<{ ok: true; duplicate?: true }> {
  if (!d.provider.verify(raw, headers)) throw new BillingError("permission_denied", "Bad signature.");
  let ev: BillingEvent;
  try {
    ev = d.provider.parse(raw);
  } catch {
    throw new BillingError("invalid", "Not a billing event.");
  }
  return applyEvent(d, ev);
}

/** Applies one normalized event once (billing_events keeps it; a repeat that was done is skipped). */
export async function applyEvent(d: BillingDeps, ev: BillingEvent): Promise<{ ok: true; duplicate?: true }> {
  const provider = d.provider.id;
  const seen = await withSystem(sysDb(d), async (s) => {
    const rows = await s.tx.insert(schema.billingEvents).values({ provider, eventId: ev.id, payload: ev }).onConflictDoNothing().returning({ id: schema.billingEvents.eventId });
    if (rows.length) return false;
    const [row] = await s.tx.select({ processedAt: schema.billingEvents.processedAt }).from(schema.billingEvents).where(and(eq(schema.billingEvents.provider, provider), eq(schema.billingEvents.eventId, ev.id)));
    return !!row?.processedAt;
  });
  if (seen) return { ok: true, duplicate: true };
  await processEvent(d, ev);
  await withSystem(sysDb(d), (s) => s.tx.update(schema.billingEvents).set({ processedAt: d.clock.now() }).where(and(eq(schema.billingEvents.provider, provider), eq(schema.billingEvents.eventId, ev.id))));
  return { ok: true };
}

const customOf = (ev: BillingEvent) => ("subscription" in ev ? ev.subscription.custom : "transaction" in ev ? ev.transaction.custom : "refund" in ev ? ev.refund.custom : ev.custom);

async function workspaceExists(d: BillingDeps, id: string | undefined): Promise<boolean> {
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return false;
  const [row] = await withSystem(sysDb(d), (s) => s.tx.select({ id: schema.workspaces.id }).from(schema.workspaces).where(eq(schema.workspaces.id, id)));
  return !!row;
}

type After = { tell: { text: string; subject: string; email: boolean; label?: string }[]; cancelNow: string | null; live: boolean };

async function processEvent(d: BillingDeps, ev: BillingEvent): Promise<void> {
  const ws = customOf(ev).workspaceId;
  if (!(await workspaceExists(d, ws))) {
    d.log?.warn({ event: ev.id, type: ev.type }, "billing event for an unknown workspace (ignored)");
    return;
  }
  const now = d.clock.now();
  const after: After = { tell: [], cancelNow: null, live: false };
  await withWorkspace(d.db, ws, async (s) => {
    const w = (await workspacesRepo.getCurrent(s))!;
    const region = { locale: w.locale || F.billing.locale, timezone: w.timezone || "UTC" };
    const day = (x: Date | string) => billingDay(new Date(x), region, now);
    const sub = await billingRepo.subscription(s);
    const money = (n: number, currency: string) => formatMoney(n, { currency, locale: F.billing.locale });
    if (ev.type === "subscription.created") await created(d, s, ev, sub, w, day, after);
    else if (ev.type === "subscription.updated") await updated(d, s, ev.subscription, ev.card, sub, w, day, money, now, after);
    else if (ev.type === "subscription.canceled") await canceled(s, ev.subscription, sub, w, day, now, after);
    else if (ev.type === "payment.succeeded" || ev.type === "payment.failed") await payment(s, ev.transaction, w.timezone || "UTC", now);
    else if (ev.type === "payment.refunded") await refunded(d, s, ev.refund, money, after);
    else if (ev.type === "payment_method.updated") {
      if (sub && sub.providerCustomerId === ev.customerId) await billingRepo.update(s, { paymentMethod: cardView(ev.card) });
    }
  });
  if (after.cancelNow) await d.provider.cancelNow(after.cancelNow).catch((err: unknown) => d.log?.error({ err }, "could not cancel a refused trial"));
  for (const t of after.tell) await tell(d, ws, t);
  await d.events?.emit(ws, { type: "notification.created" }).catch(() => {});
}

const cardView = (c: CardSnapshot | null) => (c ? { kind: "card", label: `${c.brand} ending ${c.last4}`, exp: c.exp } : null);
const statusOf = (s: SubSnapshot["status"]) => s;

async function created(d: BillingDeps, s: ScopedTx, ev: SubEvent, cur: billingRepo.SubscriptionRow | null, w: workspacesRepo.WorkspaceRow, day: (x: Date | string) => string, after: After) {
  const x = ev.subscription;
  const tz = w.timezone || "UTC";
  if (x.status === "trialing") {
    // one free trial per card, per account and per connected account (a Facebook Page): a second one is refused, the
    // trial is ended at the provider without a charge, and the Billing page offers the plan without a trial
    const claims: { kind: billingRepo.ClaimKind; hash: string }[] = [];
    if (ev.card?.fingerprint) claims.push({ kind: "card", hash: billingRepo.claimHash("card", ev.card.fingerprint) });
    if (x.custom.userId) claims.push({ kind: "user", hash: billingRepo.claimHash("user", x.custom.userId) });
    const accounts = await s.tx.select({ platform: schema.socialAccounts.platform, externalId: schema.socialAccounts.externalId }).from(schema.socialAccounts).where(eq(schema.socialAccounts.workspaceId, s.workspaceId));
    for (const a of accounts) claims.push(billingRepo.accountClaim(a.platform, a.externalId));
    const refused = await withSystem(sysDb(d), (sx) => billingRepo.claimedElsewhere(sx, claims, s.workspaceId));
    if (refused) {
      await billingRepo.upsert(s, { planId: x.plan, currency: x.currency, status: "incomplete", cycle: x.cycle, price: null, pendingPrice: null, providerCustomerId: x.customerId, providerSubscriptionId: null, provider: d.provider.id, trialRefused: refused, paymentMethod: cardView(ev.card), billingEmail: cur?.billingEmail ?? ev.email });
      await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.trial_refused", detail: { what: trialRefusedText(refused), kind: refused } });
      after.cancelNow = x.id;
      return;
    }
    await withSystem(sysDb(d), (sx) => billingRepo.claim(sx, claims, s.workspaceId, x.custom.userId ?? null));
  }
  await billingRepo.upsert(s, {
    planId: x.plan,
    currency: x.currency,
    status: statusOf(x.status),
    cycle: x.cycle,
    // (AD2) the price they signed up with: a later edit of the plan never changes it
    price: x.price,
    // a resubscribe without a trial keeps the first trial's start (one trial per workspace)
    trialStartedAt: x.trialStart ? new Date(x.trialStart) : (cur?.trialStartedAt ?? null),
    trialEndsAt: x.trialEnd ? new Date(x.trialEnd) : null,
    trialEndsOn: x.trialEnd ? dayKey(new Date(x.trialEnd), tz) : null,
    currentPeriodStart: new Date(x.periodStart),
    currentPeriodEnd: new Date(x.periodEnd),
    cancelAt: x.cancelAt ? new Date(x.cancelAt) : null,
    provider: d.provider.id,
    providerCustomerId: x.customerId,
    providerSubscriptionId: x.id,
    paymentMethod: cardView(ev.card),
    billingEmail: cur?.billingEmail ?? ev.email,
    trialRefused: null,
    graceUntil: null,
    readOnlyAt: null,
    readOnlyUntil: null,
    pendingPlanId: null,
    pendingCycle: null,
    pendingPrice: null,
  });
  await workspacesRepo.update(s, { planId: x.plan, ...(w.status === "read_only" ? { status: "active" } : {}) });
  const plan = await billingRepo.plan(s, x.plan);
  const name = plan?.name ?? x.plan;
  const what = x.status === "trialing" ? `Started the free trial (${name}); the first charge is on ${day(x.trialEnd!)}` : w.status === "read_only" ? `Resubscribed to ${name}; everything is back` : `Subscribed to ${name}`;
  await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.subscribed", detail: { what } });
  if (w.status === "read_only") after.tell.push({ text: `${what}.`, subject: `Your ${BRAND.name} workspace is back`, email: true });
}

async function updated(
  d: BillingDeps, s: ScopedTx, x: SubSnapshot, card: CardSnapshot | null, cur: billingRepo.SubscriptionRow | null, w: workspacesRepo.WorkspaceRow,
  day: (x: Date | string) => string, money: (n: number, c: string) => string, now: Date, after: After,
) {
  if (!cur || cur.providerSubscriptionId !== x.id) return; // an older subscription (a refused trial, one replaced by a resubscribe)
  const tz = w.timezone || "UTC";
  const before = await billingRepo.state(s);
  const newStart = new Date(x.periodStart);
  // a new period: the last one's top-ups are written off as far as it used them (plan credits first; the rest carry over)
  if (cur.currentPeriodStart && newStart.getTime() > cur.currentPeriodStart.getTime()) {
    const prevStart = before.period?.start ?? cur.currentPeriodStart;
    const used = await billingRepo.postsBetween(s, prevStart, newStart);
    const balance = await billingRepo.creditBalance(s);
    const take = topupsUsed(used, before.limits.posts, balance);
    if (take > 0) await billingRepo.addCredit(s, { delta: -take, reason: "used", ref: `period:${prevStart.toISOString()}`, at: now });
  }
  const pastDue = x.status === "past_due";
  // (AD2) support moved the trial's end (an hour or more: not a provider's rounding): the reminders come again before the
  // new one
  const longer = cur.status === "trialing" && x.status === "trialing" && !!cur.trialEndsAt && !!x.trialEnd && new Date(x.trialEnd).getTime() - cur.trialEndsAt.getTime() >= 3600_000;
  if (longer) await billingRepo.forgetReminders(s, x.id);
  const recovered = cur.status === "past_due" && x.status === "active";
  const patch: billingRepo.SubscriptionPatch = {
    planId: x.plan,
    status: statusOf(x.status),
    cycle: x.cycle,
    price: x.price,
    currentPeriodStart: newStart,
    currentPeriodEnd: new Date(x.periodEnd),
    trialEndsAt: x.trialEnd ? new Date(x.trialEnd) : null,
    trialEndsOn: x.trialEnd ? dayKey(new Date(x.trialEnd), tz) : null,
    cancelAt: x.cancelAt ? new Date(x.cancelAt) : null,
    pendingPlanId: x.pending?.plan ?? null,
    pendingCycle: x.pending?.cycle ?? null,
    pendingPrice: x.pending?.price ?? null,
    ...(card ? { paymentMethod: cardView(card) } : {}),
    ...(pastDue && !cur.graceUntil ? { graceUntil: new Date(now.getTime() + GRACE_DAYS * 864e5) } : {}),
    ...(recovered ? { graceUntil: null } : {}),
  };
  await billingRepo.update(s, patch);
  if (w.planId !== x.plan) await workspacesRepo.update(s, { planId: x.plan });
  const after2 = await billingRepo.state(s);
  // a plan (or the trial's end) without Autopilot: platforms on Autopilot go back to Approval mode
  if (before.gates.includes("autopilot") && !after2.gates.includes("autopilot")) {
    const modes = await workspacesRepo.modes(s);
    const auto = Object.entries(modes).filter(([, m]) => m === "autopilot").map(([p]) => p);
    for (const p of auto) await workspacesRepo.setMode(s, p, "approval");
    if (auto.length) {
      await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.autopilot_off", detail: { what: `Autopilot is part of a bigger plan: ${auto.length} platform${auto.length > 1 ? "s" : ""} went back to Approval mode` } });
      after.tell.push({ text: "Your plan doesn't include Autopilot, so posts now wait for your approval. Upgrade to turn it back on.", subject: "Autopilot is off on your plan", email: false, label: "See plans" });
    }
  }
  if (pastDue && cur.status !== "past_due") {
    const grace = patch.graceUntil ?? cur.graceUntil ?? new Date(now.getTime() + GRACE_DAYS * 864e5);
    after.tell.push({ text: paymentFailedText({ amount: money(x.price, x.currency), until: day(grace) }), subject: `Your ${BRAND.name} payment didn't go through`, email: true, label: "Update your card" });
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.payment_failed", detail: { what: `A charge of ${money(x.price, x.currency)} failed; the card must be updated by ${day(grace)}` } });
  }
  if (longer) {
    after.tell.push({ text: supportText.trialExtended(day(x.trialEnd!)), subject: "Your free trial is longer", email: true });
    await auditRepo.append(s, { actorMemberId: null, actorLabel: SUPPORT_LABEL, via: "system", action: "billing.trial_extended", detail: { what: `Extended the free trial: it now ends on ${day(x.trialEnd!)}` } });
  }
  if (recovered) after.tell.push({ text: `Payment received, thank you. ${after2.plan.name} is active until ${day(x.periodEnd)}.`, subject: "Payment received", email: true });
  if (cur.status === "trialing" && x.status === "active") await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.trial_converted", detail: { what: `The free trial ended and ${after2.plan.name} started` } });
  if (!cur.cancelAt && x.cancelAt) await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.cancel_scheduled", detail: { what: `The plan ends on ${day(x.cancelAt)}` } });
  if (cur.cancelAt && !x.cancelAt) await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.resumed", detail: { what: "The plan continues (the cancel was undone)" } });
  if (cur.planId !== x.plan || cur.cycle !== x.cycle) await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.plan_changed", detail: { what: `The plan is now ${after2.plan.name}, paid ${x.cycle === "year" ? "yearly" : "monthly"}` } });
  if (w.status === "read_only" && (x.status === "active" || x.status === "trialing")) await workspacesRepo.update(s, { status: "active" });
}

async function canceled(s: ScopedTx, x: SubSnapshot, cur: billingRepo.SubscriptionRow | null, w: workspacesRepo.WorkspaceRow, day: (x: Date | string) => string, now: Date, after: After) {
  if (!cur || cur.providerSubscriptionId !== x.id) return; // a refused trial's subscription, or an old one
  // access ended at the planned end (the trial's or period's), even when the event arrives later
  const until = await markReadOnly(s, w, cur, accessEnd({ status: cur.status, cancelAt: x.cancelAt ? new Date(x.cancelAt) : cur.cancelAt, graceUntil: cur.graceUntil }, now));
  after.tell.push({ text: readOnlyNoticeText(day(until)), subject: `Your ${BRAND.name} plan has ended`, email: true, label: "Resubscribe" });
}

/** The plan ended (cancelled, or unpaid past the grace period): read-only for 30 days from the end of access
 *  (`endedAt`, never later than now), nothing planned, written or published. A workspace still in setup keeps its
 *  status (the subscription state blocks it). Returns the read-only end (kept when it was already set). */
async function markReadOnly(s: ScopedTx, w: workspacesRepo.WorkspaceRow, cur: billingRepo.SubscriptionRow, endedAt: Date): Promise<Date> {
  const readOnlyAt = cur.readOnlyAt ?? endedAt;
  const readOnlyUntil = cur.readOnlyUntil ?? readOnlyEnd(readOnlyAt);
  await billingRepo.update(s, { status: "canceled", readOnlyAt, readOnlyUntil, pendingPlanId: null, pendingCycle: null, pendingPrice: null });
  if (w.status === "active") await workspacesRepo.update(s, { status: "read_only" });
  await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.read_only", detail: { what: READ_ONLY_TEXT } });
  return readOnlyUntil;
}

async function payment(s: ScopedTx, tx: TxSnapshot, tz: string, now: Date) {
  const added = await billingRepo.addInvoice(s, {
    number: tx.id,
    providerInvoiceId: tx.id,
    date: dayKey(new Date(tx.at), tz),
    amount: tx.amount,
    currency: tx.currency,
    status: tx.status === "paid" ? "paid" : "failed",
    kind: tx.kind,
    description: tx.description,
  });
  if (!added) await billingRepo.setInvoiceStatus(s, tx.id, tx.status === "paid" ? "paid" : "failed");
  if (tx.kind === "topup" && tx.status === "paid") {
    const pack = F.topups.find((p) => p.id === tx.custom.pack);
    if (pack) await billingRepo.addCredit(s, { delta: pack.posts, reason: "topup", ref: `topup:${tx.id}`, at: now });
  }
}

/** (AD2) The provider paid money back: the invoice shows how much, and the owners are told (also for a refund made in the
 *  provider's own dashboard). The plan and any extra posts stay as they are. */
async function refunded(d: BillingDeps, s: ScopedTx, r: RefundSnapshot, money: (n: number, c: string) => string, after: After) {
  const inv = await billingRepo.setRefunded(s, r.transactionId, r.total);
  if (!inv) {
    d.log?.warn({ refund: r.id }, "a refund for an invoice we don't have (ignored)");
    return;
  }
  const amount = money(r.amount, r.currency);
  const of = r.amount < inv.amount ? money(inv.amount, inv.currency) : null;
  after.tell.push({ text: supportText.refunded(amount, of), subject: `Your refund from ${BRAND.name}`, email: true });
  await auditRepo.append(s, { actorMemberId: null, actorLabel: SUPPORT_LABEL, via: "system", action: "billing.refunded", detail: { what: `Refunded ${amount}${of ? ` of ${of}` : ""}${inv.description ? ` (${inv.description})` : ""}` } });
}

/* ---------- telling the owners: the app (bell), Telegram and email ---------- */

/** (fix 5) Where a notice's button goes: "Resubscribe" opens the Resubscribe dialog, "See plans" the plan picker. */
export function billingLink(label?: string): string {
  return label === "Resubscribe" ? "/app/billing?resubscribe=1" : label === "See plans" ? "/app/billing?upgrade=1" : "/app/billing";
}

export async function tell(d: BillingDeps, workspaceId: string, t: { text: string; subject: string; email: boolean; label?: string }) {
  const now = d.clock.now();
  const link = billingLink(t.label);
  const emails = await withWorkspace(d.db, workspaceId, async (s) => {
    const owners = (await membersRepo.list(s)).filter((m) => m.role === "owner" && m.status === "active");
    for (const o of owners) {
      const prefs = mergeNotify((await prefsRepo.get(s, o.id))?.notify as Parameters<typeof mergeNotify>[0]);
      if (prefs.billing?.inapp !== false) await notificationsRepo.add(s, { kind: "billing", text: t.text, link, memberId: o.id, at: now });
    }
    const sub = await billingRepo.subscription(s);
    return sub?.billingEmail ? [sub.billingEmail] : owners.map((o) => o.email).filter(Boolean);
  });
  await d.events?.emit(workspaceId, { type: "notification.created" }).catch(() => {});
  await d.notifier?.notify(workspaceId, { kind: "billing", text: t.text, link, ...(t.label ? { label: t.label } : {}) }).catch(() => {});
  if (t.email && d.mailer) for (const to of [...new Set(emails)]) await d.mailer.send({ to, subject: t.subject, text: `${t.text}\n\n${d.appOrigin}${link}`, link: `${d.appOrigin}${link}`, button: t.label ?? "Open Billing", kind: "billing" }).catch(() => {});
}

/* ---------- the hourly sweep (the worker; the Billing page's test tools) ---------- */

export type SweepResult = { provider: number; reminders: number; readOnly: number };

export async function sweep(d: BillingDeps, only?: string): Promise<SweepResult> {
  const now = d.clock.now();
  const provider = (await d.provider.tick?.(now)) ?? 0;
  let reminders = 0;
  let readOnly = 0;
  const longest = Math.max(...(await withSystem(sysDb(d), settingsRepo.trial)).remindDays) * 864e5;
  for (const { workspaceId } of await withSystem(sysDb(d), (s) => billingRepo.trialsEnding(s, now, longest))) {
    if (only && only !== workspaceId) continue;
    if (await remind(d, workspaceId, now)) reminders++;
  }
  for (const { workspaceId } of await withSystem(sysDb(d), (s) => billingRepo.dueForReadOnly(s, now))) {
    if (only && only !== workspaceId) continue;
    const ended = await withWorkspace(d.db, workspaceId, async (s) => {
      const w = (await workspacesRepo.getCurrent(s))!;
      const cur = await billingRepo.subscription(s);
      if (!cur) return null;
      const until = await markReadOnly(s, w, cur, accessEnd(cur, now));
      return { subId: cur.providerSubscriptionId, until, region: { locale: w.locale || F.billing.locale, timezone: w.timezone || "UTC" } };
    });
    if (!ended) continue;
    readOnly++;
    // unpaid past the grace period: the provider stops trying too
    if (ended.subId) await d.provider.cancelNow(ended.subId).catch(() => {});
    await tell(d, workspaceId, { text: readOnlyNoticeText(billingDay(ended.until, ended.region, now)), subject: `Your ${BRAND.name} plan has ended`, email: true, label: "Resubscribe" });
  }
  return { provider, reminders, readOnly };
}

/** The reminders before the first charge (3 days and 1 day by default), once each. A late sweep sends only the nearest one,
 *  and the text says the days that are really left. */
async function remind(d: BillingDeps, workspaceId: string, now: Date): Promise<boolean> {
  const msg = await withWorkspace(d.db, workspaceId, async (s) => {
    const sub = await billingRepo.subscription(s);
    if (!sub || sub.status !== "trialing" || sub.cancelAt || !sub.trialEndsAt || !sub.providerSubscriptionId) return null;
    const left = sub.trialEndsAt.getTime() - now.getTime();
    if (left <= 0) return null;
    const { remindDays } = await settingsRepo.trial(s);
    const due = [...remindDays].sort((a, b) => a - b).find((days) => left <= days * 864e5);
    if (due === undefined) return null;
    const key = (days: number) => billingRepo.reminderRef(sub.providerSubscriptionId!, days);
    if (!(await billingRepo.once(s, "billing.reminder", key(due), now))) return null;
    // the nearer reminder makes the earlier ones done (never a 3-day reminder after the 1-day one)
    for (const days of remindDays) if (days > due) await billingRepo.once(s, "billing.reminder", key(days), now);
    const w = (await workspacesRepo.getCurrent(s))!;
    const plan = await billingRepo.plan(s, sub.planId);
    const price = plan ? billingRepo.subPrice(sub, plan) : 0;
    const really = daysLeft(sub.trialEndsAt, now);
    const region = { locale: w.locale || F.billing.locale, timezone: w.timezone || "UTC" };
    const text = reminderText(really, { plan: plan?.name ?? sub.planId, amount: formatMoney(price, { currency: sub.currency, locale: F.billing.locale }), on: billingDay(sub.trialEndsAt, region, now) });
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.reminder", detail: { what: `Sent the ${due}-day trial reminder`, days: due } });
    return { text, days: really };
  });
  if (!msg) return false;
  await tell(d, workspaceId, { text: msg.text, subject: msg.days <= 1 ? "Your free trial ends tomorrow" : `Your free trial ends in ${msg.days} days`, email: true, label: "Open Billing" });
  return true;
}

/* ---------- the Billing page ---------- */

export type BillingView = {
  billing: { currency: string; locale: string; method: { kind: "card"; label: string; exp: string } | null; provider: string; taxNote: string; localNote: string; cycle: Cycle; email: string; renewsOn: string; cancelAt: string | null };
  plans: Plan[];
  usage: { key: string; used: number; of: number }[];
  invoices: Invoice[];
  currentPlan: PlanId;
  /** (AD2) What this workspace pays per month or year: the price it signed up with while its plan runs, else the plan's now. */
  price: number;
  trialEndsOn: string | null;
  workspaces: number;
  state: billingRepo.BillingState["state"];
  trial: { endsOn: string; daysLeft: number; chargeOn: string; chargeAmount: number; posts: { used: number; of: number }; researchRuns: { used: number; of: number }; weekPlans: { used: number; of: number } } | null;
  posts: { used: number; plan: number; topup: number; fromTopup: number; left: number; level: 80 | 100 | null };
  period: { start: string; end: string } | null;
  nextCharge: { on: string; amount: number } | null;
  pendingPlan: { plan: PlanId; cycle: Cycle; on: string } | null;
  graceUntil: string | null;
  readOnlyUntil: string | null;
  trialAvailable: boolean;
  topups: { id: string; posts: number; price: number }[];
  devTools?: boolean;
};

export async function view(d: BillingDeps, workspaceId: string, userId: string | null): Promise<BillingView> {
  const now = d.clock.now();
  const userClaimed = userId ? await withSystem(sysDb(d), (s) => billingRepo.claimedElsewhere(s, [{ kind: "user", hash: billingRepo.claimHash("user", userId) }], workspaceId)) : null;
  const clients = await withSystem(sysDb(d), async (s) => Number((await s.tx.select({ n: count() }).from(schema.workspaces).where(and(eq(schema.workspaces.managedByWorkspaceId, workspaceId), sql`${schema.workspaces.status} <> 'deletion_pending'`)))[0]?.n ?? 0));
  return withWorkspace(d.db, workspaceId, async (s) => {
    const w = (await workspacesRepo.getCurrent(s))!;
    const tz = w.timezone || "UTC";
    const date = (x: Date) => dayKey(x, tz);
    const a = await billingRepo.allowance(s);
    const st = a.st;
    const sub = st.sub;
    const currency = billingCurrency(sub);
    const captions = captionLanguagesOn(await settingsRepo.load(s)).map((l) => l.code);
    const rows = await billingRepo.catalogue(s);
    const plans = rows.map((r) => toPlan(r, currency, captions));
    const cur = plans.find((p) => p.id === st.plan.id) ?? plans[0];
    const cycle = (sub?.cycle as Cycle | undefined) ?? "month";
    const price = sub && LIVE.has(sub.status) ? billingRepo.subPrice(sub, st.plan) : priceOf(cur, cycle);
    const owner = (await membersRepo.list(s)).find((m) => m.role === "owner" && m.status === "active");
    const seats = await membersRepo.seatsUsed(s);
    const invoices = (await billingRepo.listInvoices(s)).map((i): Invoice => ({ id: i.number, date: i.date, amount: Number(i.amount), status: i.status as Invoice["status"], kind: i.kind as Invoice["kind"], ...(i.description ? { description: i.description } : {}), ...(i.refunded > 0 ? { refunded: i.refunded } : {}) }));
    const trialing = st.trialing && !!sub?.trialEndsAt;
    const pendingRow = sub?.pendingPlanId ? rows.find((r) => r.id === sub.pendingPlanId) : null;
    const pending = pendingRow ? plans.find((p) => p.id === pendingRow.id) : null;
    // (fix 3) one date for "Renews on" and the next charge: the trial's end, else the paid period's end rolled on by
    // whole cycles when it has passed (an older row, or a renewal the provider hasn't reported yet)
    const renewal = trialing ? sub!.trialEndsAt! : nextRenewal(st.period?.end ?? sub?.currentPeriodEnd ?? null, cycle, now);
    const renewsOn = date(renewal);
    // a plan that renews charges then; only a cancelled (ending), ended or not-yet-started plan has no next charge
    const charges = !!sub && !sub.cancelAt && (st.state === "active" || st.state === "past_due" || st.state === "trialing");
    const nextCharge = charges ? { on: renewsOn, amount: !trialing && pendingRow ? billingRepo.pendingPrice(sub!, pendingRow) : price } : null;
    // read-only: the day access ended (the planned end; it may have been passed by a later sweep)
    const endedOn = st.state === "read_only" ? (sub?.readOnlyAt ?? sub?.cancelAt ?? null) : null;
    const runs = async (task: "research.run" | "plan.week") => (trialing ? await billingRepo.runsSince(s, task, sub!.trialStartedAt ?? sub!.trialEndsAt!) : 0);
    const usage = [
      { key: "Posts", used: a.posts.used, of: a.posts.plan + a.posts.topup },
      { key: "Team seats", used: seats, of: st.limits.seats },
      ...(clients > 0 || st.limits.workspaces > 1 ? [{ key: "Workspaces", used: clients + 1, of: st.limits.workspaces }] : []),
    ];
    return {
      billing: {
        currency,
        locale: F.billing.locale,
        method: (sub?.paymentMethod as BillingView["billing"]["method"]) ?? null,
        provider: d.provider.label,
        taxNote: F.billing.taxNote,
        localNote: F.billing.localNote,
        cycle,
        email: sub?.billingEmail ?? owner?.email ?? "",
        renewsOn,
        cancelAt: endedOn ? date(endedOn) : sub?.cancelAt ? date(sub.cancelAt) : null,
      },
      plans,
      usage,
      invoices,
      currentPlan: cur.id,
      price,
      trialEndsOn: trialing ? date(sub!.trialEndsAt!) : null,
      workspaces: clients + 1,
      state: st.state,
      trial: trialing
        ? {
            endsOn: date(sub!.trialEndsAt!),
            daysLeft: daysLeft(sub!.trialEndsAt!, now),
            chargeOn: date(sub!.trialEndsAt!),
            chargeAmount: price,
            posts: { used: a.posts.used, of: st.limits.posts },
            researchRuns: { used: await runs("research.run"), of: st.limits.researchRuns ?? 0 },
            weekPlans: { used: await runs("plan.week"), of: st.limits.weekPlans ?? 0 },
          }
        : null,
      posts: { used: a.posts.used, plan: a.posts.plan, topup: a.posts.topup, fromTopup: a.posts.fromTopup, left: a.posts.left, level: a.posts.level },
      period: st.period ? { start: date(st.period.start), end: date(st.period.end) } : null,
      nextCharge,
      pendingPlan: pending && sub?.currentPeriodEnd ? { plan: pending.id, cycle: (sub.pendingCycle as Cycle) ?? cycle, on: date(sub.currentPeriodEnd) } : null,
      graceUntil: st.state === "past_due" && sub?.graceUntil ? date(sub.graceUntil) : null,
      readOnlyUntil: st.state === "read_only" && sub?.readOnlyUntil ? date(sub.readOnlyUntil) : null,
      trialAvailable: !sub?.trialStartedAt && !sub?.trialRefused && !userClaimed,
      trialRefused: sub?.trialStartedAt ? null : ((sub?.trialRefused as "card" | "user" | "page" | null | undefined) ?? (userClaimed ? "user" : null)),
      topups: F.topups.map((p) => ({ ...p })),
      ...(d.devTools ? { devTools: true } : {}),
    };
  });
}

/* ---------- actions (the API's billing routes) ---------- */

export type Who = { workspaceId: string; userId: string; email: string; memberId: string; label: string };

export const LIVE: ReadonlySet<string> = new Set(["trialing", "active", "past_due"]);

async function audit(s: ScopedTx, who: Who, action: string, what: string) {
  await auditRepo.append(s, { actorMemberId: who.memberId, actorLabel: who.label, via: "web", action, detail: { what } });
}

/** Starts the hosted checkout: the trial (a card, nothing charged until it ends) or the plan at once. */
export async function checkout(d: BillingDeps, who: Who, input: { plan: PlanId; cycle: Cycle; trial: boolean }): Promise<{ url: string }> {
  const prep = await withWorkspace(d.db, who.workspaceId, async (s) => {
    const st = await billingRepo.state(s);
    if (st.sub && LIVE.has(st.sub.status) && st.state !== "read_only") throw new BillingError("conflict", "You already have a plan. Change it on the Billing page.");
    const row = await billingRepo.plan(s, input.plan);
    if (!row) throw new BillingError("invalid", "That plan isn't available.");
    const w = (await workspacesRepo.getCurrent(s))!;
    const accounts = await s.tx.select({ platform: schema.socialAccounts.platform, externalId: schema.socialAccounts.externalId }).from(schema.socialAccounts).where(eq(schema.socialAccounts.workspaceId, s.workspaceId));
    return { st, row, w, accounts, trial: await settingsRepo.trial(s) };
  });
  if (input.trial) {
    if (prep.st.sub?.trialRefused) throw new BillingError("conflict", trialRefusedText(prep.st.sub.trialRefused as billingRepo.ClaimKind), { trial: prep.st.sub.trialRefused });
    if (prep.st.sub?.trialStartedAt) throw new BillingError("conflict", "This workspace already had its free trial. You can still subscribe now, without a trial.", { trial: "used" });
    const claims = [{ kind: "user" as const, hash: billingRepo.claimHash("user", who.userId) }, ...prep.accounts.map((a) => billingRepo.accountClaim(a.platform, a.externalId))];
    const refused = await withSystem(sysDb(d), (s) => billingRepo.claimedElsewhere(s, claims, who.workspaceId));
    if (refused) throw new BillingError("conflict", trialRefusedText(refused), { trial: refused });
  }
  const currency = billingCurrency(prep.st.sub);
  const plan = toPlan(prep.row, currency);
  const setup = prep.w.status === "setup";
  const out = await d.provider.createCheckout({
    plan: plan.id,
    cycle: input.cycle,
    price: priceOf(plan, input.cycle),
    currency,
    trialDays: input.trial ? prep.trial.days : 0,
    email: prep.st.sub?.billingEmail ?? who.email,
    customerId: prep.st.sub?.providerCustomerId ?? null,
    custom: { workspaceId: who.workspaceId, userId: who.userId },
    successUrl: `${d.appOrigin}${setup ? "/onboarding?checkout=done" : "/app/billing?checkout=done"}`,
    cancelUrl: `${d.appOrigin}${setup ? "/start?checkout=cancelled" : "/app/billing?checkout=cancelled"}`,
  });
  await withWorkspace(d.db, who.workspaceId, (s) => audit(s, who, "billing.checkout", `Opened the checkout for ${plan.name}${input.trial ? " with the free trial" : ""}`));
  return { url: out.url };
}

async function live(d: BillingDeps, workspaceId: string) {
  return withWorkspace(d.db, workspaceId, async (s) => {
    const st = await billingRepo.state(s);
    if (!st.sub?.providerSubscriptionId || !LIVE.has(st.sub.status) || st.state === "read_only") throw new BillingError("conflict", "There's no active plan yet. Start one on the Billing page.");
    return st;
  });
}

/** Upgrade at once (the difference for the rest of the period is charged now), downgrade at the period's end, or
 *  change the trial's plan (no charge). */
export async function changePlan(d: BillingDeps, who: Who, to: { plan: PlanId; cycle: Cycle }): Promise<{ plan: string; charged: number; starts: "now" | string }> {
  const st = await live(d, who.workspaceId);
  const sub = st.sub!;
  const prep = await withWorkspace(d.db, who.workspaceId, async (s) => {
    const row = await billingRepo.plan(s, to.plan);
    if (!row) throw new BillingError("invalid", "That plan isn't available.");
    const seats = await membersRepo.seatsUsed(s);
    const w = (await workspacesRepo.getCurrent(s))!;
    return { row, seats, tz: w.timezone || "UTC", invoicesBefore: (await billingRepo.listInvoices(s, 100)).length };
  });
  const currency = billingCurrency(sub);
  const target = toPlan(prep.row, currency);
  const current = toPlan(st.plan, currency);
  if (target.id === current.id && to.cycle === sub.cycle && !sub.pendingPlanId) throw new BillingError("conflict", "You're already on this plan.");
  const seatsOf = effectiveLimits(target, st.trialing, st.trial ?? undefined).seats;
  if (prep.seats > seatsOf) throw new BillingError("conflict", `${target.name} has ${seatsOf} seats and your team has ${prep.seats}. Remove someone first.`);
  const up = st.trialing || isUpgrade(current, sub.cycle as Cycle, target, to.cycle);
  // (AD2) keeping what they have (a scheduled change taken back) keeps the price they signed up with; a real change of the
  // plan or the cycle is at today's price
  const price = target.id === current.id && to.cycle === sub.cycle ? billingRepo.subPrice(sub, st.plan) : priceOf(target, to.cycle);
  await providerCall(() => d.provider.changePlan(sub.providerSubscriptionId!, { plan: target.id, cycle: to.cycle, price }, up ? "now" : "period_end"));
  const charged = await withWorkspace(d.db, who.workspaceId, async (s) => {
    const list = await billingRepo.listInvoices(s, 100);
    await audit(s, who, "billing.change", up ? `Changed the plan to ${target.name}, paid ${to.cycle === "year" ? "yearly" : "monthly"}` : `Asked to move to ${target.name} at the end of this period`);
    return list.slice(0, Math.max(0, list.length - prep.invoicesBefore)).filter((i) => i.kind === "proration" && i.status === "paid").reduce((n, i) => n + Number(i.amount), 0);
  });
  return { plan: target.name, charged, starts: up ? "now" : sub.currentPeriodEnd ? dayKey(sub.currentPeriodEnd, prep.tz) : "now" };
}

/** During the trial: end it now and start the plan (charged at once). The trial's limits end with it. */
export async function startNow(d: BillingDeps, who: Who): Promise<void> {
  const st = await live(d, who.workspaceId);
  if (!st.trialing) throw new BillingError("conflict", "Your plan has already started.");
  await providerCall(() => d.provider.endTrial(st.sub!.providerSubscriptionId!));
  await withWorkspace(d.db, who.workspaceId, (s) => audit(s, who, "billing.start_now", "Ended the free trial and started the plan"));
}

/** The provider's refusals carry the person's sentence. */
export async function providerCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (e instanceof Error && (code === "conflict" || code === "invalid" || code === "not_found")) throw new BillingError(code, e.message);
    throw e;
  }
}

export async function cancel(d: BillingDeps, who: Who): Promise<void> {
  const st = await live(d, who.workspaceId);
  if (st.sub!.cancelAt) throw new BillingError("conflict", "The plan is already set to end.");
  await d.provider.cancel(st.sub!.providerSubscriptionId!);
  await withWorkspace(d.db, who.workspaceId, (s) => audit(s, who, "billing.cancel", "Cancelled the plan (it ends at the end of the period)"));
}

export async function resume(d: BillingDeps, who: Who): Promise<void> {
  const st = await live(d, who.workspaceId);
  if (!st.sub!.cancelAt) throw new BillingError("conflict", "The plan isn't set to end.");
  await d.provider.resume(st.sub!.providerSubscriptionId!);
  await withWorkspace(d.db, who.workspaceId, (s) => audit(s, who, "billing.resume", "Kept the plan"));
}

/** The provider's hosted page to change the card (a past-due charge is tried again there). */
export async function portal(d: BillingDeps, who: Who): Promise<{ url: string }> {
  const sub = await withWorkspace(d.db, who.workspaceId, (s) => billingRepo.subscription(s));
  if (!sub?.providerCustomerId) throw new BillingError("conflict", "Add a card by starting a plan first.");
  return d.provider.updatePaymentMethod({
    customerId: sub.providerCustomerId,
    subscriptionId: sub.providerSubscriptionId,
    email: sub.billingEmail ?? who.email,
    custom: { workspaceId: who.workspaceId, userId: who.userId },
    successUrl: `${d.appOrigin}/app/billing?card=updated`,
    cancelUrl: `${d.appOrigin}/app/billing`,
  });
}

/** A top-up pack (one-time, on the saved card): its posts come after the plan's and carry over. */
export async function topup(d: BillingDeps, who: Who, packId: string): Promise<{ posts: number; charged: number }> {
  const pack = F.topups.find((p) => p.id === packId);
  if (!pack) throw new BillingError("invalid", "That pack isn't available.");
  const st = await live(d, who.workspaceId);
  if (st.state === "past_due") throw new BillingError("conflict", "Update your card first: the last payment didn't go through.");
  const sub = st.sub!;
  const tx = await d.provider.chargeOnce({ customerId: sub.providerCustomerId!, amount: pack.price, currency: billingCurrency(sub), description: `${pack.posts} extra posts`, custom: { workspaceId: who.workspaceId, pack: pack.id } });
  if (tx.status !== "paid") throw new BillingError("conflict", "Your card was declined, so nothing was added. Update your card and try again.");
  await withWorkspace(d.db, who.workspaceId, (s) => audit(s, who, "billing.topup", `Bought ${pack.posts} extra posts`));
  return { posts: pack.posts, charged: pack.price };
}

export async function setEmail(d: BillingDeps, who: Who, email: string): Promise<void> {
  await withWorkspace(d.db, who.workspaceId, async (s) => {
    const sub = await billingRepo.subscription(s);
    if (!sub) throw new BillingError("conflict", "Start a plan first.");
    await billingRepo.update(s, { billingEmail: email });
    await audit(s, who, "billing.email", "Changed the billing email");
  });
}

/** Development only (the Billing page's test tools): as if `days` had passed for this workspace's billing alone. Its
 *  dates (and its posts' counting dates) move back; then the provider's clock and the sweep run. */
export async function devAdvance(d: BillingDeps, workspaceId: string, days: number): Promise<SweepResult> {
  if (!d.devTools) throw new BillingError("permission_denied", "The test tools are off.");
  const ms = Math.round(days * 864e5);
  const back = (x: Date | null) => (x ? new Date(x.getTime() - ms) : x);
  await withWorkspace(d.db, workspaceId, async (s) => {
    const sub = await billingRepo.subscription(s);
    if (!sub) throw new BillingError("conflict", "Start a plan first.");
    await billingRepo.update(s, {
      trialStartedAt: back(sub.trialStartedAt),
      trialEndsAt: back(sub.trialEndsAt),
      currentPeriodStart: back(sub.currentPeriodStart),
      currentPeriodEnd: back(sub.currentPeriodEnd),
      cancelAt: back(sub.cancelAt),
      graceUntil: back(sub.graceUntil),
      readOnlyAt: back(sub.readOnlyAt),
      readOnlyUntil: back(sub.readOnlyUntil),
    });
    await s.tx.update(schema.usageEvents).set({ at: sql`${schema.usageEvents.at} - ${`${ms} milliseconds`}::interval` }).where(and(eq(schema.usageEvents.workspaceId, s.workspaceId), eq(schema.usageEvents.key, billingRepo.POST_KEY)));
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "billing.test_clock", detail: { what: `Test tools: moved billing forward ${days} day${days === 1 ? "" : "s"}` } });
  });
  const shift = (d.provider as { shift?: (ws: string, ms: number) => Promise<void> }).shift;
  if (shift) await shift.call(d.provider, workspaceId, ms);
  return sweep(d, workspaceId);
}

/** Used by the sign-up: a new owner's workspace starts without a card (status `incomplete`). */
export async function startIncomplete(s: ScopedTx, planId: string): Promise<void> {
  if (await billingRepo.subscription(s)) return;
  await billingRepo.upsert(s, { planId, currency: F.billing.currency, status: "incomplete", cycle: "month" });
}
