/* (AD2) The mock admin API for the business pages: billing, plans and the free trial, AI usage and cost, system health,
   settings and announcements. Same function names, answers, refusals and audit rows as the real API (apps/api/src/admin),
   and the same shared rules. Nothing is charged or refunded: the demo shop's own billing changes with it
   (mocks/api/billing.ts `demoSupport`), so its Billing page shows what support did. */
import { ADMIN_SUB_FILTERS } from "@contentbee/shared/contract";
import * as F from "@contentbee/shared/fixtures";
import { languages } from "@contentbee/shared/markets/languages";
import { markets } from "@contentbee/shared/markets/registry";
import { registry } from "@contentbee/shared/platforms/registry";
import { AI_COST_CURRENCY } from "@contentbee/shared/rules/ai";
import { aiCostAlerts, aiRange, fillDays, utcDay } from "@contentbee/shared/rules/ai-usage";
import { announcementProblems, announcementState, type AnnouncementEdit } from "@contentbee/shared/rules/announcements";
import { postAllowance, TRIAL } from "@contentbee/shared/rules/billing";
import { deviceOutdated } from "@contentbee/shared/rules/browser-route";
import { changedFields, cleanPlanEdit, cleanTrialEdit, planEditProblems, trialEditOf, trialEditProblems, type PlanEdit, type PlanEditRow, type TrialEdit } from "@contentbee/shared/rules/plan-edit";
import { refundAmount, supportActions } from "@contentbee/shared/rules/support-billing";
import { queueLabel, SYSTEM_QUEUES } from "@contentbee/shared/rules/system-queues";
import { registryProblems, SERVER_FLAGS, SWITCHES, type SettingKey, type SystemSettings } from "@contentbee/shared/rules/system-settings";
import type { Plan } from "@contentbee/shared/types";
import type {
  AdminAi, AdminJobsPage, AdminPlans, AdminSettings, AdminSubscriptionDetail, AdminSubscriptionRow, AdminSubscriptionsPage, AdminSystem, AiQuery, AnnouncementInput, JobAction, JobsQuery, SettingsPatch, SubscriptionsQuery,
} from "@/lib/api/admin-types";
import { adminDb, type MockAdminWorkspace, type MockBilling } from "../admin";
import { getDb } from "../state";
import { mockSettings, systemDb } from "../system";
import { audit, adminWrite, DAY, DEMO_WORKSPACE, gate, iso, matches, nameOf, now, ownerOf, page, PAGE, planName, reasonOk, workspaceOf } from "./admin-core";
import { demoBilling, demoSupport } from "./billing";
import { ApiError, read } from "./core";

/** The demo has a payment provider that charges nothing. */
const PROVIDER = "Test payments (demo)";
const LIVE = ["trialing", "active", "past_due"];

/** A workspace's billing: the demo shop's own, or the demo customer's. */
export const billingOf = (w: MockAdminWorkspace): MockBilling => (w.id === DEMO_WORKSPACE || !w.billing ? demoBilling() : w.billing);
export const isEnding = (b: MockBilling) => b.cancelAt !== null && LIVE.includes(b.status);
/** What a customer pays per month (a yearly price in twelve parts). */
export const monthlyOf = (b: MockBilling) => (b.price ?? 0) / (b.cycle === "year" ? 12 : 1);

/* ---------- billing ---------- */

function rowOf(w: MockAdminWorkspace): AdminSubscriptionRow {
  const b = billingOf(w);
  const owner = ownerOf(w);
  return {
    workspaceId: w.id, name: w.name, owner: owner ? { name: owner.name, email: owner.email } : null, plan: { id: b.planId, name: planName(b.planId) }, status: b.status, cycle: b.cycle, price: b.price,
    currency: getDb().billing.currency, trialEndsAt: iso(b.trialEndsAt), periodEnd: iso(b.periodEnd), cancelAt: iso(b.cancelAt), card: b.card?.label ?? null, createdAt: iso(w.createdAt)!,
  };
}

function postsOf(b: MockBilling) {
  const limits = getDb().plans.find((p) => p.id === b.planId);
  const a = postAllowance(b.postsUsed, b.status === "trialing" ? mockSettings().trial.posts : (limits?.posts ?? 0), b.topup);
  return { used: a.used, plan: a.plan, topup: a.topup, left: a.left };
}

function actionsOf(b: MockBilling) {
  const when = (t: number | null) => (t === null ? null : new Date(t));
  return supportActions({ provider: true, status: b.status, running: LIVE.includes(b.status), trialEndsAt: when(b.trialEndsAt), cancelAt: when(b.cancelAt), invoices: b.invoices }, new Date(now()));
}

function detailOf(w: MockAdminWorkspace): AdminSubscriptionDetail {
  const b = billingOf(w);
  return {
    ...rowOf(w),
    workspaceStatus: w.status, suspendedAt: iso(w.suspendedAt), billingEmail: b.email, cardExpires: b.card?.exp ?? null, provider: PROVIDER, trialStartedAt: iso(b.trialStartedAt), periodStart: iso(b.periodStart),
    graceUntil: iso(b.graceUntil), readOnlyUntil: iso(b.readOnlyUntil), pending: b.pending ? { plan: planName(b.pending.planId), cycle: b.pending.cycle } : null, trialRefused: b.trialRefused, posts: postsOf(b),
    credits: { balance: b.topup, rows: b.credits.map((c) => ({ at: iso(c.at)!, delta: c.delta, reason: c.reason })) },
    invoices: b.invoices.map((i) => ({ ...i, currency: getDb().billing.currency })),
    actions: actionsOf(b),
  };
}

function subscriptionsPage(p: SubscriptionsQuery): AdminSubscriptionsPage {
  const all = [...adminDb().workspaces].sort((x, y) => y.createdAt - x.createdAt).map((w) => ({ w, b: billingOf(w) }));
  const fits = (b: MockBilling, f: (typeof ADMIN_SUB_FILTERS)[number]) => f === "all" || (f === "ending" ? isEnding(b) : b.status === f);
  const shown = all.filter(({ w, b }) => fits(b, p.status ?? "all") && matches(p.q, w.name, w.id === p.q?.trim() ? w.id : null, ownerOf(w)?.email, b.email));
  return {
    ...page(shown.map(({ w }) => rowOf(w)), p.page),
    counts: Object.fromEntries(ADMIN_SUB_FILTERS.map((f) => [f, all.filter(({ b }) => fits(b, f)).length])) as AdminSubscriptionsPage["counts"],
  };
}

/** Checks (a refusal writes nothing), writes the audit row, then makes the change. */
function support(id: string, reason: string, action: string, prepare: (b: MockBilling, w: MockAdminWorkspace) => { detail: Record<string, unknown>; demo: () => void; other: () => void }) {
  return adminWrite(() => {
    gate("billing.manage");
    const why = reasonOk(reason);
    const w = workspaceOf(id);
    const b = billingOf(w);
    const change = prepare(b, w);
    audit("billing.manage", action, "workspace", w.id, nameOf(w), why, change.detail);
    if (w.id === DEMO_WORKSPACE || !w.billing) change.demo();
    else change.other();
    return detailOf(w);
  });
}
const need = (reason: string | null) => {
  if (reason) throw new ApiError(reason, "conflict");
};
const whole = (v: number, max: number, field: string) => {
  if (!Number.isInteger(v) || v < 1 || v > max) throw new ApiError("Check the marked fields.", "invalid", { [field]: `A whole number from 1 to ${max}.` });
};

const billingApi = {
  subscriptions: (p: SubscriptionsQuery = {}) =>
    read("page", () => {
      gate("billing.view");
      return subscriptionsPage(p);
    }, (): AdminSubscriptionsPage => ({ ...page<AdminSubscriptionRow>([]), counts: Object.fromEntries(ADMIN_SUB_FILTERS.map((f) => [f, 0])) as AdminSubscriptionsPage["counts"] })),
  subscription: (id: string) => {
    const get = () => {
      gate("billing.view");
      const w = adminDb().workspaces.find((x) => x.id === id);
      if (!w) throw new ApiError("That workspace has no subscription.", "not_found");
      return detailOf(w);
    };
    return read("page", get, get);
  },
  extendTrial: (id: string, input: { days: number; reason: string }) =>
    support(id, input.reason, "billing.trial_extended", (b) => {
      whole(input.days, 60, "days");
      need(actionsOf(b).extendTrial);
      const until = b.trialEndsAt! + input.days * DAY;
      return {
        detail: { days: input.days, from: iso(b.trialEndsAt), to: iso(until) },
        demo: () => demoSupport.extendTrial(input.days),
        other: () => Object.assign(b, { trialEndsAt: until, periodEnd: until, ...(b.cancelAt ? { cancelAt: until } : {}) }),
      };
    }),
  /** Ends the plan at the end of the trial or the paid period, like the customer's own Cancel. */
  cancelPlan: (id: string, reason: string) =>
    support(id, reason, "billing.plan_canceled", (b) => {
      need(actionsOf(b).cancel);
      const end = b.status === "trialing" ? b.trialEndsAt : b.periodEnd;
      return { detail: { plan: b.planId, endsAt: iso(end) }, demo: demoSupport.cancel, other: () => Object.assign(b, { cancelAt: end }) };
    }),
  resumePlan: (id: string, reason: string) =>
    support(id, reason, "billing.plan_resumed", (b) => {
      need(actionsOf(b).resume);
      return { detail: { plan: b.planId, wouldHaveEnded: iso(b.cancelAt) }, demo: demoSupport.resume, other: () => Object.assign(b, { cancelAt: null }) };
    }),
  /** Pays an invoice back, or a part of it (`amount` left out: everything not refunded yet). */
  refundInvoice: (id: string, input: { invoice: string; amount?: number; reason: string }) =>
    support(id, input.reason, "billing.refunded", (b) => {
      const inv = b.invoices.find((i) => i.number === input.invoice);
      if (!inv) throw new ApiError("That invoice doesn't exist in this workspace.", "not_found");
      const currency = getDb().billing.currency;
      const r = refundAmount({ ...inv, currency }, input.amount);
      if ("problem" in r) throw new ApiError(r.problem, "invalid", { amount: r.problem });
      return {
        detail: { invoice: inv.number, amount: r.amount, of: inv.amount, currency },
        demo: () => demoSupport.refund(inv.number, r.amount),
        other: () => void (inv.refunded = Math.round((inv.refunded + r.amount) * 100) / 100),
      };
    }),
  grantPosts: (id: string, input: { posts: number; reason: string }) =>
    support(id, input.reason, "billing.posts_granted", (b) => {
      whole(input.posts, 500, "posts");
      need(actionsOf(b).grantPosts);
      return {
        detail: { posts: input.posts },
        demo: () => demoSupport.grant(input.posts),
        other: () => {
          b.topup += input.posts;
          b.credits.unshift({ at: now(), delta: input.posts, reason: "adjust" });
        },
      };
    }),
};

/* ---------- plans and the free trial ---------- */

const valuesOf = (p: Plan): PlanEdit => ({ month: p.month, year: p.year, posts: p.posts, workspaces: p.workspaces, seats: p.seats, gates: [...p.gates], features: [...p.features] });
const editRow = (p: Plan): PlanEditRow => ({ ...valuesOf(p), id: p.id, name: p.name });
const standardOf = (id: string) => valuesOf(F.plans.find((p) => p.id === id)!);

function plansPage(): AdminPlans {
  const a = adminDb();
  const { currency, locale, taxNote, localNote } = getDb().billing;
  return {
    plans: getDb().plans.map((p) => ({
      ...valuesOf(p), id: p.id, name: p.name, for: p.for, popular: !!p.popular, editedAt: iso(a.planEditedAt[p.id] ?? null),
      subscribers: a.workspaces.map(billingOf).filter((b) => b.planId === p.id && LIVE.includes(b.status)).length, standard: standardOf(p.id),
    })),
    billing: { currency, locale, taxNote, localNote },
    trial: { ...trialEditOf(mockSettings().trial), editedAt: iso(systemDb().rows.trial?.at ?? null), standard: trialEditOf(TRIAL) },
  };
}

const refuseFields = (problems: Partial<Record<string, string>>) => {
  const fields = Object.fromEntries(Object.entries(problems).filter((x): x is [string, string] => !!x[1]));
  if (Object.keys(fields).length) throw new ApiError("Some values can't be saved. Check the marked fields.", "invalid", fields);
};
const planOf = (id: string) => {
  const p = getDb().plans.find((x) => x.id === id);
  if (!p) throw new ApiError("That plan doesn't exist.", "not_found");
  return p;
};

const plansApi = {
  plans: () => {
    const get = () => {
      gate("plans.manage");
      return plansPage();
    };
    return read("page", get, get);
  },
  updatePlan: (id: string, input: PlanEdit & { reason: string }) =>
    adminWrite(() => {
      gate("plans.manage");
      const { reason, ...edit } = input;
      const why = reasonOk(reason);
      const p = planOf(id);
      refuseFields(planEditProblems({ ...edit, id, name: p.name }, getDb().plans.map(editRow)));
      const next = cleanPlanEdit(edit);
      const changes = changedFields<Record<string, unknown>>(valuesOf(p), next);
      if (!Object.keys(changes).length) return plansPage();
      Object.assign(p, next);
      adminDb().planEditedAt[id] = now();
      audit("plans.manage", "plan.changed", "plan", id, p.name, why, { changes, currency: getDb().billing.currency });
      return plansPage();
    }),
  resetPlan: (id: string, reason: string) =>
    adminWrite(() => {
      gate("plans.manage");
      const why = reasonOk(reason);
      const p = planOf(id);
      if (!adminDb().planEditedAt[id]) return plansPage();
      const std = standardOf(id);
      const problems = Object.values(planEditProblems({ ...std, id, name: p.name }, getDb().plans.map(editRow)));
      if (problems.length) throw new ApiError(`The standard values don't fit the other plans now: ${problems[0]} Change the other plan first.`, "conflict");
      const changes = changedFields<Record<string, unknown>>(valuesOf(p), std);
      Object.assign(p, std);
      delete adminDb().planEditedAt[id];
      audit("plans.manage", "plan.reset", "plan", id, p.name, why, { changes, currency: getDb().billing.currency });
      return plansPage();
    }),
  updateTrial: (input: TrialEdit & { reason: string }) =>
    adminWrite(() => {
      gate("plans.manage");
      const { reason, ...edit } = input;
      const why = reasonOk(reason);
      refuseFields(trialEditProblems(edit));
      const next = cleanTrialEdit(edit);
      const changes = changedFields<Record<string, unknown>>(trialEditOf(mockSettings().trial), next);
      if (!Object.keys(changes).length) return plansPage();
      systemDb().rows.trial = { value: next, at: now() };
      audit("plans.manage", "trial.changed", "setting", "trial", "Free trial", why, { changes });
      return plansPage();
    }),
  resetTrial: (reason: string) =>
    adminWrite(() => {
      gate("plans.manage");
      const why = reasonOk(reason);
      if (!systemDb().rows.trial) return plansPage();
      const changes = changedFields<Record<string, unknown>>(trialEditOf(mockSettings().trial), trialEditOf(TRIAL));
      delete systemDb().rows.trial;
      audit("plans.manage", "trial.reset", "setting", "trial", "Free trial", why, { changes });
      return plansPage();
    }),
};

/* ---------- AI usage and cost ---------- */

/* Made-up usage that adds up: each workspace's 30-day cost (mocks/admin.ts `aiCost30d`) spread over the days it existed,
   then split into models and agents by fixed shares. */
const MODELS = [
  { model: "claude-haiku-5-5", provider: "anthropic", share: 0.44, perCall: 0.004 },
  { model: "claude-sonnet-5-5", provider: "anthropic", share: 0.51, perCall: 0.09 },
  { model: "photoroom-cutout", provider: "photoroom", share: 0.05, perCall: 0.02 },
];
const TASKS = [
  { task: "research.run", share: 0.41, perCall: 0.11 },
  { task: "post.generate", share: 0.2, perCall: 0.006 },
  { task: "trend.check", share: 0.1, perCall: 0.05 },
  { task: "plan.week", share: 0.08, perCall: 0.02 },
  { task: "learn.lessons", share: 0.06, perCall: 0.02 },
  { task: "post.review", share: 0.05, perCall: 0.002 },
  { task: "image.cutout", share: 0.05, perCall: 0.02 },
  { task: "chat.reply", share: 0.03, perCall: 0.003 },
  { task: "comment.reply", share: 0.02, perCall: 0.002 },
];
/** One customer worked a lot today: the demo's cost alert. */
const BUSY = { id: "ws-g12", usd: 2.35 };
const usd = (v: number) => Math.round(v * 1e4) / 1e4;
const dayStart = (d: string) => Date.parse(`${d}T00:00:00Z`);

function costOn(w: MockAdminWorkspace, d: string): number {
  const at = dayStart(d);
  if (at + DAY <= w.createdAt || at > now()) return 0;
  if (w.id === BUSY.id && d === utcDay(new Date(now()))) return BUSY.usd;
  const age = Math.max(1, Math.min(30, Math.ceil((now() - w.createdAt) / DAY)));
  const n = Math.round(at / DAY) + [...w.id].reduce((h, c) => h * 31 + c.charCodeAt(0), 7);
  // busier on some days than on others, the same each time
  return (w.aiCost30d / age) * (0.55 + ((n * 7919) % 90) / 100);
}
const daysOf = (from: string, to: string) => fillDays(from, to, []).map((x) => x.day);

export function aiToday() {
  const d = utcDay(new Date(now()));
  const ws = adminDb().workspaces.map((w) => ({ id: w.id, name: nameOf(w), usd: usd(costOn(w, d)) }));
  const totalUsd = usd(ws.reduce((s, w) => s + w.usd, 0));
  return { day: d, cost: totalUsd, limits: mockSettings().aiAlerts, alerts: aiCostAlerts(mockSettings().aiAlerts, d, { totalUsd, workspaces: ws }) };
}

function aiPage(q: AiQuery): AdminAi {
  const range = aiRange(q, new Date(now()));
  if ("problem" in range) throw new ApiError(range.problem, "invalid", { range: range.problem });
  const days = daysOf(range.from, range.to);
  const rows = adminDb().workspaces.map((w) => {
    const active = days.filter((d) => costOn(w, d) > 0);
    const cost = active.reduce((s, d) => s + costOn(w, d), 0);
    const posts = Math.round((w.postsThisPeriod * active.length) / 30);
    return { id: w.id, name: nameOf(w), calls: Math.round(cost / 0.02), cost: usd(cost), posts, perPost: posts ? usd(cost / posts) : null };
  }).filter((w) => w.cost > 0).sort((a, b) => b.cost - a.cost);
  const total = rows.reduce((s, w) => s + w.cost, 0);
  const posts = rows.reduce((s, w) => s + w.posts, 0);
  const calls = MODELS.map((m) => Math.round((total * m.share) / m.perCall));
  const all = calls.reduce((s, n) => s + n, 0);
  return {
    from: range.from, to: range.to, currency: AI_COST_CURRENCY,
    total: { cost: usd(total), calls: all, inputTokens: all * 5200, outputTokens: all * 640, posts, perPost: posts ? usd(total / posts) : null },
    daily: days.map((d) => ({ day: d, cost: usd(adminDb().workspaces.reduce((s, w) => s + costOn(w, d), 0)) })),
    byModel: total ? MODELS.map((m, i) => ({ model: m.model, provider: m.provider, calls: calls[i], cost: usd(total * m.share) })).sort((a, b) => b.cost - a.cost) : [],
    byTask: total ? TASKS.map((t) => ({ task: t.task, calls: Math.max(1, Math.round((total * t.share) / t.perCall)), cost: usd(total * t.share) })) : [],
    workspaces: rows.slice(0, 20), workspaceCount: rows.length, today: aiToday(),
  };
}

const aiApi = {
  ai: (q: AiQuery = {}) =>
    read("page", () => {
      gate("ai.view");
      return aiPage(q);
    }, () => {
      gate("ai.view");
      const p = aiPage(q);
      return { ...p, total: { cost: 0, calls: 0, inputTokens: 0, outputTokens: 0, posts: 0, perPost: null }, daily: p.daily.map((d) => ({ ...d, cost: 0 })), byModel: [], byTask: [], workspaces: [], workspaceCount: 0, today: { ...p.today, cost: 0, alerts: [] } };
    }),
};

/* ---------- system health ---------- */

const MIN_VERSION = "1.0.0";
const HEALTH_DAYS = 7;

function systemPage(): AdminSystem {
  const a = adminDb();
  const t = now();
  const jobsOf = (queue: string, list: "failed" | "stuck") => a.jobs.filter((j) => j.queue === queue && j.list === list);
  const failures = a.workspaces.flatMap((w) => w.failures).filter((f) => f.at > t - HEALTH_DAYS * DAY);
  const reasons = new Map<string, number>();
  for (const f of failures) reasons.set(f.note, (reasons.get(f.note) ?? 0) + 1);
  const platforms = registry.enabled().map((m) => m.id as string);
  const paired = a.workspaces.flatMap((w) => (w.extension ? [w.extension] : []));
  const versions = [...new Set(paired.map((e) => e.version))].sort((x, y) => y.localeCompare(x, "en", { numeric: true }));
  return {
    at: new Date(t).toISOString(),
    queues: SYSTEM_QUEUES.map((q) => {
      const n = a.queues[q.name] ?? { waiting: 0, active: 0, delayed: 0 };
      const stuck = jobsOf(q.name, "stuck");
      return { name: q.name, label: q.label, ...n, failed: jobsOf(q.name, "failed").length, stuck: stuck.length, oldestWaitingAt: stuck.length ? iso(Math.min(...stuck.map((j) => j.at))) : n.waiting ? iso(t - 20_000) : null };
    }),
    queuesNote: null,
    publishing: {
      days: HEALTH_DAYS,
      platforms: platforms.map((platform) => ({ platform, published: a.workspaces.filter((w) => w.accounts.some((x) => x.platform === platform)).reduce((s, w) => s + Math.round(w.postsThisPeriod / 4), 0), failed: failures.filter((f) => f.platform === platform).length })),
      reasons: [...reasons].map(([note, n]) => ({ note, n })).sort((x, y) => y.n - x.n).slice(0, 5),
    },
    extension: {
      connected: paired.filter((e) => e.online).length, paired: paired.length, minVersion: MIN_VERSION,
      versions: versions.map((version) => ({ version, paired: paired.filter((e) => e.version === version).length, connected: paired.filter((e) => e.version === version && e.online).length, outdated: deviceOutdated(version, MIN_VERSION) })),
    },
    errors: [
      { id: "failed_posts", d1: failures.filter((f) => f.at > t - DAY).length, d7: failures.length },
      { id: "ai_runs", d1: 1, d7: 3 },
      { id: "telegram", d1: 0, d7: 1 },
      { id: "billing_events", d1: 0, d7: 0 },
    ],
  };
}

const known = (queue: string) => {
  if (!SYSTEM_QUEUES.some((q) => q.name === queue)) throw new ApiError("There's no queue with that name.", "invalid", { queue: "unknown" });
};
function jobAction(input: JobAction, action: "job.retried" | "job.removed") {
  return adminWrite((): { done: true } => {
    const { a } = gate("system.manage");
    const why = reasonOk(input.reason);
    known(input.queue);
    const job = a.jobs.find((j) => j.queue === input.queue && j.id === input.job);
    if (!job) throw new ApiError("That job is gone: it was run again or removed.", "not_found");
    if (job.list !== "failed") throw new ApiError("This job isn't failed any more: it is waiting.", "conflict");
    audit("system.manage", action, "job", job.id, `${queueLabel(job.queue)}: ${job.name}`, why, { queue: job.queue, job: job.id, attempts: job.attempts, error: job.reason, ...job.refs });
    // in the demo a job that runs again works this time
    a.jobs = a.jobs.filter((j) => j !== job);
    return { done: true };
  });
}

const systemApi = {
  system: () => {
    const get = () => {
      gate("system.view");
      return systemPage();
    };
    return read("page", get, get);
  },
  /** One queue's failed jobs (newest first) or stuck ones (longest first). */
  jobs: (q: JobsQuery) =>
    read("page", (): AdminJobsPage => {
      const { a } = gate("system.view");
      known(q.queue);
      const list = q.list ?? "failed";
      const rows = a.jobs.filter((j) => j.queue === q.queue && j.list === list).sort((x, y) => (list === "failed" ? y.at - x.at : x.at - y.at));
      return page(rows.map((j) => ({ queue: j.queue, id: j.id, name: j.name, attempts: j.attempts, createdAt: iso(j.createdAt)!, at: iso(j.at), reason: j.reason, refs: j.refs })), q.page);
    }, (): AdminJobsPage => ({ items: [], page: 1, pageSize: PAGE, total: 0 })),
  retryJob: (input: JobAction) => jobAction(input, "job.retried"),
  removeJob: (input: JobAction) => jobAction(input, "job.removed"),
};

/* ---------- settings, switches and announcements ---------- */

const ON_THE_SERVER: string[] = ["billing_provider", "ai_provider", "google_sign_in", "telegram"];

function audienceLabel(a: { audience: string; audienceId: string | null }): string {
  if (a.audience === "all") return "Everyone";
  if (a.audience === "plan") return getDb().plans.find((p) => p.id === a.audienceId)?.name ?? "A plan that is gone";
  const w = adminDb().workspaces.find((x) => x.id === a.audienceId);
  return w ? nameOf(w) : "A workspace that is gone";
}

function settingsPage(): AdminSettings {
  const s = mockSettings();
  const a = adminDb();
  const at = new Date(now());
  const { languages: own, region } = getDb().workspace;
  // every demo customer writes in the demo shop's main language; the demo shop in all of its own
  const inLanguage = (code: string) => ((own.captions as string[]).includes(code) ? 1 : 0) + (code === own.default ? a.workspaces.length - 1 : 0);
  return {
    at: at.toISOString(),
    switches: SWITCHES.map((x) => ({ id: x.id, on: s.switches[x.id], server: true })),
    server: SERVER_FLAGS.map((f) => ({ id: f.id, on: ON_THE_SERVER.includes(f.id) })),
    captionLanguages: languages.list().map((l) => ({ code: l.code, name: l.name, native: l.native, state: !l.captions ? "coming" : s.captionsOff.includes(l.code) ? "off" : "on", workspaces: inLanguage(l.code) })),
    markets: markets.list().map((m) => ({ id: m.id, name: m.name, state: !markets.enabled().includes(m) ? "coming" : s.marketsOff.includes(m.id) ? "off" : "on", fixed: !!m.default, countries: m.regions.length, workspaces: m.id === region.market ? a.workspaces.length : 0 })),
    aiAlerts: s.aiAlerts,
    announcements: [...systemDb().announcements].sort((x, y) => y.startsAt.localeCompare(x.startsAt)).map((x) => ({ ...x, audienceLabel: audienceLabel(x), state: announcementState(x, at) })),
  };
}

/** What each part of a change is stored under, with its values before and after (only what really changes). */
function changesOf(cur: SystemSettings, p: SettingsPatch): { key: SettingKey; value: unknown; changes: Record<string, unknown> }[] {
  const out: { key: SettingKey; value: unknown; changes: Record<string, unknown> }[] = [];
  const add = (key: SettingKey, value: unknown, changes: Record<string, unknown>) => {
    if (Object.keys(changes).length) out.push({ key, value, changes });
  };
  if (p.switches) {
    const next = { ...cur.switches, ...p.switches };
    add("switches", next, changedFields(cur.switches, next));
  }
  if (p.captionsOff) add("captions_off", p.captionsOff, changedFields<Record<string, unknown>>({ captionsOff: cur.captionsOff }, { captionsOff: languages.captionLanguages().map((l) => l.code as string).filter((c) => p.captionsOff!.includes(c)) }));
  if (p.marketsOff) add("markets_off", p.marketsOff, changedFields<Record<string, unknown>>({ marketsOff: cur.marketsOff }, { marketsOff: markets.enabled().map((m) => m.id as string).filter((id) => p.marketsOff!.includes(id)) }));
  if (p.aiAlerts) add("ai_alerts", p.aiAlerts, changedFields(cur.aiAlerts, p.aiAlerts));
  return out;
}

const short = (text: string) => (text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text);
/** The checked banner, ready to store. */
function checked(input: AnnouncementInput): AnnouncementEdit {
  const edit: AnnouncementEdit = { text: input.text.trim(), level: input.level, audience: input.audience, audienceId: input.audience === "all" ? null : input.audienceId || null, startsAt: new Date(input.startsAt).toISOString(), endsAt: input.endsAt ? new Date(input.endsAt).toISOString() : null };
  const problems: Record<string, string> = { ...announcementProblems(edit) };
  if (edit.audienceId && !problems.audienceId) {
    const there = edit.audience === "plan" ? getDb().plans.some((p) => p.id === edit.audienceId) : adminDb().workspaces.some((w) => w.id === edit.audienceId);
    if (!there) problems.audienceId = edit.audience === "plan" ? "That plan doesn't exist." : "That workspace doesn't exist.";
  }
  const first = Object.values(problems)[0];
  if (first) throw new ApiError(first, "invalid", problems);
  return edit;
}
const bannerOf = (id: string) => {
  const a = systemDb().announcements.find((x) => x.id === id);
  if (!a) throw new ApiError("That announcement no longer exists.", "not_found");
  return a;
};

const settingsApi = {
  settings: () => {
    const get = () => {
      gate("settings.manage");
      return settingsPage();
    };
    return read("page", get, get);
  },
  updateSettings: (patch: SettingsPatch) =>
    adminWrite(() => {
      gate("settings.manage");
      const why = reasonOk(patch.reason);
      const problems = registryProblems({ ...(patch.captionsOff ? { captionsOff: patch.captionsOff } : {}), ...(patch.marketsOff ? { marketsOff: patch.marketsOff } : {}) });
      const first = Object.values(problems)[0];
      if (first) throw new ApiError(first, "invalid", problems as Record<string, string>);
      const parts = changesOf(mockSettings(), patch);
      if (!parts.length) return settingsPage();
      for (const p of parts) systemDb().rows[p.key] = { value: p.value, at: now() };
      audit("settings.manage", "settings.changed", "setting", parts.map((p) => p.key).join(","), "Product settings", why, { changes: Object.assign({}, ...parts.map((p) => p.changes)) });
      return settingsPage();
    }),
  createAnnouncement: (input: AnnouncementInput) =>
    adminWrite(() => {
      const { a } = gate("settings.manage");
      const why = reasonOk(input.reason);
      const edit = checked(input);
      const id = `an-${++a.seq}`;
      systemDb().announcements.push({ id, ...edit, updatedAt: iso(now())! });
      audit("settings.manage", "announcement.created", "announcement", id, short(edit.text), why, { ...edit });
      return settingsPage();
    }),
  updateAnnouncement: (id: string, input: AnnouncementInput) =>
    adminWrite(() => {
      gate("settings.manage");
      const why = reasonOk(input.reason);
      const row = bannerOf(id);
      const edit = checked(input);
      const before: AnnouncementEdit = { text: row.text, level: row.level, audience: row.audience, audienceId: row.audienceId, startsAt: row.startsAt, endsAt: row.endsAt };
      const changes = changedFields<Record<string, unknown>>(before, edit);
      if (!Object.keys(changes).length) return settingsPage();
      Object.assign(row, edit, { updatedAt: iso(now())! });
      audit("settings.manage", "announcement.changed", "announcement", id, short(edit.text), why, { changes });
      return settingsPage();
    }),
  deleteAnnouncement: (id: string, reason: string) =>
    adminWrite(() => {
      gate("settings.manage");
      const why = reasonOk(reason);
      const row = bannerOf(id);
      systemDb().announcements = systemDb().announcements.filter((x) => x.id !== id);
      audit("settings.manage", "announcement.deleted", "announcement", id, short(row.text), why, { text: row.text, level: row.level, audience: row.audience, audienceId: row.audienceId });
      return settingsPage();
    }),
};

export const adminBusinessApi = { ...billingApi, ...plansApi, ...aiApi, ...systemApi, ...settingsApi };
