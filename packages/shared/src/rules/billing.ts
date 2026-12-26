/* Billing rules (B11a, specs/backend/api.md §2.10): plan gates, the free trial, post allowances with top-up packs,
   pro-rata upgrades, the 80% / 100% notices and the trial reminders. Pure code: the API, the worker, the mock and
   the web all read the same rules. Prices and amounts are in the billing currency (never a hard-coded one). */
import type { PlanId } from "../types";
import { BRAND } from "../brand";

/** Features that depend on the plan (DECISIONS 2026-12-24 "Plan cards updated"). Each plan lists its gates in the plan
 *  data (fixtures/billing.ts `gates`, seeded into `plans.gates`): never matched from the feature texts. */
export const GATES = ["autopilot", "campaigns", "trend_check", "insights", "playbook", "learning_report", "clients"] as const;
export type Gate = (typeof GATES)[number];

export const GATE_LABELS: Record<Gate, string> = {
  autopilot: "Autopilot",
  campaigns: "Campaigns",
  trend_check: "The trend check",
  insights: "Page insights and online hours",
  playbook: "The reach playbook and A/B test",
  learning_report: "The weekly learning report",
  clients: "Client workspaces",
};

/** The free trial's settings: one trial for every plan. */
export type TrialSettings = {
  days: number;
  /** The plan whose features are on during any trial. */
  featuresOf: PlanId;
  posts: number;
  workspaces: number;
  seats: number;
  researchRuns: number;
  weekPlans: number;
  /** Hidden: never shown as a limit, only enforced by the AI meter. */
  aiCapUsd: number;
  /** Reminders before the first charge, in days (the longer one first). */
  remindDays: readonly number[];
};
/** The free trial (owner 2026-12-24): 14 days of Growth (or the plan picked) with smaller limits and a hidden AI cap.
 *  (AD2) These are the code defaults: staff change them on the admin Plans page (`admin_settings` "trial", read through
 *  rules/system-settings.ts), so ask for the settings in force instead of this constant wherever there is a database. */
export const TRIAL: TrialSettings = {
  days: 14,
  featuresOf: "growth",
  posts: 15,
  workspaces: 1,
  seats: 2,
  researchRuns: 2,
  weekPlans: 2,
  aiCapUsd: 2,
  remindDays: [3, 1],
};
/** What customers are told about the trial (never the hidden AI cap). */
export type TrialOffer = Pick<TrialSettings, "days" | "posts" | "workspaces" | "seats" | "researchRuns" | "weekPlans"> & { remindDays: number[] };
export const trialOffer = (t: TrialSettings = TRIAL): TrialOffer => ({ days: t.days, posts: t.posts, workspaces: t.workspaces, seats: t.seats, researchRuns: t.researchRuns, weekPlans: t.weekPlans, remindDays: [...t.remindDays] });

/** After a failed charge: days to fix the card before the workspace becomes read-only. */
export const GRACE_DAYS = 7;
/** A cancelled or unpaid workspace stays readable (and exportable) this long. */
export const READ_ONLY_DAYS = 30;
/** (B11a fix 4) The day a read-only workspace's 30 days end: always counted from the end of access (the trial's or
 *  period's end for a cancel, the grace's end for an unpaid plan), never from when the sweep noticed it. */
export function readOnlyEnd(endedAt: Date): Date {
  return new Date(endedAt.getTime() + READ_ONLY_DAYS * 864e5);
}
/** When access ended: the planned end (`cancelAt`, or the grace's end for an unpaid plan) when it has passed, else now. */
export function accessEnd(o: { status: string; cancelAt: Date | null; graceUntil: Date | null }, now: Date): Date {
  const planned = o.status === "past_due" ? (o.graceUntil ?? o.cancelAt) : (o.cancelAt ?? o.graceUntil);
  return planned && planned.getTime() < now.getTime() ? planned : now;
}

/** Usage notices for plan limits (posts), once per period and level. */
export const USAGE_LEVELS = [80, 100] as const;
export type UsageLevel = (typeof USAGE_LEVELS)[number];

/** Subscription states on our side. `incomplete`: signed up, no card yet. */
export const SUB_STATUSES = ["incomplete", "trialing", "active", "past_due", "canceled"] as const;
export type SubStatus = (typeof SUB_STATUSES)[number];

/** What the workspace may do, from its subscription (the API checks it on every write; the web shows it).
 *  `unbilled`: no subscription row (workspaces made before B11a, by the test builders or by the seed): no limits. */
export type AccessState = "unbilled" | "checkout" | "trialing" | "active" | "past_due" | "read_only";

export type PlanLimits = { posts: number; workspaces: number; seats: number };
export type PlanLike = PlanLimits & { id: PlanId; gates: readonly Gate[] };

/** The limits that apply: the plan's own, or the trial's (smaller) during a trial. `trial`: the trial settings in force. */
export function effectiveLimits(plan: PlanLimits, trialing: boolean, trial: TrialSettings = TRIAL): PlanLimits & { researchRuns: number | null; weekPlans: number | null } {
  if (!trialing) return { posts: plan.posts, workspaces: plan.workspaces, seats: plan.seats, researchRuns: null, weekPlans: null };
  return { posts: trial.posts, workspaces: trial.workspaces, seats: trial.seats, researchRuns: trial.researchRuns, weekPlans: trial.weekPlans };
}

/** The gates that are on: the plan's, and during a trial every Growth feature too. */
export function effectiveGates(planGates: readonly Gate[], trialing: boolean, trialGates: readonly Gate[] = []): Gate[] {
  const on = new Set<Gate>(planGates);
  if (trialing) for (const g of trialGates) on.add(g);
  return GATES.filter((g) => on.has(g));
}

/** The cheapest plan (catalogue order) that has a gate: the upgrade link names it. */
export function lowestPlanWith<P extends { id: PlanId; gates: readonly Gate[] }>(plans: readonly P[], gate: Gate): P | null {
  return plans.find((p) => p.gates.includes(gate)) ?? null;
}

/* ---------- posts: plan credits first, then top-ups ---------- */

export type PostAllowance = {
  used: number;
  /** Posts in the plan (or the trial) for this period. */
  plan: number;
  /** Top-up posts still available (carried over from earlier periods, before this period's use). */
  topup: number;
  /** Posts that came out of the top-ups this period. */
  fromTopup: number;
  left: number;
  /** 80 / 100 when the plan's posts (plus top-ups) are nearly or fully used. */
  level: UsageLevel | null;
};

/** Plan credits are used first; top-ups only once the plan's posts are gone (DECISIONS 2026-12-15). */
export function postAllowance(used: number, planPosts: number, topupBalance: number): PostAllowance {
  const u = Math.max(0, used);
  const topup = Math.max(0, topupBalance);
  const fromTopup = Math.min(topup, Math.max(0, u - planPosts));
  const total = planPosts + topup;
  const left = Math.max(0, total - u);
  return { used: u, plan: planPosts, topup, fromTopup, left, level: usageLevel(u, total) };
}

export function usageLevel(used: number, of: number): UsageLevel | null {
  if (of <= 0) return 100;
  const pct = (used / of) * 100;
  if (pct >= 100) return 100;
  if (pct >= 80) return 80;
  return null;
}

/** What a finished period took from the top-ups: unused top-ups carry over, used ones are written off. */
export function topupsUsed(usedInPeriod: number, planPosts: number, balance: number): number {
  return Math.min(Math.max(0, balance), Math.max(0, usedInPeriod - planPosts));
}

/* ---------- money ---------- */

const round2 = (n: number) => Math.round(n * 100) / 100;

/** An upgrade starts now: the difference for the rest of the period (never negative; a downgrade waits for the period
 *  end). Fractions by time left in the period. */
export function prorate(oldPrice: number, newPrice: number, periodStart: Date, periodEnd: Date, now: Date): number {
  const total = periodEnd.getTime() - periodStart.getTime();
  if (total <= 0 || newPrice <= oldPrice) return 0;
  const left = Math.min(1, Math.max(0, (periodEnd.getTime() - now.getTime()) / total));
  return round2((newPrice - oldPrice) * left);
}

export type Cycle = "month" | "year";
export const priceOf = (p: { month: number; year: number }, cycle: Cycle) => (cycle === "year" ? p.year : p.month);
/** What paying yearly saves on a plan, in words: "2 months free" for whole months, "save 12%" otherwise, null when it
 *  saves nothing. Read from the prices, so a price edit (AD2) never leaves a wrong claim on the pricing page. */
export function yearlyLabel(p: { month: number; year: number }): string | null {
  if (p.month <= 0) return null;
  const free = 12 - p.year / p.month;
  const whole = Math.round(free);
  if (whole >= 1 && Math.abs(free - whole) < 0.05) return `${whole} month${whole === 1 ? "" : "s"} free`;
  const pct = Math.round((free / 12) * 100);
  return pct >= 1 ? `save ${pct}%` : null;
}
/** The same line for every plan (the Monthly/Yearly switch): theirs when they all offer the same, "save up to 20%" when
 *  they differ, null when no plan is cheaper yearly. */
export function yearlyOffer(plans: readonly { month: number; year: number }[]): string | null {
  const labels = plans.map(yearlyLabel).filter((l): l is string => l !== null);
  if (!labels.length) return null;
  if (labels.length === plans.length && new Set(labels).size === 1) return labels[0];
  const best = Math.max(...plans.map((p) => (p.month > 0 ? 1 - p.year / (p.month * 12) : 0)));
  return `save up to ${Math.round(best * 100)}%`;
}

/** A date `months` later on the same day of the month (the month's last day when it is shorter), same time of day (UTC). */
export function addMonths(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
}

/** (B11a fix 3) When an active plan renews next: the period's end, or, when that has passed (the provider's renewal
 *  not seen yet, an older row), rolled on by whole billing cycles from it; with no period, one cycle from now. */
export function nextRenewal(periodEnd: Date | null, cycle: Cycle, now: Date): Date {
  const step = cycle === "year" ? 12 : 1;
  if (!periodEnd) return addMonths(now, step);
  let end = periodEnd;
  for (let i = 1; end.getTime() <= now.getTime() && i < 1200; i++) end = addMonths(periodEnd, step * i);
  return end;
}

/** Is moving from one plan/cycle to another an upgrade (starts now, pro-rata) or a downgrade (starts at the period end)? */
export function isUpgrade(from: { month: number; year: number }, fromCycle: Cycle, to: { month: number; year: number }, toCycle: Cycle): boolean {
  // a bigger plan starts now; the same plan moves to yearly now (the unused month is credited); anything else waits
  if (to.month !== from.month) return to.month > from.month;
  return toCycle === "year" && fromCycle === "month";
}

/** Whole days left until `end` (a part day counts as a day; never negative). */
export function daysLeft(end: Date, now: Date): number {
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 864e5));
}

/* ---------- texts (English; the billing pages follow the app's language when it has more) ---------- */

export type Money = (amount: number) => string;
export type Day = (d: Date) => string;

export function usageNoticeText(level: UsageLevel, used: number, of: number, resetsOn: string): string {
  if (level === 100) return `You've used all ${of} posts for this period. Upgrade, add a top-up pack, or wait until ${resetsOn}. Approved posts still go out.`;
  return `You've used ${used} of ${of} posts for this period (80%). It resets on ${resetsOn}.`;
}

/** The 402 answer when a new post would go over the limit: the three choices. */
export function postLimitText(of: number, resetsOn: string, trialing: boolean): string {
  if (trialing) return `Your free trial includes ${of} posts, and they're used. Start your plan now or add a top-up pack. Approved posts still go out.`;
  return `All ${of} posts for this period are used. Upgrade your plan, buy a top-up pack, or wait until ${resetsOn}. Approved posts still go out.`;
}

export function trialRunsText(kind: "research" | "week", of: number): string {
  const [one, many, more] = kind === "research" ? ["research run", "research runs", "run more"] : ["week plan", "week plans", "plan more weeks"];
  if (of <= 0) return `The free trial doesn't include ${many}. Start your plan now to ${more}.`;
  return of === 1 ? `The free trial includes 1 ${one}, and it's used. Start your plan now to ${more}.` : `The free trial includes ${of} ${many}, and they're used. Start your plan now to ${more}.`;
}

export function gateText(gate: Gate, planName: string | null): string {
  return `${GATE_LABELS[gate]} ${gate === "clients" ? "are" : "is"} part of ${planName ?? "a bigger plan"}. Upgrade to use ${gate === "clients" ? "them" : "it"}.`;
}

export const READ_ONLY_TEXT = "This workspace is read-only: you can look and export, but nothing is planned, written or published. Resubscribe to bring everything back.";
/** (No number of days: staff can change the trial's length, AD2.) */
export const CHECKOUT_TEXT = "Add a card to start your free trial. Nothing is charged until it ends.";

/** Trial reminders (3 days and 1 day before the first charge, by default). */
export function reminderText(days: number, o: { plan: string; amount: string; on: string }): string {
  const when = days <= 1 ? "tomorrow" : `in ${days} days`;
  return `Your free trial ends ${when}. On ${o.on} we'll charge ${o.amount} for ${o.plan}. Nothing to do if you want to keep it; cancel in Billing in one click if you don't.`;
}

export function paymentFailedText(o: { amount: string; until: string }): string {
  return `We couldn't charge ${o.amount}. Update your card by ${o.until} to keep posting; after that the workspace becomes read-only.`;
}

export function readOnlyNoticeText(until: string): string {
  return `Your plan has ended, so this workspace is read-only until ${until}. Export what you need or resubscribe to bring everything back.`;
}

/** (AD2) What the owners are told after ContentBee support changed their billing (the bell, Telegram, email). */
export const SUPPORT_LABEL = BRAND.support;
export const supportText = {
  trialExtended: (on: string) => `${BRAND.support} extended your free trial. It now ends on ${on}; nothing is charged before then.`,
  canceled: (on: string) => `${BRAND.support} cancelled your plan as asked. You can use everything until ${on}.`,
  resumed: (plan: string) => `${BRAND.support} kept your plan: ${plan} continues.`,
  refunded: (amount: string, of: string | null) => `We refunded ${amount}${of ? ` of ${of}` : ""} to your card. It can take a few days to show on your statement.`,
  credits: (n: number) => `${BRAND.support} added ${n} extra post${n === 1 ? "" : "s"} to your workspace. They're used after your plan's posts and carry over.`,
};

/** Why a second trial is refused (one per card, per account and per Facebook Page). */
export function trialRefusedText(kind: "card" | "user" | "page"): string {
  const what = kind === "card" ? "This card" : kind === "user" ? "Your account" : "One of your connected accounts";
  return `${what} already had a free trial. You can still subscribe now, without a trial.`;
}

/* ---------- the fake payment provider's test cards (development and tests only) ---------- */

export const FAKE_TEST_CARDS = [
  { number: "4242424242424242", behavior: "ok", label: "Pays every time" },
  { number: "4000000000000002", behavior: "decline", label: "Declined at checkout" },
  { number: "4000000000000341", behavior: "fail_later", label: "Accepted, but later charges fail" },
  { number: "5555555555554444", behavior: "ok", label: "Pays every time (a second card)" },
] as const;
export type FakeCardBehavior = (typeof FAKE_TEST_CARDS)[number]["behavior"];

/** The test card's behaviour (unknown numbers that pass the Luhn check pay; others are refused as invalid). */
export function fakeCardBehavior(number: string): FakeCardBehavior | "invalid" {
  const n = number.replace(/[\s-]/g, "");
  const known = FAKE_TEST_CARDS.find((c) => c.number === n);
  if (known) return known.behavior;
  return /^\d{12,19}$/.test(n) && luhn(n) ? "ok" : "invalid";
}

export function luhn(n: string): boolean {
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export function cardBrand(number: string): string {
  const n = number.replace(/\D/g, "");
  if (/^4/.test(n)) return "Visa";
  if (/^(5[1-5]|2[2-7])/.test(n)) return "Mastercard";
  if (/^3[47]/.test(n)) return "Amex";
  return "Card";
}

/** A billing date in the workspace's language and time zone ("6 May"; with the year when it isn't this year's). */
export function billingDay(d: Date, region: { locale: string; timezone: string }, now: Date = new Date()): string {
  const year = new Intl.DateTimeFormat("en", { year: "numeric", timeZone: region.timezone });
  const sameYear = year.format(d) === year.format(now);
  return new Intl.DateTimeFormat(region.locale, { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }), timeZone: region.timezone }).format(d);
}
