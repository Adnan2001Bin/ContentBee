/* (B11a) Billing in the API: the Billing page's actions (packages/billing does the work), the fake provider's hosted
   checkout, the signed webhook, the plan's limits and gates for the other services, and what the session and the
   workspace view say about access. */
import type { FastifyInstance } from "fastify";
import { BillingError, FakeBillingProvider, FakeProviderError, applyEvent, handleWebhook, type BillingDeps, type BillingProvider } from "@contentbee/billing";
import * as core from "@contentbee/billing";
import { insertIdeas } from "@contentbee/ai";
import { billingRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { billingDay, CHECKOUT_TEXT, daysLeft, gateText, lowestPlanWith, READ_ONLY_TEXT, trialRunsText, type Gate } from "@contentbee/shared/rules/billing";
import { dayKey } from "@contentbee/shared/rules/format";
import type { WorkspaceAccess } from "@contentbee/shared/types";
import * as F from "@contentbee/shared/fixtures";
import { HttpError } from "../errors";
import type { Ctx, WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";

export type ApiBilling = {
  provider: BillingProvider;
  /** A new owner adds a card before onboarding (the trial). Off: sign-up makes no subscription (unbilled, as before). */
  requireCard: boolean;
  /** Development only: the Billing page's test tools. */
  devTools?: boolean;
};

export function billingDeps(d: ServiceDeps): BillingDeps {
  const b = d.billing;
  if (!b) throw new HttpError("not_found", "Billing isn't set up on this server.");
  return {
    db: d.db,
    clock: d.clock,
    provider: b.provider,
    appOrigin: d.appOrigin,
    notifier: d.bot ?? null,
    events: d.engine?.events ?? null,
    mailer: { send: (m) => d.email.send({ to: m.to, subject: m.subject, text: m.text, ...(m.link ? { link: m.link } : {}), ...(m.button ? { button: m.button } : {}), kind: "billing" }) },
    devTools: !!b.devTools,
  };
}

/** Billing errors (and the fake's) → the API's error shape. */
export async function wrap<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof BillingError || e instanceof FakeProviderError) throw new HttpError(e.code, e.message, e instanceof BillingError ? e.fields : undefined);
    throw e;
  }
}

const who = (ctx: WorkspaceCtx): core.Who => ({ workspaceId: ctx.workspaceId, userId: ctx.user.id, email: ctx.user.email, memberId: ctx.member.id, label: ctx.member.label });

/* ---------- the Billing page ---------- */

export async function view(d: ServiceDeps, ctx: WorkspaceCtx) {
  if (!d.billing) return unbilledView(d, ctx);
  return wrap(() => core.view(billingDeps(d), ctx.workspaceId, ctx.user.id));
}

/** Without a provider (tests that don't set one up): the plan, the limits and the usage, nothing to pay. */
async function unbilledView(d: ServiceDeps, ctx: WorkspaceCtx) {
  const fake: BillingProvider = { id: "none", label: "", createCheckout: none, updatePaymentMethod: none, changePlan: none, cancel: none, resume: none, endTrial: none, cancelNow: none, chargeOnce: none, extendTrial: none, refund: none, verify: () => false, parse: () => { throw new HttpError("not_found", "Billing isn't set up on this server."); } };
  return core.view({ db: d.db, clock: d.clock, provider: fake, appOrigin: d.appOrigin }, ctx.workspaceId, ctx.user.id);
}
const none = async (): Promise<never> => {
  throw new HttpError("not_found", "Billing isn't set up on this server.");
};

export const checkout = (d: ServiceDeps, ctx: WorkspaceCtx, input: { plan: string; cycle: "month" | "year"; trial: boolean }) =>
  wrap(() => core.checkout(billingDeps(d), who(ctx), { plan: input.plan as never, cycle: input.cycle, trial: input.trial }));

export const changePlan = (d: ServiceDeps, ctx: WorkspaceCtx, input: { plan: string; cycle: "month" | "year" }) => wrap(() => core.changePlan(billingDeps(d), who(ctx), { plan: input.plan as never, cycle: input.cycle }));

export async function cancel(d: ServiceDeps, ctx: WorkspaceCtx) {
  await wrap(() => core.cancel(billingDeps(d), who(ctx)));
  return view(d, ctx);
}
export async function resume(d: ServiceDeps, ctx: WorkspaceCtx) {
  await wrap(() => core.resume(billingDeps(d), who(ctx)));
  return view(d, ctx);
}
export async function startNow(d: ServiceDeps, ctx: WorkspaceCtx) {
  await wrap(() => core.startNow(billingDeps(d), who(ctx)));
  return view(d, ctx);
}
export async function setEmail(d: ServiceDeps, ctx: WorkspaceCtx, email: string) {
  await wrap(() => core.setEmail(billingDeps(d), who(ctx), email));
  return view(d, ctx);
}
export const portal = (d: ServiceDeps, ctx: WorkspaceCtx) => wrap(() => core.portal(billingDeps(d), who(ctx)));
export const topup = (d: ServiceDeps, ctx: WorkspaceCtx, pack: string) => wrap(() => core.topup(billingDeps(d), who(ctx), pack));

/* ---------- the fake provider's hosted checkout (development and tests) ---------- */

function fake(d: ServiceDeps): FakeBillingProvider {
  const p = d.billing?.provider;
  if (!(p instanceof FakeBillingProvider)) throw new HttpError("not_found", "That no longer exists.");
  return p;
}

export async function fakeSession(d: ServiceDeps, id: string) {
  const s = await fake(d).session(id);
  if (!s) throw new HttpError("not_found", `This checkout has expired. Start again from ${BRAND.name}.`);
  const locale = F.billing.locale;
  return {
    id: s.id,
    kind: s.kind,
    status: s.status,
    plan: s.plan ? { id: s.plan, name: F.plans.find((p) => p.id === s.plan)?.name ?? s.plan, price: s.price, cycle: s.cycle } : null,
    trialDays: s.trialDays,
    amountToday: s.kind === "card" || s.trialDays > 0 ? 0 : s.price,
    currency: s.currency || F.billing.currency,
    locale,
    email: s.email,
    savedCard: s.savedCard,
    returnUrl: s.successUrl,
    cancelUrl: s.cancelUrl,
  };
}

export const fakePay = (d: ServiceDeps, id: string, input: { card?: string; exp?: string; cvc?: string; useSaved?: boolean }) => wrap(() => fake(d).pay(id, input));

/* ---------- development: the Billing page's test tools ---------- */

export async function devAdvance(d: ServiceDeps, ctx: WorkspaceCtx, days: number) {
  await wrap(() => core.devAdvance(billingDeps(d), ctx.workspaceId, days));
  return view(d, ctx);
}

/** Adds simple idea posts (counted like any new post), to reach the 80% and 100% notices quickly. */
export async function devPosts(d: ServiceDeps, ctx: WorkspaceCtx, count: number) {
  if (!d.billing?.devTools) throw new HttpError("not_found", "That no longer exists.");
  const now = d.clock.now();
  await withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const a = await billingRepo.allowance(s);
    if (a.enforce && (a.posts.left <= 0 || a.st.state === "checkout" || a.st.state === "read_only")) throw await limitError(s, a);
    const w = (await workspacesRepo.getCurrent(s))!;
    const tz = w.timezone || "UTC";
    const specs = Array.from({ length: count }, (_, i) => ({ title: `Test post ${i + 1}`, at: instantToWallTime(new Date(now.getTime() + (i + 1) * 3_600_000), tz), productId: null, format: "carousel" as const, pillar: "Test" }));
    const made = await insertIdeas(s, { tz, captionLanguages: (w.captionLanguages as string[] | null) ?? [], now }, specs, ctx.member.id);
    await audit(s, ctx, "billing.test_posts", `Test tools: added ${made.length} test post${made.length === 1 ? "" : "s"}`);
  });
  await usageNotice(d, ctx.workspaceId);
  return view(d, ctx);
}

/* ---------- the webhook ---------- */

export const BILLING_WEBHOOK_PATH = "/v1/webhooks/billing/:provider";

export async function billingWebhookRoutes(app: FastifyInstance, d: ServiceDeps) {
  await app.register(async (scope) => {
    // the signature is over the raw body: read it as a string, parse it after the check
    scope.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, String(body)));
    scope.post(BILLING_WEBHOOK_PATH, { config: { rateLimit: { max: 3000, timeWindow: "1 minute" } } }, async (req) => {
      const provider = d.billing?.provider;
      if (!provider || provider.id !== (req.params as { provider: string }).provider) throw new HttpError("not_found", "Not found.");
      const raw = typeof req.body === "string" ? req.body : "";
      return wrap(() => handleWebhook(billingDeps(d), raw, req.headers));
    });
  });
}

/** The fake provider delivers its events here directly (the same check as the HTTP route). */
export function fakeDeliver(d: ServiceDeps) {
  return async (raw: string, headers: Record<string, string>) => {
    await handleWebhook(billingDeps(d), raw, headers);
  };
}
export { applyEvent };

/* ---------- limits and gates for the other services ---------- */

const fmtDay = async (s: ScopedTx, now: Date) => {
  const w = await workspacesRepo.getCurrent(s);
  const region = { locale: w?.locale || F.billing.locale, timezone: w?.timezone || "UTC" };
  return (x: Date) => billingDay(x, region, now);
};

/** The refusal when no new post may be made (402 plan_limit; the page offers upgrade, a top-up, or the reset date). */
export async function limitError(s: ScopedTx, a: billingRepo.Allowance): Promise<HttpError> {
  if (a.st.state === "checkout") return new HttpError("plan_limit", CHECKOUT_TEXT, { billing: "checkout" });
  if (a.st.state === "read_only") return new HttpError("plan_limit", READ_ONLY_TEXT, { billing: "read_only" });
  return new HttpError("plan_limit", billingRepo.limitText(a, await fmtDay(s, new Date())), { billing: "posts" });
}

/** Before making `n` new posts in this transaction: how many may be made (throws when none may). Count each with
 *  `billingRepo.countPost`. */
export async function takePosts(s: ScopedTx, n: number): Promise<number> {
  const { allowed, a } = await billingRepo.takePosts(s, n);
  if (allowed <= 0 && n > 0) throw await limitError(s, a);
  return allowed;
}

/** Up front (before an AI job that makes posts): refuses when no new post may be made. */
export async function needPosts(d: ServiceDeps, workspaceId: string): Promise<void> {
  await withWorkspace(d.db, workspaceId, async (s) => {
    const a = await billingRepo.allowance(s);
    if (!a.enforce) return;
    if (a.st.state === "checkout" || a.st.state === "read_only" || a.posts.left <= 0) throw await limitError(s, a);
  });
}

/** After new posts: the 80% / 100% notice once (in-app is written by the repo; Telegram here). */
export async function usageNotice(d: ServiceDeps, workspaceId: string): Promise<void> {
  const now = d.clock.now();
  const n = await withWorkspace(d.db, workspaceId, async (s) => billingRepo.postNotice(s, now, await fmtDay(s, now)));
  if (!n) return;
  await d.engine?.events.emit(workspaceId, { type: "notification.created" }).catch(() => {});
  await d.bot?.notify(workspaceId, { kind: "billing", text: n.text, link: "/app/billing", label: n.level === 100 ? "See your choices" : "Open Billing" }).catch(() => {});
}

/** A Growth (or Agency) feature: refused with the upgrade sentence when the plan doesn't have it. */
export async function needGate(s: ScopedTx, gate: Gate): Promise<void> {
  const st = await billingRepo.state(s);
  if (st.gates.includes(gate)) return;
  const plans = (await billingRepo.catalogue(s)).map((r) => ({ id: r.id as "starter", name: r.name, gates: billingRepo.gatesOf(r) }));
  throw new HttpError("plan_limit", gateText(gate, lowestPlanWith(plans, gate)?.name ?? null), { gate });
}

export async function needGateIn(d: ServiceDeps, workspaceId: string, gate: Gate): Promise<void> {
  await withWorkspace(d.db, workspaceId, (s) => needGate(s, gate));
}

/** During the trial: research runs and week plans are limited (the trial's settings say how many). */
export async function needTrialRun(d: ServiceDeps, workspaceId: string, task: "research.run" | "plan.week"): Promise<void> {
  const { left, limits } = await withWorkspace(d.db, workspaceId, async (s) => ({ left: await billingRepo.trialRunsLeft(s, task), limits: (await billingRepo.state(s)).limits }));
  if (left === 0) throw new HttpError("plan_limit", trialRunsText(task === "research.run" ? "research" : "week", (task === "research.run" ? limits.researchRuns : limits.weekPlans) ?? 0), { billing: "trial" });
}

/** What the workspace view says about access (the app's banner, locks and read-only state). */
export async function accessOf(s: ScopedTx, now: Date): Promise<WorkspaceAccess> {
  const st = await billingRepo.state(s);
  const end = st.trialing ? st.sub?.trialEndsAt ?? null : null;
  const w = await workspacesRepo.getCurrent(s);
  return {
    state: st.state,
    gates: st.gates,
    trialEndsOn: end ? dayKey(end, w?.timezone || "UTC") : null,
    trialDaysLeft: end ? daysLeft(end, now) : null,
    readOnly: st.state === "read_only" || st.state === "checkout",
  };
}

/** The session's short version: where the app sends this person (checkout → the plan page). */
export async function sessionAccess(s: ScopedTx): Promise<WorkspaceAccess["state"]> {
  return (await billingRepo.state(s)).state;
}

export type { Ctx };
