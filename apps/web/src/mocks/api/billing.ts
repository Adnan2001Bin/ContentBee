/* (B11a) The mock's billing: the same functions as the real API (api.billing), on the demo's data. The demo workspace
   is on Growth, paid monthly; an account with client workspaces counts as Agency (workspaceLimit). Sign-up in the demo
   goes through the plan page and the test checkout like the real app: a test card starts the 14-day trial. Nothing is
   charged anywhere: the "fake provider" here is a few lines of state. */
import type { z } from "zod";
import type { BillingViewSchema, FakeSessionSchema } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { addDays } from "@contentbee/shared/rules/region";
import {
  cardBrand, effectiveGates, effectiveLimits, fakeCardBehavior, isUpgrade, postAllowance, priceOf, READ_ONLY_DAYS, TRIAL, trialRefusedText, type AccessState, type Cycle, type Gate,
} from "@contentbee/shared/rules/billing";
import { fillRegistryText } from "@contentbee/shared/rules/registry-text";
import type { Plan, PlanId, WorkspaceAccess } from "@contentbee/shared/types";
import { addAudit, getDb, me, nowWall } from "../state";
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
  /** Top-up posts left (carried over). */
  topup: number;
  pending: { plan: PlanId; cycle: Cycle } | null;
  sessions: Record<string, { kind: "subscribe" | "card"; plan: PlanId | null; cycle: Cycle; trial: boolean; status: "open" | "paid"; returnUrl: string; cancelUrl: string }>;
};

const today = () => nowWall().slice(0, 10);

export function mockSub(): MockSub {
  const db = getDb();
  db.sub ??= { state: "active", plan: null, trialEndsOn: null, trialUsed: true, topup: 0, pending: null, sessions: {} };
  return db.sub;
}

const plansView = (): Plan[] => getDb().plans.map((p) => ({ ...p, features: p.features.map(fillRegistryText) }));

/** The plan picked (checkout or a change); the demo's own: an account with client workspaces is billed as Agency (as the
 *  mock's workspace limit already counts it). */
function planId(): PlanId {
  const db = getDb();
  return mockSub().plan ?? (db.clients.length > 1 ? "agency" : db.workspace.plan);
}

export function accessView(): WorkspaceAccess {
  const s = mockSub();
  const plans = getDb().plans;
  const trialing = s.state === "trialing";
  const own = plans.find((p) => p.id === planId())?.gates ?? [];
  const growth = plans.find((p) => p.id === TRIAL.featuresOf)?.gates ?? [];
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
  const limits = effectiveLimits(cur, trialing);
  const a = postAllowance(postsUsed(), limits.posts, s.topup);
  const renews = db.billing.renewsOn ?? addDays(today(), 30);
  const price = priceOf(cur, cycle);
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
    trialEndsOn: trialing ? s.trialEndsOn : null,
    workspaces: Math.max(1, db.clients.length),
    state: s.state,
    trial: trialing && s.trialEndsOn ? { endsOn: s.trialEndsOn, daysLeft: left, chargeOn: s.trialEndsOn, chargeAmount: price, posts: { used: a.used, of: TRIAL.posts }, researchRuns: { used: 0, of: TRIAL.researchRuns }, weekPlans: { used: 0, of: TRIAL.weekPlans } } : null,
    posts: { used: a.used, plan: a.plan, topup: a.topup, fromTopup: a.fromTopup, left: a.left, level: a.level },
    period: s.state === "checkout" ? null : { start: addDays(renews, -30), end: renews },
    nextCharge: s.state === "checkout" || s.state === "read_only" || db.billing.cancelAt ? null : trialing && s.trialEndsOn ? { on: s.trialEndsOn, amount: price } : { on: renews, amount: s.pending ? priceOf(plans.find((p) => p.id === s.pending!.plan)!, s.pending.cycle) : price },
    pendingPlan: s.pending ? { ...s.pending, on: renews } : null,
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
      const cur = v.plans.find((p) => p.id === v.currentPlan)!;
      const endsOn = addDays(today(), 9);
      const price = priceOf(cur, v.billing.cycle);
      return {
        ...v, state: "trialing", trialEndsOn: endsOn, invoices: [], nextCharge: { on: endsOn, amount: price },
        trial: { endsOn, daysLeft: 9, chargeOn: endsOn, chargeAmount: price, posts: { used: 0, of: TRIAL.posts }, researchRuns: { used: 0, of: TRIAL.researchRuns }, weekPlans: { used: 0, of: TRIAL.weekPlans } },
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
      const seats = effectiveLimits(p, s.state === "trialing").seats;
      if (db.members.length > seats) throw new ApiError(`${p.name} has ${seats} seats and your team has ${db.members.length}. Remove someone first.`, "conflict");
      const up = s.state === "trialing" || isUpgrade(cur, curCycle, p, cycle);
      if (!up) {
        s.pending = { plan: p.id, cycle };
        addAudit(me().name, "web", `Asked to move to ${p.name} at the end of this period`);
        return { plan: p.name, charged: 0, starts: db.billing.renewsOn ?? addDays(today(), 30) };
      }
      // the difference for the rest of the period (about half of it in the demo); nothing during the trial
      const charged = s.state === "trialing" ? 0 : cycle !== curCycle ? priceOf(p, cycle) : Math.round((p.month - cur.month) * 50) / 100;
      if (charged > 0) invoice(charged, "proration", `Upgrade to ${p.name}`);
      db.workspace.plan = p.id;
      s.plan = p.id;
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
      const cur = plansView().find((p) => p.id === planId())!;
      invoice(priceOf(cur, getDb().billing.cycle ?? "month"), "subscription", cur.name);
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
        if (s.state === "active") invoice(priceOf(plansView().find((p) => p.id === planId())!, getDb().billing.cycle ?? "month"), "subscription", "Plan");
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
      if (!x) throw new ApiError("This checkout has expired. Start again from ContentBee.", "not_found");
      const db = getDb();
      const p = x.plan ? plansView().find((pl) => pl.id === x.plan)! : null;
      const price = p ? priceOf(p, x.cycle) : 0;
      return {
        id, kind: x.kind, status: x.status, plan: p ? { id: p.id, name: p.name, cycle: x.cycle, price } : null, trialDays: x.trial ? TRIAL.days : 0, amountToday: x.kind === "card" || x.trial ? 0 : price,
        currency: db.billing.currency, locale: db.billing.locale, email: db.billing.email ?? me().email, savedCard: db.billing.method?.label ?? null, returnUrl: x.returnUrl, cancelUrl: x.cancelUrl,
      };
    }),
  fakePay: (id: string, input: { card?: string; exp?: string; cvc?: string; useSaved?: boolean }) =>
    authWrite(() => {
      const db = getDb();
      const s = mockSub();
      const x = s.sessions[id];
      if (!x) throw new ApiError("This checkout has expired. Start again from ContentBee.", "not_found");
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
        db.workspace.plan = x.plan;
        s.plan = x.plan;
        db.billing.cycle = x.cycle;
        db.billing.cancelAt = null;
        if (x.trial) {
          s.state = "trialing";
          s.trialEndsOn = addDays(today(), TRIAL.days);
          s.trialUsed = true;
          db.usage = db.usage.map((u) => (u.key === "Posts" ? { ...u, used: 0 } : u));
        } else {
          s.state = "active";
          s.trialEndsOn = null;
          invoice(priceOf(plansView().find((p) => p.id === x.plan)!, x.cycle), "subscription", plansView().find((p) => p.id === x.plan)!.name);
        }
      }
      return { returnUrl: x.returnUrl };
    }),
};

/** The demo's sign-up starts in checkout (the plan page), like a real new owner. */
export function startCheckout() {
  const s = mockSub();
  Object.assign(s, { state: "checkout", plan: null, trialUsed: false, trialEndsOn: null, topup: 0, pending: null });
  // a new owner has no card and no invoices yet (the demo's content stays, to look at)
  const db = getDb();
  db.invoices = [];
  db.billing = { ...db.billing, method: null, cancelAt: null };
}
