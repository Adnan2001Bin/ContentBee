/* (B11a) The mock's billing: the same functions as the real API (api.billing), on the demo's data. The demo workspace
   is on Growth, paid monthly; an account with client workspaces counts as Agency (workspaceLimit). Sign-up in the demo
   goes through the plan page and the test checkout like the real app: a test card starts the free trial. Nothing is
   charged anywhere: the "fake provider" here is a few lines of state. (AD2) The demo keeps the price it signed up with
   when staff change a plan's price, and `demoBilling` is how the demo's admin area sees and changes it. */
import type { z } from "zod";
import { BRAND } from "@contentbee/shared/brand";
import type { BillingViewSchema, FakeSessionSchema } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { addDays } from "@contentbee/shared/rules/region";
import {
  billingDay, cardBrand, effectiveGates, effectiveLimits, fakeCardBehavior, isUpgrade, postAllowance, priceOf, READ_ONLY_DAYS, SUPPORT_LABEL, supportText, trialRefusedText, type AccessState, type Cycle, type Gate, type SubStatus,
} from "@contentbee/shared/rules/billing";
import { formatMoney } from "@contentbee/shared/rules/format";
import { fillRegistryText } from "@contentbee/shared/rules/registry-text";
import { captionCodes } from "@contentbee/shared/rules/system-settings";
import type { Plan, PlanId, WorkspaceAccess } from "@contentbee/shared/types";
import type { MockBilling } from "../admin";
import { addAudit, addNotification, getDb, me, nowWall, toInstant } from "../state";
import { mockSettings } from "../system";
import { ApiError, authWrite, read, write } from "./core";

type View = z.infer<typeof BillingViewSchema>;
type Session = z.infer<typeof FakeSessionSchema>;

/** The mock subscription (kept in the mock db next to `billing`). */
export type MockSub = {
  state: Exclude<AccessState, "unbilled">;
  trialEndsOn: string | null;
  trialUsed: boolean;
  /** The plan picked at checkout or by a change (null: the demo's own, below). */
  plan: PlanId | null;
  /** (AD2) What this customer pays per period: the price when they signed up or last changed plan (null: the standard
   *  plan data, the demo's own start). */
  price: number | null;
  /** Top-up posts left (carried over). */
  topup: number;
  /** (AD2) Posts support gave and packs bought, newest first (the admin's billing page). */
  credits: { at: number; delta: number; reason: "topup" | "adjust" }[];
  pending: { plan: PlanId; cycle: Cycle; price: number } | null;
  sessions: Record<string, { kind: "subscribe" | "card"; plan: PlanId | null; cycle: Cycle; trial: boolean; status: "open" | "paid"; returnUrl: string; cancelUrl: string }>;
};

const today = () => nowWall().slice(0, 10);

export function mockSub(): MockSub {
  const db = getDb();
  db.sub ??= { state: "active", plan: null, price: null, trialEndsOn: null, trialUsed: true, topup: 0, credits: [], pending: null, sessions: {} };
  return db.sub;
}

/** (AD2) The free trial as staff set it. */
const trialNow = () => mockSettings().trial;

/** The plans with their feature lines filled in (platform names, caption languages on offer). */
export const plansView = (): Plan[] => {
  const codes = captionCodes(mockSettings());
  return getDb().plans.map((p) => ({ ...p, features: p.features.map((f) => fillRegistryText(f, codes)) }));
};

/** The plan picked (checkout or a change); the demo's own: an account with client workspaces is billed as Agency (as the
 *  mock's workspace limit already counts it). */
export function demoPlanId(): PlanId {
  const db = getDb();
  return mockSub().plan ?? (db.clients.length > 1 ? "agency" : db.workspace.plan);
}
const planId = demoPlanId;

/** What this customer pays per month or year. */
function ownPrice(): number {
  const s = mockSub();
  return s.price ?? priceOf(F.plans.find((p) => p.id === planId()) ?? F.plans[0], getDb().billing.cycle ?? "month");
}

export function accessView(): WorkspaceAccess {
  const s = mockSub();
  const plans = getDb().plans;
  const trialing = s.state === "trialing";
  const own = plans.find((p) => p.id === planId())?.gates ?? [];
  const growth = plans.find((p) => p.id === trialNow().featuresOf)?.gates ?? [];
  const gates = effectiveGates(own as Gate[], trialing, growth as Gate[]);
  const left = s.trialEndsOn ? Math.max(0, Math.round((Date.parse(`${s.trialEndsOn}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 864e5)) : null;
  return { state: s.state, gates, trialEndsOn: trialing ? s.trialEndsOn : null, trialDaysLeft: trialing ? left : null, readOnly: s.state === "read_only" || s.state === "checkout" };
}

function postsUsed(): number {
  return getDb().usage.find((u) => u.key === "Posts")?.used ?? 0;
}

function view(): View {
  const db = getDb();
  const s = mockSub();
  const plans = plansView();
  const cur = plans.find((p) => p.id === planId()) ?? plans[0];
  const cycle = db.billing.cycle ?? "month";
  const trialing = s.state === "trialing";
  const t = trialNow();
  const limits = effectiveLimits(cur, trialing, t);
  const a = postAllowance(postsUsed(), limits.posts, s.topup);
  const renews = db.billing.renewsOn ?? addDays(today(), 30);
  const price = s.state === "checkout" ? priceOf(cur, cycle) : ownPrice();
  const site = db.workspace.website?.replace(/^https?:\/\/(www\.)?/, "").split("/")[0];
  const seats = { key: "Team seats", used: db.members.length, of: limits.seats };
  const ws = db.clients.length > 1 ? [{ key: "Workspaces", used: db.clients.length, of: limits.workspaces }] : [];
  const left = s.trialEndsOn ? Math.max(0, Math.round((Date.parse(`${s.trialEndsOn}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 864e5)) : 0;
  return {
    billing: { ...db.billing, method: db.billing.method ? { kind: "card", label: db.billing.method.label, exp: db.billing.method.exp } : null, cycle, renewsOn: renews, email: db.billing.email ?? `billing@${site || "example.com"}`, cancelAt: db.billing.cancelAt ?? null },
    plans,
    usage: [{ key: "Posts", used: a.used, of: a.plan + a.topup }, seats, ...ws],
    invoices: db.invoices,
    currentPlan: cur.id,
    price,
    trialEndsOn: trialing ? s.trialEndsOn : null,
    workspaces: Math.max(1, db.clients.length),
    state: s.state,
    trial: trialing && s.trialEndsOn ? { endsOn: s.trialEndsOn, daysLeft: left, chargeOn: s.trialEndsOn, chargeAmount: price, posts: { used: a.used, of: t.posts }, researchRuns: { used: 0, of: t.researchRuns }, weekPlans: { used: 0, of: t.weekPlans } } : null,
    posts: { used: a.used, plan: a.plan, topup: a.topup, fromTopup: a.fromTopup, left: a.left, level: a.level },
    period: s.state === "checkout" ? null : { start: addDays(renews, -30), end: renews },
    nextCharge: s.state === "checkout" || s.state === "read_only" || db.billing.cancelAt ? null : trialing && s.trialEndsOn ? { on: s.trialEndsOn, amount: price } : { on: renews, amount: s.pending ? s.pending.price : price },
    pendingPlan: s.pending ? { plan: s.pending.plan, cycle: s.pending.cycle, on: renews } : null,
    graceUntil: s.state === "past_due" ? addDays(today(), 7) : null,
    // read-only for READ_ONLY_DAYS from the end of access (the cancel's end), like the real API
    readOnlyUntil: s.state === "read_only" ? addDays(db.billing.cancelAt ?? today(), READ_ONLY_DAYS) : null,
    trialAvailable: !s.trialUsed,
    trialRefused: s.trialUsed ? "user" : null,
    topups: F.topups.map((t) => ({ ...t })),
  };
}

const live = () => {
  const s = mockSub();
  if (s.state === "checkout" || s.state === "read_only") throw new ApiError("There's no active plan yet. Start one on the Billing page.", "conflict");
  return s;
};

function invoice(amount: number, kind: "subscription" | "proration" | "topup", description: string) {
  const db = getDb();
  const d = today();
  db.invoices.unshift({ id: `INV-${d.replace(/-/g, "")}-${db.invoices.length + 1}`, date: d, amount, status: "paid", kind, description });
}

export const billingMockApi = {
  /** The scenario panel's "Empty": a new trial (9 days left), no invoices yet. */
  get: () =>
    read("page", view, (): View => {
      const v = view();
      const endsOn = addDays(today(), 9);
      const t = trialNow();
      return {
        ...v, state: "trialing", trialEndsOn: endsOn, invoices: [], nextCharge: { on: endsOn, amount: v.price },
        trial: { endsOn, daysLeft: 9, chargeOn: endsOn, chargeAmount: v.price, posts: { used: 0, of: t.posts }, researchRuns: { used: 0, of: t.researchRuns }, weekPlans: { used: 0, of: t.weekPlans } },
      };
    }),

  /** The plan page at sign-up (and resubscribing): the test checkout page. */
  checkout: (input: { plan: PlanId; cycle?: Cycle; trial?: boolean }) =>
    authWrite(() => {
      const s = mockSub();
      if (s.state !== "checkout" && s.state !== "read_only") throw new ApiError("You already have a plan. Change it on the Billing page.", "conflict");
      const trial = input.trial ?? true;
      if (trial && s.trialUsed) throw new ApiError(trialRefusedText("user"), "conflict", { trial: "user" });
      const id = `mock-${Date.now().toString(36)}`;
      const setup = s.state === "checkout";
      s.sessions[id] = { kind: "subscribe", plan: input.plan, cycle: input.cycle ?? "month", trial, status: "open", returnUrl: setup ? "/onboarding?checkout=done" : "/app/billing?checkout=done", cancelUrl: setup ? "/start?checkout=cancelled" : "/app/billing" };
      return { url: `/checkout/fake?session=${id}` };
    }),

  changePlan: (plan: PlanId, cycle: Cycle) =>
    write(() => {
      const db = getDb();
      const s = live();
      const plans = plansView();
      const p = plans.find((x) => x.id === plan);
      if (!p) throw new ApiError("That plan isn't available.", "invalid");
      const cur = plans.find((x) => x.id === planId())!;
      const curCycle = db.billing.cycle ?? "month";
      if (p.id === cur.id && curCycle === cycle && !s.pending) throw new ApiError("You're already on this plan.", "conflict");
      const seats = effectiveLimits(p, s.state === "trialing", trialNow()).seats;
      if (db.members.length > seats) throw new ApiError(`${p.name} has ${seats} seats and your team has ${db.members.length}. Remove someone first.`, "conflict");
      const up = s.state === "trialing" || isUpgrade(cur, curCycle, p, cycle);
      if (!up) {
        // (AD2) back to what they have: the scheduled change is dropped and the price they pay stays
        s.pending = p.id === cur.id && cycle === curCycle ? null : { plan: p.id, cycle, price: priceOf(p, cycle) };
        addAudit(me().name, "web", `Asked to move to ${p.name} at the end of this period`);
        return { plan: p.name, charged: 0, starts: db.billing.renewsOn ?? addDays(today(), 30) };
      }
      // the difference for the rest of the period (about half of it in the demo); nothing during the trial
      const charged = s.state === "trialing" ? 0 : cycle !== curCycle ? priceOf(p, cycle) : Math.max(0, Math.round((priceOf(p, cycle) - ownPrice()) * 50) / 100);
      if (charged > 0) invoice(charged, "proration", `Upgrade to ${p.name}`);
      db.workspace.plan = p.id;
      s.plan = p.id;
      s.price = priceOf(p, cycle);
      db.billing.cycle = cycle;
      db.billing.cancelAt = null;
      s.pending = null;
      addAudit(me().name, "web", `Changed the plan to ${p.name}, paid ${cycle === "year" ? "yearly" : "monthly"}`);
      return { plan: p.name, charged, starts: "now" as const };
    }),

  /** Cancel at the end of the trial or the period (`undo`: keep the plan). */
  cancel: (undo = false) =>
    write(() => {
      const db = getDb();
      const s = live();
      if (undo && !db.billing.cancelAt) throw new ApiError("The plan isn't set to end.", "conflict");
      if (!undo && db.billing.cancelAt) throw new ApiError("The plan is already set to end.", "conflict");
      db.billing.cancelAt = undo ? null : s.state === "trialing" ? s.trialEndsOn : (db.billing.renewsOn ?? addDays(today(), 30));
      addAudit(me().name, "web", undo ? "Kept the plan" : "Cancelled the plan (it ends at the end of the period)");
      return view();
    }),

  /** End the trial now and start paying. */
  startNow: () =>
    write(() => {
      const s = live();
      if (s.state !== "trialing") throw new ApiError("Your plan has already started.", "conflict");
      invoice(ownPrice(), "subscription", plansView().find((p) => p.id === planId())!.name);
      s.state = "active";
      s.trialEndsOn = null;
      getDb().usage = getDb().usage.map((u) => (u.key === "Posts" ? { ...u, used: 0 } : u));
      addAudit(me().name, "web", "Ended the free trial and started the plan");
      return view();
    }),

  setEmail: (email: string) =>
    write(() => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new ApiError("Enter a valid email address.", "invalid");
      getDb().billing.email = email.trim();
      return view();
    }),

  /** The test page where the card is changed. */
  portal: () =>
    write(() => {
      const s = mockSub();
      const id = `mock-card-${Date.now().toString(36)}`;
      s.sessions[id] = { kind: "card", plan: null, cycle: "month", trial: false, status: "open", returnUrl: "/app/billing?card=updated", cancelUrl: "/app/billing" };
      return { url: `/checkout/fake?session=${id}` };
    }),

  /** A top-up pack: posts after the plan's, carried over. */
  topup: (pack: string) =>
    write(() => {
      const p = F.topups.find((t) => t.id === pack);
      if (!p) throw new ApiError("That pack isn't available.", "invalid");
      const s = live();
      s.topup += p.posts;
      s.credits.unshift({ at: getDb().nowMs, delta: p.posts, reason: "topup" });
      invoice(p.price, "topup", `${p.posts} extra posts`);
      addAudit(me().name, "web", `Bought ${p.posts} extra posts`);
      return { posts: p.posts, charged: p.price };
    }),

  /** Development tools (only shown with the real API's test tools; kept for the same function names). */
  devAdvance: (days: number) =>
    write(() => {
      const s = mockSub();
      const db = getDb();
      if (s.trialEndsOn) s.trialEndsOn = addDays(s.trialEndsOn, -Math.round(days));
      if (db.billing.cancelAt) db.billing.cancelAt = addDays(db.billing.cancelAt, -Math.round(days));
      if (s.state === "trialing" && s.trialEndsOn && s.trialEndsOn <= today()) {
        s.state = db.billing.cancelAt ? "read_only" : "active";
        if (s.state === "active") invoice(ownPrice(), "subscription", "Plan");
      }
      return view();
    }),
  devPosts: (count: number) =>
    write(() => {
      const db = getDb();
      db.usage = db.usage.map((u) => (u.key === "Posts" ? { ...u, used: u.used + count } : u));
      return view();
    }),

  /** The test checkout page (no sign-in). */
  fakeSession: (id: string) =>
    authWrite((): Session => {
      const x = mockSub().sessions[id];
      if (!x) throw new ApiError(`This checkout has expired. Start again from ${BRAND.name}.`, "not_found");
      const db = getDb();
      const p = x.plan ? plansView().find((pl) => pl.id === x.plan)! : null;
      const price = p ? priceOf(p, x.cycle) : 0;
      return {
        id, kind: x.kind, status: x.status, plan: p ? { id: p.id, name: p.name, cycle: x.cycle, price } : null, trialDays: x.trial ? trialNow().days : 0, amountToday: x.kind === "card" || x.trial ? 0 : price,
        currency: db.billing.currency, locale: db.billing.locale, email: db.billing.email ?? me().email, savedCard: db.billing.method?.label ?? null, returnUrl: x.returnUrl, cancelUrl: x.cancelUrl,
      };
    }),
  fakePay: (id: string, input: { card?: string; exp?: string; cvc?: string; useSaved?: boolean }) =>
    authWrite(() => {
      const db = getDb();
      const s = mockSub();
      const x = s.sessions[id];
      if (!x) throw new ApiError(`This checkout has expired. Start again from ${BRAND.name}.`, "not_found");
      if (x.status !== "open") throw new ApiError("This checkout is already finished.", "conflict");
      if (!(input.useSaved && db.billing.method)) {
        const n = (input.card ?? "").replace(/[\s-]/g, "");
        const b = fakeCardBehavior(n);
        if (b === "invalid") throw new ApiError("Check the card number.", "invalid");
        if (b === "decline") throw new ApiError("Your card was declined. Try another card.", "invalid");
        if (!/^\d{2}\s*\/\s*\d{2}$/.test(input.exp ?? "")) throw new ApiError("Check the expiry date.", "invalid");
        if (!/^\d{3,4}$/.test(input.cvc ?? "")) throw new ApiError("Check the security code.", "invalid");
        db.billing.method = { kind: "card", label: `${cardBrand(n)} ending ${n.slice(-4)}`, exp: input.exp!.replace(/\s/g, "") };
      }
      x.status = "paid";
      if (x.kind === "subscribe" && x.plan) {
        const p = plansView().find((pl) => pl.id === x.plan)!;
        db.workspace.plan = x.plan;
        s.plan = x.plan;
        s.price = priceOf(p, x.cycle);
        db.billing.cycle = x.cycle;
        db.billing.cancelAt = null;
        if (x.trial) {
          s.state = "trialing";
          s.trialEndsOn = addDays(today(), trialNow().days);
          s.trialUsed = true;
          db.usage = db.usage.map((u) => (u.key === "Posts" ? { ...u, used: 0 } : u));
        } else {
          s.state = "active";
          s.trialEndsOn = null;
          invoice(s.price, "subscription", p.name);
        }
      }
      return { returnUrl: x.returnUrl };
    }),
};

/** The demo's sign-up starts in checkout (the plan page), like a real new owner. */
export function startCheckout() {
  const s = mockSub();
  Object.assign(s, { state: "checkout", plan: null, price: null, trialUsed: false, trialEndsOn: null, topup: 0, credits: [], pending: null });
  // a new owner has no card and no invoices yet (the demo's content stays, to look at)
  const db = getDb();
  db.invoices = [];
  db.billing = { ...db.billing, method: null, cancelAt: null };
}

/* ---------- (AD2) ContentBee support looks at and changes the demo workspace's billing (mocks/api/admin-business.ts) ---------- */

/** A workspace day as an instant (its noon there, so every reader's time zone shows the same day). */
const noon = (day: string | null) => (day ? toInstant(`${day}T12:00`) : null);

/** The demo workspace's billing in the shape the demo's admin area keeps for every workspace. */
export function demoBilling(): MockBilling {
  const db = getDb();
  const s = mockSub();
  const v = view();
  const status: SubStatus = s.state === "checkout" ? "incomplete" : s.state === "read_only" ? "canceled" : s.state;
  const card = db.billing.method;
  return {
    planId: v.currentPlan,
    status,
    cycle: v.billing.cycle,
    price: status === "incomplete" ? null : v.price,
    trialStartedAt: s.state === "trialing" ? noon(addDays(s.trialEndsOn!, -trialNow().days)) : null,
    trialEndsAt: noon(s.trialEndsOn),
    periodStart: noon(v.period?.start ?? null),
    periodEnd: noon(v.period?.end ?? null),
    cancelAt: noon(v.billing.cancelAt),
    graceUntil: noon(v.graceUntil),
    readOnlyUntil: noon(v.readOnlyUntil),
    card: card ? { label: card.label, exp: card.exp } : null,
    email: v.billing.email,
    pending: s.pending ? { planId: s.pending.plan, cycle: s.pending.cycle } : null,
    trialRefused: null,
    credits: s.credits.map((c) => ({ ...c })),
    topup: s.topup,
    postsUsed: v.posts.used,
    invoices: db.invoices.map((i) => ({ number: i.id, date: i.date, amount: i.amount, refunded: i.refunded ?? 0, status: i.status, kind: i.kind ?? "subscription", description: i.description ?? "" })),
  };
}

/** The owner's bell and activity log, in the same words as the real API (which shows a billing notice in the bell like
 *  this too: activity.ts `toNotification`). */
const tell = (text: string) => addNotification("publishing", text);
const note = (what: string) => addAudit(SUPPORT_LABEL, "system", what);
const customerDay = (day: string) => billingDay(new Date(noon(day)!), getDb().workspace.region, new Date(getDb().nowMs));

/** What a support action changes here (whether it is allowed was checked before, rules/support-billing.ts). */
export const demoSupport = {
  extendTrial(days: number) {
    const db = getDb();
    const s = mockSub();
    s.trialEndsOn = addDays(s.trialEndsOn!, days);
    if (db.billing.cancelAt) db.billing.cancelAt = s.trialEndsOn;
    note(`Extended the free trial: it now ends on ${customerDay(s.trialEndsOn)}`);
    tell(supportText.trialExtended(customerDay(s.trialEndsOn)));
  },
  cancel() {
    const db = getDb();
    const s = mockSub();
    const end = (s.state === "trialing" ? s.trialEndsOn : db.billing.renewsOn) ?? addDays(today(), 30);
    db.billing.cancelAt = end;
    note("Cancelled the plan (it ends at the end of the period)");
    tell(supportText.canceled(customerDay(end)));
  },
  resume() {
    getDb().billing.cancelAt = null;
    note("Kept the plan");
    tell(supportText.resumed(plansView().find((p) => p.id === planId())!.name));
  },
  refund(number: string, amount: number) {
    const db = getDb();
    const inv = db.invoices.find((i) => i.id === number)!;
    inv.refunded = Math.round(((inv.refunded ?? 0) + amount) * 100) / 100;
    const money = (n: number) => formatMoney(n, db.billing);
    const of = amount < inv.amount ? money(inv.amount) : null;
    note(`Refunded ${money(amount)}${of ? ` of ${of}` : ""}${inv.description ? ` (${inv.description})` : ""}`);
    tell(supportText.refunded(money(amount), of));
  },
  grant(posts: number) {
    const s = mockSub();
    s.topup += posts;
    s.credits.unshift({ at: getDb().nowMs, delta: posts, reason: "adjust" });
    note(`Added ${posts} extra post${posts === 1 ? "" : "s"}`);
    tell(supportText.credits(posts));
  },
};
