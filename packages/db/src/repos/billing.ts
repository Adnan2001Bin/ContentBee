/* Billing (B11a, specs/backend/data-model.md §3.10): the workspace's subscription, its plan and gates, post usage per
   period (usage_events key "post", one per post), top-up credits, invoices and once-only notices. The cross-workspace
   reads the worker's billing sweep needs take a SystemTx and return ids. Money is in the billing currency. */
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql, sum } from "drizzle-orm";
import { createHash } from "node:crypto";
import { uuidv7 } from "@contentbee/config";
import { effectiveGates, effectiveLimits, GATES, postAllowance, postLimitText, usageNoticeText, type AccessState, type Cycle, type Gate, type PlanLimits, type PostAllowance, type TrialSettings, type UsageLevel } from "@contentbee/shared/rules/billing";
import { members, notifications } from "../schema";
import { aiRuns, fakeBilling, invoices, plans, postCreditLedger, subscriptions, trialClaims, usageEvents, workspaces } from "../schema";
import type { ScopedTx, SystemTx } from "../scope";
import { trial as trialSettings } from "./settings";

export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type SubscriptionPatch = Partial<Omit<typeof subscriptions.$inferInsert, "workspaceId">>;
export type PlanRow = typeof plans.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;

/** The usage_events key of a new post (ref = the post id), counted against the plan's posts. */
export const POST_KEY = "post";

export async function subscription(s: ScopedTx): Promise<SubscriptionRow | null> {
  const [row] = await s.tx.select().from(subscriptions).where(eq(subscriptions.workspaceId, s.workspaceId));
  return row ?? null;
}

/** Creates the workspace's subscription row or changes it. */
export async function upsert(s: ScopedTx, row: SubscriptionPatch & { planId: string; currency: string }): Promise<SubscriptionRow> {
  const { planId, currency, ...rest } = row;
  const [out] = await s.tx
    .insert(subscriptions)
    .values({ ...rest, planId, currency, workspaceId: s.workspaceId })
    .onConflictDoUpdate({ target: subscriptions.workspaceId, set: { ...rest, planId, currency, updatedAt: new Date() } })
    .returning();
  return out;
}

export async function update(s: ScopedTx, patch: SubscriptionPatch): Promise<SubscriptionRow | null> {
  const [row] = await s.tx.update(subscriptions).set({ ...patch, updatedAt: new Date() }).where(eq(subscriptions.workspaceId, s.workspaceId)).returning();
  return row ?? null;
}

export async function plan(s: ScopedTx | SystemTx, id: string): Promise<PlanRow | null> {
  const [row] = await s.tx.select().from(plans).where(eq(plans.id, id));
  return row ?? null;
}

export function catalogue(s: ScopedTx | SystemTx): Promise<PlanRow[]> {
  return s.tx.select().from(plans).orderBy(asc(plans.position), asc(plans.id));
}

export const limitsOf = (p: PlanRow): PlanLimits => {
  const l = (p.limits ?? {}) as Partial<PlanLimits>;
  return { posts: l.posts ?? 0, workspaces: l.workspaces ?? 1, seats: l.seats ?? 1 };
};
export const gatesOf = (p: PlanRow | null | undefined): Gate[] => ((p?.gates ?? []) as string[]).filter((g): g is Gate => (GATES as readonly string[]).includes(g));

/** The plan's price now in a billing currency (its first one when it has no price in that currency). */
export function planPrice(p: Pick<PlanRow, "prices">, currency: string): { month: number; year: number } {
  const prices = (p.prices ?? {}) as Record<string, { month: number; year: number }>;
  return prices[currency] ?? Object.values(prices)[0] ?? { month: 0, year: 0 };
}
/** (AD2) What this subscription pays per cycle: the price it signed up with. A row from before AD2 has none stored: the
 *  plan's price now (an edit of that price stores the old one on such rows first, adminBusinessRepo.editPlan). */
export function subPrice(sub: Pick<SubscriptionRow, "price" | "cycle" | "currency">, plan: Pick<PlanRow, "prices">): number {
  return sub.price ?? planPrice(plan, sub.currency)[sub.cycle as Cycle];
}
/** What it will pay once its scheduled change starts (`plan`: the plan it moves to). */
export function pendingPrice(sub: Pick<SubscriptionRow, "pendingPrice" | "pendingCycle" | "cycle" | "currency">, plan: Pick<PlanRow, "prices">): number {
  return sub.pendingPrice ?? planPrice(plan, sub.currency)[(sub.pendingCycle ?? sub.cycle) as Cycle];
}

export type BillingState = {
  sub: SubscriptionRow | null;
  plan: PlanRow;
  state: AccessState;
  trialing: boolean;
  /** Plan limits (the trial's during a trial). Not enforced while `unbilled`. */
  limits: PlanLimits & { researchRuns: number | null; weekPlans: number | null };
  /** (AD2) The free trial's settings in force, during a trial (its length, reminders and hidden AI cap). */
  trial: TrialSettings | null;
  gates: Gate[];
  /** The period posts are counted in: the trial, or the paid period. Null while unbilled or before a card. */
  period: { start: Date; end: Date } | null;
  workspaceStatus: string;
};

/** Where the workspace stands. A workspace without a subscription row is `unbilled` (made before B11a, by the test
 *  builders or the seed): every gate on and no limits, as before billing existed. */
export async function state(s: ScopedTx): Promise<BillingState> {
  const [w] = await s.tx.select({ planId: workspaces.planId, status: workspaces.status }).from(workspaces).where(eq(workspaces.id, s.workspaceId));
  const sub = await subscription(s);
  const p = (await plan(s, sub?.planId ?? w?.planId ?? "")) ?? (await catalogue(s))[0];
  if (!p) throw new Error("billing: no plans in the catalogue");
  const status = w?.status ?? "active";
  if (!sub) return { sub: null, plan: p, state: "unbilled", trialing: false, limits: { ...limitsOf(p), researchRuns: null, weekPlans: null }, trial: null, gates: [...GATES], period: null, workspaceStatus: status };
  const trialing = sub.status === "trialing";
  const st: AccessState =
    status === "read_only" ? "read_only" : sub.status === "incomplete" ? "checkout" : sub.status === "trialing" ? "trialing" : sub.status === "past_due" ? "past_due" : sub.status === "canceled" ? "read_only" : "active";
  const trial = trialing ? await trialSettings(s) : null;
  const trialPlan = trial ? await plan(s, trial.featuresOf) : null;
  const period =
    trialing && sub.trialStartedAt && sub.trialEndsAt ? { start: sub.trialStartedAt, end: sub.trialEndsAt } : sub.currentPeriodStart && sub.currentPeriodEnd ? { start: sub.currentPeriodStart, end: sub.currentPeriodEnd } : null;
  return { sub, plan: p, state: st, trialing, limits: effectiveLimits(limitsOf(p), trialing, trial ?? undefined), trial, gates: effectiveGates(gatesOf(p), trialing, gatesOf(trialPlan)), period, workspaceStatus: status };
}

/** (Light, every write request) Why writes are refused here: `read_only` (the plan ended) or `checkout` (no card yet);
 *  null when they aren't. */
export async function writeBlock(s: ScopedTx): Promise<"read_only" | "checkout" | null> {
  const [r] = await s.tx
    .select({ ws: workspaces.status, sub: subscriptions.status })
    .from(workspaces)
    .leftJoin(subscriptions, eq(subscriptions.workspaceId, workspaces.id))
    .where(eq(workspaces.id, s.workspaceId));
  if (!r || !r.sub) return null;
  if (r.ws === "read_only" || r.sub === "canceled") return "read_only";
  return r.sub === "incomplete" ? "checkout" : null;
}

/* ---------- posts: counted once each, plan credits first, then top-ups ---------- */

/** Counts a new post once (a retry with the same post id counts nothing). */
export async function countPost(s: ScopedTx, postId: string, at: Date): Promise<void> {
  await s.tx.insert(usageEvents).values({ id: uuidv7(), workspaceId: s.workspaceId, key: POST_KEY, amount: 1, ref: postId, at }).onConflictDoNothing();
}

/** Posts made in [from, to). */
export async function postsBetween(s: ScopedTx, from: Date, to?: Date): Promise<number> {
  const [r] = await s.tx
    .select({ n: count() })
    .from(usageEvents)
    .where(and(eq(usageEvents.workspaceId, s.workspaceId), eq(usageEvents.key, POST_KEY), gte(usageEvents.at, from), to ? sql`${usageEvents.at} < ${to.toISOString()}::timestamptz` : undefined));
  return Number(r?.n ?? 0);
}

export type Allowance = { enforce: boolean; st: BillingState; posts: PostAllowance; resetsOn: Date | null };

/** The workspace's posts this period: plan credits first, then top-ups (shared/rules/billing.ts postAllowance). */
export async function allowance(s: ScopedTx): Promise<Allowance> {
  const st = await state(s);
  const enforce = st.state !== "unbilled";
  const balance = enforce ? await creditBalance(s) : 0;
  if (!st.period) return { enforce, st, posts: postAllowance(0, st.limits.posts, balance), resetsOn: null };
  const used = await postsBetween(s, st.period.start);
  return { enforce, st, posts: postAllowance(used, st.limits.posts, balance), resetsOn: st.period.end };
}

/** How many of `wanted` new posts may be made now (all of them while unbilled). Locks post creation for the rest of the
 *  transaction, so count each post made with `countPost` before it commits. */
export async function takePosts(s: ScopedTx, wanted: number): Promise<{ allowed: number; a: Allowance }> {
  await lockPosts(s);
  const a = await allowance(s);
  if (!a.enforce) return { allowed: wanted, a };
  if (a.st.state === "checkout" || a.st.state === "read_only") return { allowed: 0, a };
  return { allowed: Math.min(wanted, a.posts.left), a };
}

/** The sentence for a refused new post (the three choices), in the workspace's date format. */
export function limitText(a: Allowance, fmtDay: (d: Date) => string): string {
  return postLimitText(a.posts.plan + a.posts.topup, a.resetsOn ? fmtDay(a.resetsOn) : "the next period", a.st.trialing);
}

/** After new posts: the 80% / 100% notice once per period and level (in-app for the owners here; the caller sends the
 *  returned text to Telegram). Null when nothing new is due. */
export async function postNotice(s: ScopedTx, now: Date, fmtDay: (d: Date) => string): Promise<{ level: UsageLevel; text: string } | null> {
  const a = await allowance(s);
  if (!a.enforce || !a.st.period || !a.posts.level) return null;
  const of = a.posts.plan + a.posts.topup;
  const level = a.posts.level;
  if (!(await once(s, "billing.notice", `posts:${a.st.period.start.toISOString()}:${of}:${level}`, now))) return null;
  // the 100% notice also covers the 80% one (no 80% after it)
  if (level === 100) await once(s, "billing.notice", `posts:${a.st.period.start.toISOString()}:${of}:80`, now);
  const text = usageNoticeText(level, a.posts.used, of, fmtDay(a.st.period.end));
  const owners = await s.tx.select({ id: members.id }).from(members).where(and(eq(members.workspaceId, s.workspaceId), eq(members.role, "owner"), eq(members.status, "active")));
  for (const o of owners) await s.tx.insert(notifications).values({ id: uuidv7(), workspaceId: s.workspaceId, memberId: o.id, kind: "billing", text, link: "/app/billing", at: now });
  return { level, text };
}

/** Serializes post creation per workspace for this transaction, so two requests can't both take the last post. */
export async function lockPosts(s: ScopedTx): Promise<void> {
  await s.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"cb-posts:" + s.workspaceId}, 0))`);
}

export async function creditBalance(s: ScopedTx): Promise<number> {
  const [r] = await s.tx.select({ n: sum(postCreditLedger.delta) }).from(postCreditLedger).where(eq(postCreditLedger.workspaceId, s.workspaceId));
  return Number(r?.n ?? 0);
}

/** Adds a ledger row once per `ref` (a pack bought, a period settled). True when it was new. */
export async function addCredit(s: ScopedTx, c: { delta: number; reason: "topup" | "used" | "adjust"; ref: string; at: Date }): Promise<boolean> {
  const rows = await s.tx.insert(postCreditLedger).values({ id: uuidv7(), workspaceId: s.workspaceId, ...c }).onConflictDoNothing().returning({ id: postCreditLedger.id });
  return rows.length > 0;
}

/** The extra-post ledger, newest first (packs bought, posts used from them, posts given by support). */
export function creditRows(s: ScopedTx, limit = 50): Promise<{ at: Date; delta: number; reason: string }[]> {
  return s.tx
    .select({ at: postCreditLedger.at, delta: postCreditLedger.delta, reason: postCreditLedger.reason })
    .from(postCreditLedger)
    .where(eq(postCreditLedger.workspaceId, s.workspaceId))
    .orderBy(desc(postCreditLedger.at), desc(postCreditLedger.id))
    .limit(limit);
}

/** Is a plan gate on (always, while unbilled)? */
export async function gateOn(s: ScopedTx, gate: Gate): Promise<boolean> {
  return (await state(s)).gates.includes(gate);
}

/** During the free trial: research runs or week plans left (null = no trial limit). */
export async function trialRunsLeft(s: ScopedTx, task: "research.run" | "plan.week"): Promise<number | null> {
  const st = await state(s);
  const limit = task === "research.run" ? st.limits.researchRuns : st.limits.weekPlans;
  if (!st.trialing || limit === null || !st.sub?.trialStartedAt) return null;
  return Math.max(0, limit - (await runsSince(s, task, st.sub.trialStartedAt)));
}

/** Research runs or week plans started since `from` (failed ones don't count). */
export async function runsSince(s: ScopedTx, task: "research.run" | "plan.week", from: Date): Promise<number> {
  const [r] = await s.tx
    .select({ n: count() })
    .from(aiRuns)
    .where(and(eq(aiRuns.workspaceId, s.workspaceId), eq(aiRuns.task, task), gte(aiRuns.createdAt, from), ne(aiRuns.status, "failed")));
  return Number(r?.n ?? 0);
}

/* ---------- invoices ---------- */

export function listInvoices(s: ScopedTx, limit = 24): Promise<InvoiceRow[]> {
  return s.tx.select().from(invoices).where(eq(invoices.workspaceId, s.workspaceId)).orderBy(desc(invoices.date), desc(invoices.id)).limit(limit);
}

/** One invoice per provider transaction (`number` is unique per workspace): a repeated webhook adds nothing. */
export async function addInvoice(s: ScopedTx, i: Omit<typeof invoices.$inferInsert, "id" | "workspaceId">): Promise<boolean> {
  const rows = await s.tx.insert(invoices).values({ ...i, id: uuidv7(), workspaceId: s.workspaceId }).onConflictDoNothing().returning({ id: invoices.id });
  return rows.length > 0;
}

export async function setInvoiceStatus(s: ScopedTx, number: string, status: "paid" | "due" | "failed"): Promise<void> {
  await s.tx.update(invoices).set({ status }).where(and(eq(invoices.workspaceId, s.workspaceId), eq(invoices.number, number)));
}

/** (AD2) The provider refunded an invoice: `total` is everything paid back on it so far, so the same event twice changes
 *  nothing. Never more than was paid. Null: no such invoice here. */
export async function setRefunded(s: ScopedTx, number: string, total: number): Promise<InvoiceRow | null> {
  const [row] = await s.tx
    .update(invoices)
    .set({ refunded: sql`least(${invoices.amount}, greatest(${invoices.refunded}, ${total}::numeric))` })
    .where(and(eq(invoices.workspaceId, s.workspaceId), eq(invoices.number, number)))
    .returning();
  return row ?? null;
}

export async function invoiceByNumber(s: ScopedTx, number: string): Promise<InvoiceRow | null> {
  const [row] = await s.tx.select().from(invoices).where(and(eq(invoices.workspaceId, s.workspaceId), eq(invoices.number, number)));
  return row ?? null;
}

/** The once-only key of a trial reminder. */
export const reminderRef = (subscriptionId: string, days: number) => `trial:${subscriptionId}:${days}`;
/** (AD2) A trial that now ends later reminds again before its new end. */
export async function forgetReminders(s: ScopedTx, subscriptionId: string): Promise<void> {
  await s.tx.delete(usageEvents).where(and(eq(usageEvents.workspaceId, s.workspaceId), eq(usageEvents.key, "billing.reminder"), sql`starts_with(${usageEvents.ref}, ${`trial:${subscriptionId}:`})`));
}

/** True the first time a key/ref pair is seen in this workspace (reminders and notices go out once). */
export async function once(s: ScopedTx, key: string, ref: string, at: Date): Promise<boolean> {
  const rows = await s.tx.insert(usageEvents).values({ id: uuidv7(), workspaceId: s.workspaceId, key, amount: 1, ref, at }).onConflictDoNothing().returning({ id: usageEvents.id });
  return rows.length > 0;
}

/* ---------- trial claims (global) ---------- */

export type ClaimKind = "card" | "user" | "page";

/** Which of these values already had a trial in another workspace. */
export async function claimedElsewhere(s: SystemTx, claims: { kind: ClaimKind; hash: string }[], workspaceId: string): Promise<ClaimKind | null> {
  for (const c of claims) {
    const [row] = await s.tx.select().from(trialClaims).where(and(eq(trialClaims.kind, c.kind), eq(trialClaims.valueHash, c.hash)));
    if (row && row.claimedBy !== workspaceId) return c.kind;
  }
  return null;
}

export async function claim(s: SystemTx, claims: { kind: ClaimKind; hash: string }[], workspaceId: string, userId: string | null): Promise<void> {
  if (!claims.length) return;
  await s.tx
    .insert(trialClaims)
    .values(claims.map((c) => ({ kind: c.kind, valueHash: c.hash, claimedBy: workspaceId, userId })))
    .onConflictDoNothing();
}

/** The hash a trial claim keeps (never the value itself). */
export const claimHash = (kind: ClaimKind, value: string) => createHash("sha256").update(`trial:${kind}:${value.toLowerCase()}`).digest("hex");
/** A connected account's claim value: one trial per Facebook Page (and per account on any platform). */
export const accountClaim = (platform: string, externalId: string) => ({ kind: "page" as const, hash: claimHash("page", `${platform}:${externalId}`) });

/** (B11a) Before an account is connected: during a free trial, an account that already had a trial in another
 *  workspace is refused (false); otherwise this workspace's trial claims it. Outside a trial: always true. */
export async function claimAccountForTrial(s: ScopedTx, platform: string, externalId: string): Promise<boolean> {
  const sub = await subscription(s);
  if (sub?.status !== "trialing") return true;
  const c = accountClaim(platform, externalId);
  const [row] = await s.tx.select().from(trialClaims).where(and(eq(trialClaims.kind, c.kind), eq(trialClaims.valueHash, c.hash)));
  if (row && row.claimedBy !== s.workspaceId) return false;
  if (!row) await s.tx.insert(trialClaims).values({ kind: c.kind, valueHash: c.hash, claimedBy: s.workspaceId, userId: null }).onConflictDoNothing();
  return true;
}

/* ---------- cross-workspace reads for the sweep and the webhook (ids only) ---------- */

/** The workspace a provider subscription or customer belongs to. */
export async function workspaceOf(s: SystemTx, by: { subscriptionId?: string; customerId?: string }): Promise<string | null> {
  const where = by.subscriptionId ? eq(subscriptions.providerSubscriptionId, by.subscriptionId) : by.customerId ? eq(subscriptions.providerCustomerId, by.customerId) : null;
  if (!where) return null;
  const [row] = await s.tx.select({ ws: subscriptions.workspaceId }).from(subscriptions).where(where).limit(1);
  return row?.ws ?? null;
}

/** Trials whose first charge is within `withinMs` (reminders) and that aren't cancelled. */
export function trialsEnding(s: SystemTx, now: Date, withinMs: number): Promise<{ workspaceId: string }[]> {
  return s.tx
    .select({ workspaceId: subscriptions.workspaceId })
    .from(subscriptions)
    .where(and(eq(subscriptions.status, "trialing"), isNull(subscriptions.cancelAt), isNotNull(subscriptions.trialEndsAt), gte(subscriptions.trialEndsAt, now), lte(subscriptions.trialEndsAt, new Date(now.getTime() + withinMs))))
    .orderBy(asc(subscriptions.trialEndsAt));
}

/** Unpaid past the grace period, or cancelled and past the paid-for end: these become read-only. */
export function dueForReadOnly(s: SystemTx, now: Date): Promise<{ workspaceId: string }[]> {
  return s.tx
    .select({ workspaceId: subscriptions.workspaceId })
    .from(subscriptions)
    .innerJoin(workspaces, eq(workspaces.id, subscriptions.workspaceId))
    .where(
      and(
        isNull(subscriptions.readOnlyAt),
        sql`((${subscriptions.status} = 'past_due' and ${subscriptions.graceUntil} <= ${now.toISOString()}::timestamptz) or ${subscriptions.status} = 'canceled')`,
      ),
    );
}

/** All workspaces with a subscription row (the sweep checks each one's notices). */
export function billed(s: SystemTx, statuses: string[] = ["trialing", "active", "past_due"]): Promise<{ workspaceId: string }[]> {
  return s.tx.select({ workspaceId: subscriptions.workspaceId }).from(subscriptions).where(inArray(subscriptions.status, statuses));
}

/* ---------- the fake provider's own records (global; development and tests) ---------- */

export type FakeRow = typeof fakeBilling.$inferSelect;

export async function fakeGet<T>(s: SystemTx, id: string, opts: { lock?: boolean } = {}): Promise<(T & { id: string }) | null> {
  const q = s.tx.select().from(fakeBilling).where(eq(fakeBilling.id, id));
  const [row] = await (opts.lock ? q.for("update") : q);
  return row ? ({ ...(row.data as T), id: row.id } as T & { id: string }) : null;
}

export async function fakePut(s: SystemTx, id: string, kind: string, data: unknown): Promise<void> {
  await s.tx
    .insert(fakeBilling)
    .values({ id, kind, data })
    .onConflictDoUpdate({ target: fakeBilling.id, set: { data, kind, updatedAt: new Date() } });
}

export async function fakeList<T>(s: SystemTx, kind: string): Promise<(T & { id: string })[]> {
  const rows = await s.tx.select().from(fakeBilling).where(eq(fakeBilling.kind, kind)).orderBy(asc(fakeBilling.createdAt), asc(fakeBilling.id));
  return rows.map((r) => ({ ...(r.data as T), id: r.id }));
}
