/* The fake payment provider (B11a; development and tests only, BILLING_PROVIDER=fake). It plays a real provider's
   part: a hosted checkout page (the web app's /checkout/fake page reads and pays a session through the API's two
   `billing.fake*` routes), saved cards (only brand, last 4, expiry and a fingerprint; the number is never kept),
   charges at a trial's end and at renewals on its own clock (`tick`), one-time charges, plan changes with pro-rata,
   cancel/resume, a longer trial, refunds, and signed webhooks (`x-fake-signature: t=<unix>,v1=<hmac-sha256(secret, t + "." + body)>`), delivered
   at once to `deliver` (the API's or the worker's webhook handler). Its records live in `fake_billing`. */
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Clock } from "@contentbee/config";
import { billingRepo, withSystem, type Db } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { cardBrand, fakeCardBehavior, GRACE_DAYS, priceOf, prorate, type Cycle, type FakeCardBehavior } from "@contentbee/shared/rules/billing";
import type { PlanId } from "@contentbee/shared/types";
import type { BillingEvent, BillingProvider, CardSnapshot, CardUpdateInput, CheckoutInput, Custom, RefundSnapshot, SubSnapshot, TxSnapshot } from "./provider";

/** What the fake refuses, with the person's sentence (the API answers invalid / conflict / not_found with it). */
export class FakeProviderError extends Error {
  constructor(readonly code: "invalid" | "conflict" | "not_found", message: string) {
    super(message);
  }
}

type Card = CardSnapshot & { behavior: FakeCardBehavior };
type Customer = { email: string; card: Card | null };
type Sub = SubSnapshot & { dunningUntil: string | null };
export type FakeSession = {
  kind: "subscribe" | "card";
  status: "open" | "paid" | "expired";
  plan: PlanId | null;
  cycle: Cycle;
  price: number;
  currency: string;
  trialDays: number;
  email: string;
  customerId: string | null;
  subscriptionId: string | null;
  custom: Custom;
  successUrl: string;
  cancelUrl: string;
  createdAt: string;
};

export const FAKE_SIGNATURE_HEADER = "x-fake-signature";
/** A signature older (or newer) than this is refused: a replayed body can't be used later. */
export const SIGNATURE_TOLERANCE_MS = 5 * 60_000;

const round2 = (n: number) => Math.round(n * 100) / 100;
const iso = (d: Date) => d.toISOString();

/** The end of a period that starts at `from` (calendar month or year, UTC). */
export function addCycle(from: Date, cycle: Cycle): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  if (cycle === "year") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  // the 31st renews on the month's last day (never spills into the next month)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

export function signFake(secret: string, raw: string, at: Date): string {
  const t = Math.floor(at.getTime() / 1000);
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
}

export function verifyFake(secret: string, raw: string, header: string | undefined, now: Date): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=") as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.v1 || !/^[0-9a-f]{64}$/.test(parts.v1)) return false;
  if (Math.abs(now.getTime() - t * 1000) > SIGNATURE_TOLERANCE_MS) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex"), "hex");
  return timingSafeEqual(want, Buffer.from(parts.v1, "hex"));
}

export type FakeProviderDeps = { db: Db; clock: Clock; secret: string; appOrigin: string };
export type Deliver = (raw: string, headers: Record<string, string>) => Promise<void>;

export class FakeBillingProvider implements BillingProvider {
  readonly id = "fake";
  readonly label = "Test payments (fake provider)";
  /** Where webhooks go (set by whoever handles them: the API or the worker). Undelivered events are kept and sent again
   *  by the next `tick`. */
  deliver: Deliver | null = null;

  constructor(readonly d: FakeProviderDeps) {}

  private sys<T>(fn: Parameters<typeof withSystem<T>>[1]) {
    return withSystem(this.d.db, fn);
  }
  private get<T>(id: string) {
    return this.sys((s) => billingRepo.fakeGet<T>(s, id));
  }
  private put(id: string, kind: string, data: unknown) {
    return this.sys((s) => billingRepo.fakePut(s, id, kind, data));
  }

  /* ---------- hosted pages ---------- */

  async createCheckout(input: CheckoutInput): Promise<{ id: string; url: string }> {
    const id = randomUUID();
    const session: FakeSession = {
      kind: "subscribe",
      status: "open",
      plan: input.plan,
      cycle: input.cycle,
      price: input.price,
      currency: input.currency,
      trialDays: input.trialDays,
      email: input.email,
      customerId: input.customerId ?? null,
      subscriptionId: null,
      custom: input.custom,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
      createdAt: iso(this.d.clock.now()),
    };
    await this.put(id, "session", session);
    return { id, url: `${this.d.appOrigin}/checkout/fake?session=${id}` };
  }

  async updatePaymentMethod(input: CardUpdateInput): Promise<{ url: string }> {
    const id = randomUUID();
    const session: FakeSession = { kind: "card", status: "open", plan: null, cycle: "month", price: 0, currency: "", trialDays: 0, email: input.email, customerId: input.customerId, subscriptionId: input.subscriptionId, custom: input.custom, successUrl: input.successUrl, cancelUrl: input.cancelUrl, createdAt: iso(this.d.clock.now()) };
    await this.put(id, "session", session);
    return { url: `${this.d.appOrigin}/checkout/fake?session=${id}` };
  }

  /** The hosted page's view of a session (null: no such session). */
  async session(id: string): Promise<(FakeSession & { id: string; savedCard: string | null }) | null> {
    const s = await this.get<FakeSession>(id);
    if (!s) return null;
    const cus = s.customerId ? await this.get<Customer>(s.customerId) : null;
    return { ...s, savedCard: cus?.card ? `${cus.card.brand} ending ${cus.card.last4}` : null };
  }

  /** The person pays on the hosted page (a test card, or the saved one). */
  async pay(id: string, input: { card?: string; exp?: string; cvc?: string; useSaved?: boolean }): Promise<{ returnUrl: string }> {
    const session = await this.get<FakeSession>(id);
    if (!session) throw new FakeProviderError("not_found", `This checkout has expired. Start again from ${BRAND.name}.`);
    if (session.status !== "open") throw new FakeProviderError("conflict", "This checkout is already finished.");
    const now = this.d.clock.now();
    let customerId = session.customerId;
    let customer: Customer | null = customerId ? await this.get<Customer>(customerId) : null;
    let card: Card;
    if (input.useSaved && customer?.card) card = customer.card;
    else card = this.readCard(input, now);
    if (card.behavior === "decline") throw new FakeProviderError("invalid", "Your card was declined. Try another card.");
    if (!customerId || !customer) {
      customerId = `cus_${randomUUID()}`;
      customer = { email: session.email, card };
    } else customer = { ...customer, card };
    await this.put(customerId, "customer", customer);

    if (session.kind === "card") {
      await this.put(id, "session", { ...session, status: "paid" });
      await this.emit({ id: `evt_${randomUUID()}`, type: "payment_method.updated", at: iso(now), customerId, subscriptionId: session.subscriptionId, card: snap(card), custom: session.custom });
      // a subscription waiting for its money is charged again with the new card at once
      if (session.subscriptionId) {
        const sub = await this.get<Sub>(session.subscriptionId);
        if (sub && sub.status === "past_due") await this.retry(sub, card, now);
      }
      return { returnUrl: session.successUrl };
    }

    // a new subscription: with the trial (nothing charged now) or paid at once
    const plan = session.plan!;
    const subId = `sub_${randomUUID()}`;
    const trial = session.trialDays > 0;
    const end = trial ? new Date(now.getTime() + session.trialDays * 864e5) : addCycle(now, session.cycle);
    if (!trial && card.behavior !== "ok") throw new FakeProviderError("invalid", "Your card was declined. Try another card.");
    const sub: Sub = {
      id: subId,
      customerId,
      plan,
      cycle: session.cycle,
      price: session.price,
      currency: session.currency,
      status: trial ? "trialing" : "active",
      trialStart: trial ? iso(now) : null,
      trialEnd: trial ? iso(end) : null,
      periodStart: iso(now),
      periodEnd: iso(end),
      cancelAt: null,
      pending: null,
      custom: session.custom,
      dunningUntil: null,
    };
    await this.put(subId, "subscription", sub);
    await this.put(id, "session", { ...session, status: "paid", customerId, subscriptionId: subId });
    await this.emit({ id: `evt_${randomUUID()}`, type: "subscription.created", at: iso(now), subscription: pub(sub), card: snap(card), email: customer.email });
    if (!trial) await this.charge(sub, card, session.price, "subscription", `${planName(plan)} (${session.cycle === "year" ? "yearly" : "monthly"})`, now);
    return { returnUrl: session.successUrl };
  }

  private readCard(input: { card?: string; exp?: string; cvc?: string }, now: Date): Card {
    const number = (input.card ?? "").replace(/[\s-]/g, "");
    const behavior = fakeCardBehavior(number);
    if (behavior === "invalid") throw new FakeProviderError("invalid", "Check the card number.");
    const m = /^(\d{2})\s*\/\s*(\d{2})$/.exec(input.exp ?? "");
    const month = m ? Number(m[1]) : 0;
    const year = m ? 2000 + Number(m[2]) : 0;
    if (!m || month < 1 || month > 12 || new Date(Date.UTC(year, month, 1)).getTime() <= now.getTime()) throw new FakeProviderError("invalid", "Check the expiry date.");
    if (!/^\d{3,4}$/.test(input.cvc ?? "")) throw new FakeProviderError("invalid", "Check the security code.");
    return { brand: cardBrand(number), last4: number.slice(-4), exp: `${m[1]}/${m[2]}`, fingerprint: createHash("sha256").update(`fake-card:${number}`).digest("hex").slice(0, 32), behavior };
  }

  /* ---------- the subscription ---------- */

  async changePlan(subscriptionId: string, to: { plan: PlanId; cycle: Cycle; price: number }, when: "now" | "period_end"): Promise<void> {
    const sub = await this.sub(subscriptionId);
    const now = this.d.clock.now();
    if (sub.status === "trialing") {
      // a trial changes plan at once; nothing is charged until the trial ends
      await this.save({ ...sub, plan: to.plan, cycle: to.cycle, price: to.price, pending: null }, "subscription.updated", now);
      return;
    }
    if (when === "period_end") {
      // back to what they have now: the scheduled change is dropped, and the price they pay stays
      const same = to.plan === sub.plan && to.cycle === sub.cycle;
      await this.save({ ...sub, pending: same ? null : to }, "subscription.updated", now);
      return;
    }
    const card = await this.cardOf(sub.customerId);
    const start = new Date(sub.periodStart);
    const end = new Date(sub.periodEnd);
    let amount: number;
    let next: Sub;
    if (to.cycle === sub.cycle) {
      amount = prorate(sub.price, to.price, start, end, now);
      next = { ...sub, plan: to.plan, price: to.price, pending: null };
    } else {
      // a new cycle starts now: the new price less what is left of the old period
      const left = Math.max(0, Math.min(1, (end.getTime() - now.getTime()) / Math.max(1, end.getTime() - start.getTime())));
      amount = round2(Math.max(0, to.price - sub.price * left));
      next = { ...sub, plan: to.plan, cycle: to.cycle, price: to.price, periodStart: iso(now), periodEnd: iso(addCycle(now, to.cycle)), pending: null };
    }
    if (amount > 0) {
      if (!card || card.behavior !== "ok") {
        await this.charge(sub, card, amount, "proration", `Upgrade to ${planName(to.plan)}`, now);
        throw new FakeProviderError("conflict", "Your card was declined, so the plan didn't change. Update your card and try again.");
      }
      await this.charge(next, card, amount, "proration", `Upgrade to ${planName(to.plan)} (the rest of this period)`, now);
    }
    await this.save(next, "subscription.updated", now);
  }

  async cancel(subscriptionId: string): Promise<void> {
    const sub = await this.sub(subscriptionId);
    if (sub.status === "canceled") return;
    await this.save({ ...sub, cancelAt: sub.status === "trialing" ? sub.trialEnd : sub.periodEnd, pending: null }, "subscription.updated", this.d.clock.now());
  }

  async resume(subscriptionId: string): Promise<void> {
    const sub = await this.sub(subscriptionId);
    if (sub.status === "canceled" || !sub.cancelAt) return;
    await this.save({ ...sub, cancelAt: null }, "subscription.updated", this.d.clock.now());
  }

  async endTrial(subscriptionId: string): Promise<void> {
    const sub = await this.sub(subscriptionId);
    if (sub.status !== "trialing") throw new FakeProviderError("conflict", "The trial has already ended.");
    const now = this.d.clock.now();
    const card = await this.cardOf(sub.customerId);
    if (!card || card.behavior !== "ok") {
      await this.charge(sub, card, sub.price, "subscription", `${planName(sub.plan)} (${sub.cycle === "year" ? "yearly" : "monthly"})`, now);
      throw new FakeProviderError("conflict", "Your card was declined, so the trial goes on. Update your card and try again.");
    }
    await this.due({ ...sub, trialEnd: iso(now), cancelAt: null }, now);
  }

  async extendTrial(subscriptionId: string, until: Date): Promise<void> {
    const sub = await this.sub(subscriptionId);
    const now = this.d.clock.now();
    const end = sub.trialEnd ? new Date(sub.trialEnd).getTime() : 0;
    if (sub.status !== "trialing" || end <= now.getTime()) throw new FakeProviderError("conflict", "The trial has already ended.");
    if (until.getTime() <= end) throw new FakeProviderError("invalid", "A trial can only be made longer.");
    await this.save({ ...sub, trialEnd: iso(until), periodEnd: iso(until), cancelAt: sub.cancelAt ? iso(until) : null }, "subscription.updated", now);
  }

  async cancelNow(subscriptionId: string): Promise<void> {
    const sub = await this.get<Sub>(subscriptionId);
    if (!sub || sub.status === "canceled") return;
    const now = this.d.clock.now();
    await this.save({ ...sub, status: "canceled", cancelAt: iso(now) }, "subscription.canceled", now);
  }

  async chargeOnce(input: { customerId: string; amount: number; currency: string; description: string; custom: Custom }): Promise<{ id: string; status: "paid" | "failed" }> {
    const card = await this.cardOf(input.customerId);
    const now = this.d.clock.now();
    const tx: TxSnapshot = { id: `txn_${randomUUID()}`, subscriptionId: null, customerId: input.customerId, amount: input.amount, currency: input.currency, kind: "topup", status: card?.behavior === "ok" ? "paid" : "failed", at: iso(now), description: input.description, custom: input.custom };
    await this.put(tx.id, "transaction", tx);
    await this.emit({ id: `evt_${randomUUID()}`, type: tx.status === "paid" ? "payment.succeeded" : "payment.failed", at: tx.at, transaction: tx });
    return { id: tx.id, status: tx.status };
  }

  async refund(input: { transactionId: string; amount: number; currency: string; reason: string }): Promise<void> {
    const at = iso(this.d.clock.now());
    // read and written under a lock: two refunds at once can't pay back more than was paid
    const refund = await this.sys(async (s): Promise<RefundSnapshot> => {
      const tx = await billingRepo.fakeGet<TxSnapshot & { refunded?: number }>(s, input.transactionId, { lock: true });
      if (!tx || tx.status !== "paid") throw new FakeProviderError("not_found", "That payment doesn't exist at the payment provider.");
      const total = round2((tx.refunded ?? 0) + input.amount);
      if (input.currency !== tx.currency || input.amount <= 0 || total > tx.amount) throw new FakeProviderError("conflict", "That's more than is left to refund on this payment.");
      await billingRepo.fakePut(s, tx.id, "transaction", { ...tx, refunded: total });
      return { id: `rfd_${randomUUID()}`, transactionId: tx.id, amount: input.amount, total, currency: tx.currency, at, custom: tx.custom };
    });
    await this.emit({ id: `evt_${randomUUID()}`, type: "payment.refunded", at, refund });
  }

  /* ---------- webhooks ---------- */

  verify(rawBody: string, headers: Record<string, string | string[] | undefined>): boolean {
    const h = headers[FAKE_SIGNATURE_HEADER];
    return verifyFake(this.d.secret, rawBody, Array.isArray(h) ? h[0] : h, this.d.clock.now());
  }

  parse(rawBody: string): BillingEvent {
    const ev = JSON.parse(rawBody) as BillingEvent;
    if (!ev || typeof ev.id !== "string" || typeof ev.type !== "string") throw new FakeProviderError("invalid", "Not a billing event.");
    return ev;
  }

  /** Signs and delivers one event (kept as undelivered when delivery fails; `tick` sends it again). */
  async emit(ev: BillingEvent): Promise<void> {
    await this.put(ev.id, "event", { event: ev, delivered: false });
    await this.send(ev);
  }

  private async send(ev: BillingEvent): Promise<boolean> {
    if (!this.deliver) return false;
    const raw = JSON.stringify(ev);
    try {
      await this.deliver(raw, { [FAKE_SIGNATURE_HEADER]: signFake(this.d.secret, raw, this.d.clock.now()), "content-type": "application/json" });
      await this.put(ev.id, "event", { event: ev, delivered: true });
      return true;
    } catch {
      return false;
    }
  }

  /** Tests: a signed copy of an event, to post to the webhook route by hand (a repeat, a forged one). */
  signed(ev: BillingEvent, secret = this.d.secret): { raw: string; headers: Record<string, string> } {
    const raw = JSON.stringify(ev);
    return { raw, headers: { [FAKE_SIGNATURE_HEADER]: signFake(secret, raw, this.d.clock.now()), "content-type": "application/json" } };
  }

  async events(): Promise<BillingEvent[]> {
    return (await this.sys((s) => billingRepo.fakeList<{ event: BillingEvent }>(s, "event"))).map((e) => e.event);
  }

  /* ---------- its own clock: trial ends, renewals, the end of dunning ---------- */

  async tick(now: Date): Promise<number> {
    let changes = 0;
    // events a failed delivery kept
    for (const e of await this.sys((s) => billingRepo.fakeList<{ event: BillingEvent; delivered: boolean }>(s, "event"))) if (!e.delivered && (await this.send(e.event))) changes++;
    for (const row of await this.sys((s) => billingRepo.fakeList<Sub>(s, "subscription"))) {
      let sub: Sub = row;
      for (let i = 0; i < 36; i++) {
        const next = await this.step(sub, now);
        if (!next) break;
        sub = next;
        changes++;
      }
    }
    return changes;
  }

  /** One due change of a subscription, or null when nothing is due. */
  private async step(sub: Sub, now: Date): Promise<Sub | null> {
    const t = now.getTime();
    if (sub.status === "trialing" && sub.trialEnd && new Date(sub.trialEnd).getTime() <= t) {
      if (sub.cancelAt) return this.save({ ...sub, status: "canceled" }, "subscription.canceled", new Date(sub.trialEnd));
      return this.due(sub, new Date(sub.trialEnd));
    }
    if (sub.status === "active" && new Date(sub.periodEnd).getTime() <= t) {
      if (sub.cancelAt) return this.save({ ...sub, status: "canceled" }, "subscription.canceled", new Date(sub.periodEnd));
      const p = sub.pending;
      return this.due(p ? { ...sub, plan: p.plan, cycle: p.cycle, price: p.price, pending: null } : sub, new Date(sub.periodEnd));
    }
    if (sub.status === "past_due" && sub.dunningUntil && new Date(sub.dunningUntil).getTime() <= t) {
      return this.save({ ...sub, status: "canceled", cancelAt: sub.dunningUntil }, "subscription.canceled", new Date(sub.dunningUntil));
    }
    return null;
  }

  /** A charge that falls due at `at`: the next period starts there either way; unpaid, it is past due. */
  private async due(sub: Sub, at: Date): Promise<Sub> {
    const card = await this.cardOf(sub.customerId);
    const next: Sub = { ...sub, periodStart: iso(at), periodEnd: iso(addCycle(at, sub.cycle)), trialStart: sub.trialStart, trialEnd: sub.trialEnd };
    const tx = await this.charge(next, card, sub.price, "subscription", `${planName(sub.plan)} (${sub.cycle === "year" ? "yearly" : "monthly"})`, at);
    const paid = tx.status === "paid";
    return this.save({ ...next, status: paid ? "active" : "past_due", dunningUntil: paid ? null : iso(new Date(at.getTime() + GRACE_DAYS * 864e5)) }, "subscription.updated", at);
  }

  /** A past-due subscription charged again (a new card): paid, it is active again for the same period. */
  private async retry(sub: Sub, card: Card, now: Date): Promise<void> {
    const tx = await this.charge(sub, card, sub.price, "subscription", `${planName(sub.plan)} (${sub.cycle === "year" ? "yearly" : "monthly"})`, now);
    if (tx.status === "paid") await this.save({ ...sub, status: "active", dunningUntil: null }, "subscription.updated", now);
  }

  private async charge(sub: Sub, card: Card | null, amount: number, kind: TxSnapshot["kind"], description: string, at: Date): Promise<TxSnapshot> {
    const tx: TxSnapshot = { id: `txn_${randomUUID()}`, subscriptionId: sub.id, customerId: sub.customerId, amount, currency: sub.currency, kind, status: card?.behavior === "ok" ? "paid" : "failed", at: iso(at), description, custom: sub.custom };
    await this.put(tx.id, "transaction", tx);
    await this.emit({ id: `evt_${randomUUID()}`, type: tx.status === "paid" ? "payment.succeeded" : "payment.failed", at: tx.at, transaction: tx });
    return tx;
  }

  private async save(sub: Sub, type: "subscription.updated" | "subscription.canceled", at: Date): Promise<Sub> {
    await this.put(sub.id, "subscription", sub);
    const cus = await this.get<Customer>(sub.customerId);
    await this.emit({ id: `evt_${randomUUID()}`, type, at: iso(at), subscription: pub(sub), card: cus?.card ? snap(cus.card) : null, email: cus?.email ?? "" });
    return sub;
  }

  private async sub(id: string): Promise<Sub> {
    const sub = await this.get<Sub>(id);
    if (!sub) throw new FakeProviderError("not_found", "That subscription doesn't exist at the payment provider.");
    return sub;
  }

  private async cardOf(customerId: string): Promise<Card | null> {
    return (await this.get<Customer>(customerId))?.card ?? null;
  }

  /** Development only (the Billing page's test tools): moves every date of a workspace's subscriptions back by `ms`, as
   *  if that much time had passed for it alone. The next `tick` then charges, renews or ends what is due. */
  async shift(workspaceId: string, ms: number): Promise<void> {
    const back = (v: string | null) => (v ? iso(new Date(new Date(v).getTime() - ms)) : v);
    for (const sub of await this.sys((s) => billingRepo.fakeList<Sub>(s, "subscription"))) {
      if (sub.custom.workspaceId !== workspaceId || sub.status === "canceled") continue;
      await this.put(sub.id, "subscription", { ...sub, trialStart: back(sub.trialStart), trialEnd: back(sub.trialEnd), periodStart: back(sub.periodStart)!, periodEnd: back(sub.periodEnd)!, cancelAt: back(sub.cancelAt), dunningUntil: back(sub.dunningUntil) });
    }
  }

  /** Tests: the price a plan would have (only for the fake's own descriptions). */
  static price(p: { month: number; year: number }, cycle: Cycle) {
    return priceOf(p, cycle);
  }
}

const NAMES: Record<string, string> = { starter: "Starter", growth: "Growth", agency: "Agency" };
const planName = (id: string) => NAMES[id] ?? id;
const snap = (c: Card): CardSnapshot => ({ brand: c.brand, last4: c.last4, exp: c.exp, fingerprint: c.fingerprint });
function pub(sub: Sub): SubSnapshot {
  const { dunningUntil: _d, ...rest } = sub;
  return rest;
}
