/* (AD2) The data behind the admin area's business pages: subscriptions, plan edits, AI cost alerts, system health, and
   how many workspaces use a language or a market pack. Every function takes a SystemTx and only the API's admin services
   and the worker's hourly check call them. Reads never select a secret: a card is the label the Billing page shows
   (brand and last four), an extension is its version, a failure is the note the customer saw. */
import { aiCostAlerts, utcDay, type AiCostAlert } from "@contentbee/shared/rules/ai-usage";
import type { Gate } from "@contentbee/shared/rules/billing";
import { ONLINE_MS } from "@contentbee/shared/rules/browser-protocol";
import type { AiAlerts } from "@contentbee/shared/rules/system-settings";
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { plans, subscriptions, workspaces } from "../schema";
import { planRows } from "../seed/plans";
import type { SystemTx } from "../scope";
import { like, ownerJson } from "./admin";
import type { PlanRow } from "./billing";

const n = (v: unknown) => Number(v ?? 0);
const at = (d: Date) => sql`${d.toISOString()}::timestamptz`;

/* ---------- subscriptions ---------- */

/** Subscriptions that count as customers of a plan. */
export const LIVE_STATUSES = ["trialing", "active", "past_due"] as const;

const subCols = {
  workspaceId: workspaces.id,
  name: workspaces.name,
  owner: ownerJson,
  workspaceStatus: workspaces.status,
  suspendedAt: workspaces.suspendedAt,
  planId: subscriptions.planId,
  planName: plans.name,
  prices: plans.prices,
  status: subscriptions.status,
  cycle: subscriptions.cycle,
  currency: subscriptions.currency,
  price: subscriptions.price,
  trialStartedAt: subscriptions.trialStartedAt,
  trialEndsAt: subscriptions.trialEndsAt,
  currentPeriodStart: subscriptions.currentPeriodStart,
  currentPeriodEnd: subscriptions.currentPeriodEnd,
  cancelAt: subscriptions.cancelAt,
  graceUntil: subscriptions.graceUntil,
  readOnlyUntil: subscriptions.readOnlyUntil,
  pendingPlanId: subscriptions.pendingPlanId,
  pendingCycle: subscriptions.pendingCycle,
  trialRefused: subscriptions.trialRefused,
  billingEmail: subscriptions.billingEmail,
  paymentMethod: subscriptions.paymentMethod,
  createdAt: subscriptions.createdAt,
};

const ending = and(isNotNull(subscriptions.cancelAt), inArray(subscriptions.status, [...LIVE_STATUSES]));

/** `status`: a subscription state, "ending" (cancelled, still running until then) or "all". */
export async function subscriptionPage(s: SystemTx, f: { q?: string; status: string }, page: number, size: number) {
  const where: (SQL | undefined)[] = [
    f.status === "all" ? undefined : f.status === "ending" ? ending : eq(subscriptions.status, f.status),
    f.q
      ? or(
          ilike(workspaces.name, like(f.q)),
          ilike(subscriptions.billingEmail, like(f.q)),
          sql`exists (select 1 from members m where m.workspace_id = workspaces.id and m.role = 'owner' and m.status = 'active' and m.email ilike ${like(f.q)})`,
          sql`workspaces.id::text = ${f.q}`,
        )
      : undefined,
  ];
  const w = and(...where);
  const [{ total }] = await s.tx.select({ total: count() }).from(subscriptions).innerJoin(workspaces, eq(workspaces.id, subscriptions.workspaceId)).where(w);
  const items = await s.tx
    .select(subCols)
    .from(subscriptions)
    .innerJoin(workspaces, eq(workspaces.id, subscriptions.workspaceId))
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(w)
    .orderBy(desc(subscriptions.createdAt), asc(workspaces.id))
    .limit(size)
    .offset((page - 1) * size);
  return { items, total: n(total) };
}

/** How many subscriptions each filter has. */
export async function subscriptionCounts(s: SystemTx): Promise<Record<string, number>> {
  const rows = await s.tx.select({ status: subscriptions.status, n: count() }).from(subscriptions).groupBy(subscriptions.status);
  const [e] = await s.tx.select({ n: count() }).from(subscriptions).where(ending);
  const out: Record<string, number> = { all: 0, ending: n(e?.n) };
  for (const r of rows) {
    out[r.status] = n(r.n);
    out.all += n(r.n);
  }
  return out;
}

export async function subscriptionById(s: SystemTx, workspaceId: string) {
  const [r] = await s.tx
    .select(subCols)
    .from(subscriptions)
    .innerJoin(workspaces, eq(workspaces.id, subscriptions.workspaceId))
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(workspaces.id, workspaceId));
  return r ?? null;
}

/* ---------- plans ---------- */

/** The catalogue with how many trials and paying subscriptions each plan has, in order. `lock`: for an edit, so two
 *  edits at once are checked one after the other. */
export async function plansForAdmin(s: SystemTx, opts: { lock?: boolean } = {}): Promise<(PlanRow & { subscribers: number })[]> {
  const q = s.tx.select().from(plans).orderBy(asc(plans.position), asc(plans.id));
  const rows = await (opts.lock ? q.for("update") : q);
  const subs = await s.tx.select({ id: subscriptions.planId, n: count() }).from(subscriptions).where(inArray(subscriptions.status, [...LIVE_STATUSES])).groupBy(subscriptions.planId);
  const by = new Map(subs.map((r) => [r.id, n(r.n)]));
  return rows.map((r) => ({ ...r, subscribers: by.get(r.id) ?? 0 }));
}

/** Before a plan's price changes: everyone who has the plan (or is set to move to it) keeps today's price. New rows
 *  store their price themselves; this covers the ones from before AD2. */
async function keepPrices(s: SystemTx, planId: string): Promise<void> {
  await s.tx.execute(sql`
    update subscriptions set price = (p.prices -> subscriptions.currency ->> subscriptions.cycle)::numeric
      from plans p
     where p.id = ${planId} and subscriptions.plan_id = p.id and subscriptions.price is null and subscriptions.status <> 'incomplete'`);
  await s.tx.execute(sql`
    update subscriptions set pending_price = (p.prices -> subscriptions.currency ->> coalesce(subscriptions.pending_cycle, subscriptions.cycle))::numeric
      from plans p
     where p.id = ${planId} and subscriptions.pending_plan_id = p.id and subscriptions.pending_price is null`);
}

export type PlanValues = { month: number; year: number; posts: number; workspaces: number; seats: number; gates: Gate[]; features: string[] };

/** Saves staff's version of a plan: from now on `syncPlans` keeps it. Only the billing currency's price changes. */
export async function editPlan(s: SystemTx, id: string, v: PlanValues, currency: string, now: Date): Promise<void> {
  await keepPrices(s, id);
  const price = JSON.stringify({ [currency]: { month: v.month, year: v.year } });
  await s.tx
    .update(plans)
    .set({ prices: sql`${plans.prices} || ${price}::jsonb`, limits: { posts: v.posts, workspaces: v.workspaces, seats: v.seats }, gates: v.gates, features: v.features, editedAt: now })
    .where(eq(plans.id, id));
}

/** Back to the shared plan data, which `syncPlans` follows again. False: the plan isn't in it. */
export async function resetPlan(s: SystemTx, id: string): Promise<boolean> {
  const std = planRows().find((r) => r.id === id);
  if (!std) return false;
  await keepPrices(s, id);
  await s.tx.update(plans).set({ prices: std.prices, limits: std.limits, gates: std.gates, features: std.features, editedAt: null }).where(eq(plans.id, id));
  return true;
}

/* ---------- AI cost alerts ---------- */

/** What the AI cost on a UTC day: in total, and the workspaces that reached `limits.workspaceDailyUsd`. */
export async function aiDaySpend(s: SystemTx, day: string, limits: AiAlerts): Promise<{ totalUsd: number; workspaces: { id: string; name: string; usd: number }[] }> {
  const range = sql`u.status = 'recorded' and u.at >= ${`${day}T00:00:00Z`}::timestamptz and u.at < ${`${day}T00:00:00Z`}::timestamptz + interval '1 day'`;
  const [t] = (await s.tx.execute(sql`select coalesce(sum(u.cost_micros), 0) as micros from ai_usage u where ${range}`)).rows;
  const rows =
    limits.workspaceDailyUsd === null
      ? []
      : (
          await s.tx.execute(sql`
            select w.id, w.name, sum(u.cost_micros) as micros
              from ai_usage u join workspaces w on w.id = u.workspace_id
             where ${range}
             group by w.id, w.name
            having sum(u.cost_micros) >= ${Math.round(limits.workspaceDailyUsd * 1e6)}
             order by 3 desc limit 50`)
        ).rows;
  return { totalUsd: n(t?.micros) / 1e6, workspaces: rows.map((r) => ({ id: String(r.id), name: String(r.name ?? ""), usd: n(r.micros) / 1e6 })) };
}

/** Today's AI spend (a UTC day) and the alerts it passed: the admin Overview's warning and the worker's log line. */
export async function aiToday(s: SystemTx, limits: AiAlerts, now: Date): Promise<{ day: string; totalUsd: number; alerts: AiCostAlert[] }> {
  const day = utcDay(now);
  const spend = await aiDaySpend(s, day, limits);
  return { day, totalUsd: spend.totalUsd, alerts: aiCostAlerts(limits, day, spend) };
}

/* ---------- system health ---------- */

/** Publishing in the last days, per platform, and the most common reasons of the failures (the customer's own text). */
export async function publishHealth(s: SystemTx, since: Date) {
  const ended = sql`coalesce(j.finished_at, j.updated_at) >= ${at(since)}`;
  const platforms = (
    await s.tx.execute(sql`
      select j.platform, count(*) filter (where j.state = 'published') as published, count(*) filter (where j.state = 'failed') as failed
        from publish_jobs j where j.state in ('published', 'failed') and ${ended}
       group by 1 order by 3 desc, 1`)
  ).rows.map((r) => ({ platform: String(r.platform), published: n(r.published), failed: n(r.failed) }));
  const reasons = (
    await s.tx.execute(sql`
      select coalesce(nullif(j.note, ''), 'No reason was kept') as note, count(*) as n
        from publish_jobs j where j.state = 'failed' and ${ended}
       group by 1 order by 2 desc, 1 limit 6`)
  ).rows.map((r) => ({ note: String(r.note), n: n(r.n) }));
  return { platforms, reasons };
}

/** Paired browsers by the extension version they last said hello with. Connected: like everywhere else, its socket is
 *  open and it was heard from in the last minute (a server that stopped hard leaves its flags behind). `now`: real time. */
export async function extensionVersions(s: SystemTx, now: Date): Promise<{ version: string; paired: number; connected: number }[]> {
  const since = at(new Date(now.getTime() - ONLINE_MS));
  const r = await s.tx.execute(sql`
    select d.ext_version as version, count(*) as paired, count(*) filter (where d.connected and d.last_seen_at >= ${since}) as connected
      from browser_devices d where d.revoked_at is null group by 1`);
  return r.rows.map((x) => ({ version: String(x.version ?? ""), paired: n(x.paired), connected: n(x.connected) }));
}

/** What went wrong in the last day and week, from the records the product already keeps. */
export async function errorCounts(s: SystemTx, now: Date) {
  const d1 = at(new Date(now.getTime() - 864e5));
  const d7 = at(new Date(now.getTime() - 7 * 864e5));
  // a billing event is applied within seconds; older and still open means it failed
  const open = at(new Date(now.getTime() - 5 * 60_000));
  const one = async (q: SQL) => {
    const [r] = (await s.tx.execute(q)).rows;
    return { d1: n(r?.d1), d7: n(r?.d7) };
  };
  return {
    failed_posts: await one(sql`select count(*) filter (where coalesce(finished_at, updated_at) >= ${d1}) as d1, count(*) as d7 from publish_jobs where state = 'failed' and coalesce(finished_at, updated_at) >= ${d7}`),
    ai_runs: await one(sql`select count(*) filter (where coalesce(finished_at, created_at) >= ${d1}) as d1, count(*) as d7 from ai_runs where status = 'failed' and coalesce(finished_at, created_at) >= ${d7}`),
    telegram: await one(sql`select count(*) filter (where received_at >= ${d1}) as d1, count(*) as d7 from telegram_updates where state = 'failed' and received_at >= ${d7}`),
    billing_events: await one(sql`select count(*) filter (where received_at >= ${d1}) as d1, count(*) as d7 from billing_events where processed_at is null and received_at >= ${d7} and received_at < ${open}`),
  };
}

/* ---------- who uses a language or a market pack ---------- */

export async function captionLanguageUse(s: SystemTx): Promise<Map<string, number>> {
  const r = await s.tx.execute(sql`select l as code, count(*) as n from workspaces w, unnest(w.caption_languages) as l where w.status <> 'deletion_pending' group by 1`);
  return new Map(r.rows.map((x) => [String(x.code), n(x.n)]));
}
export async function marketUse(s: SystemTx): Promise<Map<string, number>> {
  const r = await s.tx.execute(sql`select w.region_market as id, count(*) as n from workspaces w where w.region_market is not null and w.status <> 'deletion_pending' group by 1`);
  return new Map(r.rows.map((x) => [String(x.id), n(x.n)]));
}
