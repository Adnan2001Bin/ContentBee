/* (AD2) The admin dashboard, part 2, on the real API: who may open and change what, billing through the payment provider
   (extend a trial, cancel, keep, refund, extra posts), the plan editor (a migrate keeps edits, customers keep their
   price), the free trial's settings, AI cost and its alerts, system health with real job queues, the settings and
   switches customers feel, and the announcement banners. Every change needs a reason and leaves an audit row. */
import { randomUUID } from "node:crypto";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_QUEUE } from "@contentbee/ai";
import { sweep, type BillingDeps } from "@contentbee/billing";
import { billingRepo, schema, settingsRepo, syncPlans, totpFromUri, withSystem, withWorkspace } from "@contentbee/db";
import { makeAccount, makePost, makeWorkspace } from "@contentbee/db/testing";
import { QUEUE } from "@contentbee/engine";
import {
  AdminAiSchema, AdminJobsPageSchema, AdminOverviewSchema, AdminPlansSchema, adminRoutes, AdminSettingsSchema, AdminSubscriptionDetailSchema, AdminSubscriptionsPageSchema,
  AdminSystemSchema, AnnouncementSchema, BillingViewSchema, PlansOutSchema, PublicSettingsSchema,
} from "@contentbee/shared/contract";
import { plans as standard } from "@contentbee/shared/fixtures";
import { markets } from "@contentbee/shared/markets/registry";
import { registry } from "@contentbee/shared/platforms/registry";
import { ADMIN_PERMISSIONS } from "@contentbee/shared/rules/admin-permissions";
import { TRIAL } from "@contentbee/shared/rules/billing";
import { trialEditOf } from "@contentbee/shared/rules/plan-edit";
import { SYSTEM_QUEUES } from "@contentbee/shared/rules/system-queues";
import { BullQueueAdmin, QUEUES_DOWN_TEXT } from "../admin/queues";
import { TELEGRAM_QUEUE } from "../telegram/queue";
import { billingTools } from "../testing/billing";
import { Agent, makeHarness, ORIGIN, signUp, type Harness } from "../testing/harness";
import { staffTools } from "../testing/staff";

const run = process.env.TEST_INFRA === "1";
const UUID = "0190f3a1-0000-7000-8000-000000000002";
const DAY = 864e5;
const WHY = { reason: "Customer asked, ticket 1204" };

describe.skipIf(!run)("admin dashboard, part 2 (AD2)", () => {
  let h: Harness;
  let redis: Redis;
  let queues: BullQueueAdmin;
  const prefix = `cb-test-${process.pid}-${Date.now().toString(36)}`;
  const { readyStaff, auditFor } = staffTools(() => h);
  const { subscribe, trialOwner } = billingTools(() => h);
  type Staff = Awaited<ReturnType<typeof readyStaff>>;
  let boss: Staff;
  let billing: Staff;
  let support: Staff;
  let reader: Staff;

  beforeAll(async () => {
    redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6380", { maxRetriesPerRequest: null });
    queues = new BullQueueAdmin({ connection: redis, prefix });
    h = await makeHarness({ billing: { devTools: true }, browser: {}, system: { queues, bounds: { weekly_research: false }, flags: { google_sign_in: true } } });
    boss = await readyStaff("super_admin");
    billing = await readyStaff("billing");
    support = await readyStaff("support");
    reader = await readyStaff("read_only");
  });
  afterAll(async () => {
    await queues?.close();
    for (const q of SYSTEM_QUEUES) {
      const x = new Queue(q.name, { connection: redis, prefix });
      await x.obliterate({ force: true });
      await x.close();
    }
    await redis?.quit();
    await h?.close();
  });
  let base: Date;
  beforeEach(() => {
    base = h.clock.now();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    h.clock.set(base);
  });
  /** Later: the clock moves, and the staff member enters a new code (the last one is older than 12 hours). */
  async function later(s: Staff, at: number) {
    h.clock.set(new Date(at));
    expect((await s.agent.post("/v1/admin/2fa/verify", { code: totpFromUri(s.totpUri) })).statusCode).toBe(200);
  }

  const detail = (body: string) => AdminSubscriptionDetailSchema.parse(JSON.parse(body));
  const customerBilling = async (a: Agent) => BillingViewSchema.parse((await a.get("/v1/billing")).json());
  const publicPlans = async () => PlansOutSchema.parse((await new Agent(h.app).get("/v1/public/plans")).json());
  const publicSettings = async () => PublicSettingsSchema.parse((await new Agent(h.app).get("/v1/public/settings")).json());
  const activity = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => s.tx.select().from(schema.auditEvents).where(eq(schema.auditEvents.workspaceId, ws)))).filter((r) => r.actorLabel === "ContentBee support");
  const notices = async (ws: string) => (await withWorkspace(h.db.db, ws, (s) => s.tx.select().from(schema.notifications).where(eq(schema.notifications.workspaceId, ws)))).filter((n) => n.kind === "billing").map((n) => n.text);

  /* ---------- who may do what ---------- */

  const newPages: Record<string, string> = {
    "admin.subscriptions": "billing.view", "admin.subscription": "billing.view", "admin.extendTrial": "billing.manage", "admin.cancelPlan": "billing.manage", "admin.resumePlan": "billing.manage", "admin.refundInvoice": "billing.manage", "admin.grantPosts": "billing.manage",
    "admin.plans": "plans.manage", "admin.updatePlan": "plans.manage", "admin.resetPlan": "plans.manage", "admin.updateTrial": "plans.manage", "admin.resetTrial": "plans.manage",
    "admin.ai": "ai.view",
    "admin.system": "system.view", "admin.jobs": "system.view", "admin.retryJob": "system.manage", "admin.removeJob": "system.manage",
    "admin.settings": "settings.manage", "admin.updateSettings": "settings.manage", "admin.createAnnouncement": "settings.manage", "admin.updateAnnouncement": "settings.manage", "admin.deleteAnnouncement": "settings.manage",
  };

  it("every new route: 404 for customers and visitors, 403 naming the permission for staff without it, a reason for every change", async () => {
    const added = adminRoutes.filter((r) => r.id in newPages);
    expect(added.map((r) => [r.id, r.permission]).sort()).toEqual(Object.entries(newPages).sort());
    const customer = await signUp(h.app);
    for (const r of added) {
      const url = r.path.replace(":id", UUID);
      const body = r.method === "GET" ? undefined : {};
      for (const a of [customer.agent, new Agent(h.app)]) expect((await a.call(r.method, url, body)).statusCode, r.id).toBe(404);
      // the Billing, Support and Read-only roles: allowed to see what their role says, never more
      for (const s of [billing, support, reader]) {
        const role = s === billing ? "billing" : s === support ? "support" : "read_only";
        const allowed = { billing: ["billing.view", "billing.manage"], support: ["billing.view", "system.view"], read_only: ["billing.view", "ai.view", "system.view"] }[role]!.includes(r.permission);
        const res = await s.agent.call(r.method, url, body);
        if (allowed) expect(res.statusCode, `${role} ${r.id}`).not.toBe(403);
        else {
          expect(res.statusCode, `${role} ${r.id}`).toBe(403);
          expect(res.json().error.fields).toEqual({ permission: r.permission });
          expect(res.json().error.message).toContain(ADMIN_PERMISSIONS.find((p) => p.key === r.permission)!.label);
        }
      }
      // a change without a reason is refused before anything happens
      if (r.method !== "GET") {
        const res = await boss.agent.call(r.method, url, body);
        expect(res.statusCode, r.id).toBe(422);
        expect(Object.keys(res.json().error.fields), r.id).toContain("reason");
      }
    }
  });

  /* ---------- billing ---------- */

  it("subscriptions: search, filters and counts; one customer's page shows the card's last four digits, never more", async () => {
    const a = await trialOwner({ name: "Zelda Payer", card: "4242 4242 4242 4242" });
    const list = AdminSubscriptionsPageSchema.parse((await billing.agent.get(`/v1/admin/billing?q=${encodeURIComponent(a.email)}`)).json());
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ workspaceId: a.ownWorkspace, owner: { name: "Zelda Payer", email: a.email }, plan: { id: "growth", name: "Growth" }, status: "trialing", cycle: "month", price: 49, currency: "USD", card: "Visa ending 4242" });
    expect(list.counts.trialing).toBeGreaterThan(0);
    const active = AdminSubscriptionsPageSchema.parse((await billing.agent.get(`/v1/admin/billing?status=active&q=${encodeURIComponent(a.email)}`)).json());
    expect(active.items).toEqual([]);

    const res = await support.agent.get(`/v1/admin/billing/${a.ownWorkspace}`);
    const v = detail(res.body);
    expect(v).toMatchObject({ status: "trialing", card: "Visa ending 4242", cardExpires: "12/30", invoices: [], credits: { balance: 0, rows: [] }, posts: { plan: 15, used: 0, topup: 0, left: 15 }, pending: null });
    expect(v.actions).toMatchObject({ extendTrial: null, cancel: null, grantPosts: null });
    expect(v.actions.resume).toMatch(/isn't set to end/);
    for (const body of [res.body, JSON.stringify(list)]) {
      expect(body).not.toContain("4242 4242");
      expect(body).not.toMatch(/customerId|subscriptionId|fingerprint|cvc|session/i);
    }
    // a workspace that never got a subscription, and one that doesn't exist
    const bare = await makeWorkspace(h.db.db);
    for (const id of [bare.id, UUID, "not-an-id"]) expect((await billing.agent.get(`/v1/admin/billing/${id}`)).statusCode, id).toBe(404);
  });

  it("extend a trial: the provider moves it, the customer is told, reminded again and charged on the new day", async () => {
    const start = h.clock.now().getTime();
    const deps: BillingDeps = { db: h.db.db, clock: h.clock, provider: h.billing!, appOrigin: ORIGIN, mailer: { send: (m) => h.email.send({ ...m }) } };
    const a = await trialOwner();
    const extend = vi.spyOn(h.billing!, "extendTrial");
    // 3 days before the end: the first reminder goes out
    await later(billing, start + 11 * DAY);
    await sweep(deps, a.ownWorkspace);
    const reminders = async () => (await notices(a.ownWorkspace)).filter((t) => /trial ends/i.test(t));
    expect(await reminders()).toHaveLength(1);

    const res = await billing.agent.post(`/v1/admin/billing/${a.ownWorkspace}/extend-trial`, { days: 7, ...WHY });
    expect(res.statusCode, res.body).toBe(200);
    expect(extend).toHaveBeenCalledTimes(1);
    const v = detail(res.body);
    expect(Date.parse(v.trialEndsAt!) - start).toBe(21 * DAY);
    await later(boss, start + 11 * DAY);
    const row = (await auditFor(boss.agent, a.ownWorkspace))[0];
    expect(row).toMatchObject({ action: "billing.trial_extended", permission: "billing.manage", targetType: "workspace", reason: WHY.reason, detail: { days: 7, from: new Date(start + 14 * DAY).toISOString(), to: new Date(start + 21 * DAY).toISOString() } });
    expect(row.staff.id).toBe(billing.userId);
    expect((await activity(a.ownWorkspace)).map((r) => r.action)).toEqual(["billing.trial_extended"]);
    expect((await notices(a.ownWorkspace)).some((t) => /extended your free trial/.test(t))).toBe(true);

    // the old end passes without a charge; the reminder comes again 3 days before the new one; then it is charged
    h.clock.set(new Date(start + 15 * DAY));
    await sweep(deps, a.ownWorkspace);
    expect((await customerBilling(a.agent)).state).toBe("trialing");
    h.clock.set(new Date(start + 18 * DAY));
    await sweep(deps, a.ownWorkspace);
    expect(await reminders()).toHaveLength(2);
    h.clock.set(new Date(start + 21 * DAY + 60_000));
    await sweep(deps, a.ownWorkspace);
    const paid = await customerBilling(a.agent);
    expect(paid.state).toBe("active");
    expect(paid.invoices[0]).toMatchObject({ amount: 49, status: "paid" });

    // not on a trial any more: refused with the reason, and nothing is written
    await later(billing, start + 21 * DAY + 120_000);
    await later(boss, start + 21 * DAY + 120_000);
    const before = (await auditFor(boss.agent, a.ownWorkspace)).length;
    const no = await billing.agent.post(`/v1/admin/billing/${a.ownWorkspace}/extend-trial`, { days: 7, ...WHY });
    expect(no.statusCode).toBe(409);
    expect(no.json().error.message).toMatch(/Only a running free trial/);
    expect((await billing.agent.post(`/v1/admin/billing/${a.ownWorkspace}/extend-trial`, { days: 61, ...WHY })).statusCode).toBe(422);
    expect(extend).toHaveBeenCalledTimes(1);
    expect((await auditFor(boss.agent, a.ownWorkspace)).length).toBe(before);
  });

  it("cancel and keep a plan: at the end of the period, through the provider", async () => {
    const a = await trialOwner();
    const cancel = vi.spyOn(h.billing!, "cancel");
    const resume = vi.spyOn(h.billing!, "resume");
    const off = await billing.agent.post(`/v1/admin/billing/${a.ownWorkspace}/cancel`, WHY);
    expect(off.statusCode, off.body).toBe(200);
    expect(cancel).toHaveBeenCalledTimes(1);
    const v = detail(off.body);
    expect(v.cancelAt).toBe(v.trialEndsAt);
    expect(v.actions).toMatchObject({ resume: null, cancel: expect.stringMatching(/already set to end/) });
    expect((await customerBilling(a.agent)).billing.cancelAt).toBeTruthy();
    expect((await billing.agent.post(`/v1/admin/billing/${a.ownWorkspace}/cancel`, WHY)).statusCode).toBe(409);
    const ending = AdminSubscriptionsPageSchema.parse((await billing.agent.get(`/v1/admin/billing?status=ending&q=${a.ownWorkspace}`)).json());
    expect(ending.items.map((x) => x.workspaceId)).toEqual([a.ownWorkspace]);

    const on = await billing.agent.post(`/v1/admin/billing/${a.ownWorkspace}/resume`, WHY);
    expect(on.statusCode, on.body).toBe(200);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(detail(on.body).cancelAt).toBeNull();
    expect((await auditFor(boss.agent, a.ownWorkspace)).map((r) => r.action)).toEqual(["billing.plan_resumed", "billing.plan_canceled"]);
    expect((await notices(a.ownWorkspace)).join(" ")).toMatch(/ContentBee support/);
  });

  it("refund: a part, then the rest, never more; shown to the customer; a provider's no leaves its own row", async () => {
    const a = await signUp(h.app);
    const { pay } = await subscribe(a.agent, { trial: false });
    expect(pay!.statusCode).toBe(200);
    const invoice = (await customerBilling(a.agent)).invoices[0];
    const refund = vi.spyOn(h.billing!, "refund");
    const url = `/v1/admin/billing/${a.ownWorkspace}/refund`;

    for (const amount of [50, 0.001]) {
      const no = await billing.agent.post(url, { invoice: invoice.id, amount, ...WHY });
      expect(no.statusCode, String(amount)).toBe(422);
      expect(no.json().error.fields.amount).toBeTruthy();
    }
    expect((await billing.agent.post(url, { invoice: "nope", ...WHY })).statusCode).toBe(404);
    expect(refund).not.toHaveBeenCalled();

    const part = await billing.agent.post(url, { invoice: invoice.id, amount: 9.5, ...WHY });
    expect(part.statusCode, part.body).toBe(200);
    expect(detail(part.body).invoices[0]).toMatchObject({ number: invoice.id, amount: 49, refunded: 9.5, status: "paid" });
    expect((await customerBilling(a.agent)).invoices[0]).toMatchObject({ refunded: 9.5 });
    expect((await billing.agent.post(url, { invoice: invoice.id, amount: 40, ...WHY })).statusCode).toBe(422);

    // the provider refuses: the audit has both rows, the invoice stays as it was
    refund.mockRejectedValueOnce(new Error("The bank refused this refund."));
    const failed = await billing.agent.post(url, { invoice: invoice.id, ...WHY });
    expect(failed.statusCode, failed.body).toBeGreaterThanOrEqual(400);
    const rows = await auditFor(boss.agent, a.ownWorkspace);
    expect(rows.slice(0, 2).map((r) => r.action)).toEqual(["billing.refunded_failed", "billing.refunded"]);
    expect(rows[0].reason).toBe(WHY.reason);
    expect(String(rows[0].detail!.error)).not.toBe("");
    expect((await customerBilling(a.agent)).invoices[0]).toMatchObject({ refunded: 9.5 });

    const rest = await billing.agent.post(url, { invoice: invoice.id, ...WHY });
    expect(rest.statusCode, rest.body).toBe(200);
    expect(refund).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 39.5, currency: "USD", reason: WHY.reason }));
    const v = detail(rest.body);
    expect(v.invoices[0].refunded).toBe(49);
    expect(v.actions.refund).toMatch(/no paid invoice/);
    // the plan goes on
    expect((await customerBilling(a.agent)).state).toBe("active");
  });

  it("extra posts: our own ledger, used after the plan's posts, no provider asked", async () => {
    const a = await trialOwner();
    const charge = vi.spyOn(h.billing!, "chargeOnce");
    expect((await billing.agent.post(`/v1/admin/billing/${a.ownWorkspace}/credits`, { posts: 501, ...WHY })).statusCode).toBe(422);
    const res = await billing.agent.post(`/v1/admin/billing/${a.ownWorkspace}/credits`, { posts: 10, ...WHY });
    expect(res.statusCode, res.body).toBe(200);
    expect(detail(res.body)).toMatchObject({ credits: { balance: 10, rows: [{ delta: 10, reason: "adjust" }] }, posts: { topup: 10, left: 25 } });
    expect(charge).not.toHaveBeenCalled();
    expect((await auditFor(boss.agent, a.ownWorkspace))[0]).toMatchObject({ action: "billing.posts_granted", detail: { posts: 10 } });
    expect((await customerBilling(a.agent)).posts).toMatchObject({ left: 25 });
  });

  /* ---------- plans and the trial ---------- */

  it("edit a plan: the pricing page changes at once, a migrate keeps it, people on the plan keep their price, and back to standard", async () => {
    const old = await signUp(h.app);
    await subscribe(old.agent, { trial: false });
    const before = AdminPlansSchema.parse((await boss.agent.get("/v1/admin/plans")).json());
    const g = before.plans.find((p) => p.id === "growth")!;
    expect(g).toMatchObject({ month: 49, year: 490, editedAt: null, standard: { month: 49 } });
    expect(g.subscribers).toBeGreaterThan(0);
    const values = { month: g.month, year: g.year, posts: g.posts, workspaces: g.workspaces, seats: g.seats, gates: g.gates, features: g.features };

    // the shared rules refuse what makes no sense, by field
    const bad = await boss.agent.patch("/v1/admin/plans/growth", { ...values, month: 9, seats: 0, ...WHY });
    expect(bad.statusCode).toBe(422);
    expect(Object.keys(bad.json().error.fields)).toEqual(expect.arrayContaining(["seats"]));
    expect((await boss.agent.patch("/v1/admin/plans/nope", { ...values, ...WHY })).statusCode).toBe(404);

    const edit = { ...values, month: 59, year: 590, posts: 120, features: ["Everything in Starter", "Priority support"] };
    const res = await boss.agent.patch("/v1/admin/plans/growth", { ...edit, ...WHY });
    expect(res.statusCode, res.body).toBe(200);
    const saved = AdminPlansSchema.parse(res.json()).plans.find((p) => p.id === "growth")!;
    expect(saved).toMatchObject({ month: 59, year: 590, posts: 120, features: edit.features, standard: { month: 49 } });
    expect(saved.editedAt).toBeTruthy();
    const row = (await auditFor(boss.agent, "growth"))[0];
    expect(row).toMatchObject({ action: "plan.changed", targetType: "plan", targetLabel: "Growth", reason: WHY.reason });
    expect(row.detail).toMatchObject({ changes: { month: { from: 49, to: 59 }, posts: { from: 90, to: 120 } } });
    expect(Object.keys((row.detail as { changes: object }).changes).sort()).toEqual(["features", "month", "posts", "year"]);

    // the public pricing page (and /start), at once, and after the next migrate
    for (const step of ["at once", "after a migrate"]) {
      expect((await publicPlans()).plans.find((p) => p.id === "growth"), step).toMatchObject({ month: 59, year: 590, posts: 120, features: edit.features });
      await h.db.db.transaction((tx) => syncPlans(tx));
    }
    // who had the plan pays the old price, with the new limits; who joins now pays the new one
    const kept = await customerBilling(old.agent);
    expect(kept).toMatchObject({ price: 49, currentPlan: "growth", posts: { plan: 120 } });
    expect(kept.nextCharge).toMatchObject({ amount: 49 });
    const fresh = await signUp(h.app);
    await subscribe(fresh.agent, { trial: false });
    expect(await customerBilling(fresh.agent)).toMatchObject({ price: 59, invoices: [{ amount: 59 }] });
    const list = AdminSubscriptionsPageSchema.parse((await billing.agent.get(`/v1/admin/billing?q=${encodeURIComponent(old.email)}`)).json());
    expect(list.items[0].price).toBe(49);
    // the renewal stays at the old price
    const start = h.clock.now().getTime();
    h.clock.set(new Date(start + 32 * DAY));
    await sweep({ db: h.db.db, clock: h.clock, provider: h.billing!, appOrigin: ORIGIN, mailer: { send: (m) => h.email.send({ ...m }) } }, old.ownWorkspace);
    expect((await customerBilling(old.agent)).invoices.map((i) => i.amount)).toEqual([49, 49]);
    h.clock.set(new Date(start));

    // saving the same values again writes nothing
    const rows = (await auditFor(boss.agent, "growth")).length;
    expect((await boss.agent.patch("/v1/admin/plans/growth", { ...edit, ...WHY })).statusCode).toBe(200);
    expect((await auditFor(boss.agent, "growth")).length).toBe(rows);

    const back = await boss.agent.post("/v1/admin/plans/growth/reset", { reason: "Offer is over" });
    expect(back.statusCode, back.body).toBe(200);
    const std = standard.find((p) => p.id === "growth")!;
    expect(AdminPlansSchema.parse(back.json()).plans.find((p) => p.id === "growth")).toMatchObject({ month: std.month, posts: std.posts, features: std.features, editedAt: null });
    expect((await auditFor(boss.agent, "growth"))[0]).toMatchObject({ action: "plan.reset", reason: "Offer is over" });
  });

  it("the free trial's settings: the public offer, a new checkout and its limits follow; a running trial keeps its end; reset", async () => {
    const running = await trialOwner();
    const end = (await customerBilling(running.agent)).trial!.endsOn;
    const t = trialEditOf(TRIAL);
    expect((await boss.agent.patch("/v1/admin/trial", { ...t, days: 1, ...WHY })).json().error.fields.days).toBeTruthy();
    const res = await boss.agent.patch("/v1/admin/trial", { ...t, days: 7, posts: 5, remindDays: [2], ...WHY });
    expect(res.statusCode, res.body).toBe(200);
    expect(AdminPlansSchema.parse(res.json()).trial).toMatchObject({ days: 7, posts: 5, remindDays: [2], standard: { days: TRIAL.days } });
    const offer = (await publicSettings()).trial;
    expect(offer).toMatchObject({ days: 7, posts: 5 });
    expect(JSON.stringify(offer)).not.toMatch(/ai|cap(?!tion)/i);

    const now = h.clock.now().getTime();
    const a = await trialOwner();
    const v = await customerBilling(a.agent);
    expect(v.trial).toMatchObject({ daysLeft: 7, posts: { of: 5 } });
    expect((await withWorkspace(h.db.db, a.ownWorkspace, (s) => billingRepo.subscription(s)))!.trialEndsAt!.getTime() - now).toBe(7 * DAY);
    expect(v.posts).toMatchObject({ plan: 5 });
    expect((await customerBilling(running.agent)).trial!.endsOn).toBe(end);

    const back = await boss.agent.post("/v1/admin/trial/reset", { reason: "Test is over" });
    expect(back.statusCode, back.body).toBe(200);
    expect((await publicSettings()).trial).toMatchObject({ days: TRIAL.days, posts: TRIAL.posts });
    expect((await auditFor(boss.agent, "trial")).map((r) => r.action)).toEqual(["trial.reset", "trial.changed"]);
  });

  /* ---------- AI cost ---------- */

  it("AI usage and cost by day, model, agent and workspace; the daily alerts show on the Overview", async () => {
    const w = await makeWorkspace(h.db.db, { name: "Heavy AI user" });
    const day = h.clock.now().toISOString().slice(0, 10);
    await withSystem(h.db.db, (s) =>
      s.tx.insert(schema.aiUsage).values(
        [["post.generate", "model-a", 1_500_000], ["research.run", "model-b", 1_000_000]].map(([task, model, micros]) => ({
          id: randomUUID(), workspaceId: w.id, task: task as string, provider: "fake", model: model as string, status: "recorded", costMicros: micros as number, estimateMicros: micros as number, inputTokens: 1000, outputTokens: 100, globalPeriod: day.slice(0, 7), at: new Date(`${day}T10:00:00Z`),
        })),
      ),
    );
    const view = AdminAiSchema.parse((await reader.agent.get("/v1/admin/ai")).json());
    expect(view.daily).toHaveLength(30);
    expect(view.daily.at(-1)).toEqual({ day, cost: 2.5 });
    expect(view.total).toMatchObject({ cost: 2.5, calls: 2 });
    expect(view.byModel.map((m) => [m.model, m.cost])).toEqual([["model-a", 1.5], ["model-b", 1]]);
    expect(view.byTask.map((m) => m.task)).toEqual(["post.generate", "research.run"]);
    expect(view.workspaces[0]).toMatchObject({ id: w.id, name: "Heavy AI user", cost: 2.5 });
    expect(view.today).toMatchObject({ day, cost: 2.5, limits: { workspaceDailyUsd: 2, totalDailyUsd: 10 } });
    expect(view.today.alerts.map((a) => [a.scope, a.workspaceId])).toEqual([["workspace", w.id]]);
    const range = AdminAiSchema.parse((await reader.agent.get("/v1/admin/ai?from=2026-01-01&to=2026-01-31")).json());
    expect(range).toMatchObject({ from: "2026-01-01", to: "2026-01-31", total: { cost: 0, calls: 0, perPost: null } });
    for (const q of ["from=2026-02-01&to=2026-01-01", "from=2020-01-01&to=2026-01-01", "from=2026-02-30"]) expect((await reader.agent.get(`/v1/admin/ai?${q}`)).statusCode, q).toBe(422);

    const overview = async () => AdminOverviewSchema.parse((await support.agent.get("/v1/admin/overview")).json()).aiAlerts;
    expect(await overview()).toMatchObject([{ scope: "workspace", name: "Heavy AI user" }]);
    // a total of $2 a day passes too; switched off, nothing warns
    expect((await boss.agent.patch("/v1/admin/settings", { aiAlerts: { workspaceDailyUsd: null, totalDailyUsd: 2 }, ...WHY })).statusCode).toBe(200);
    expect((await overview()).map((a) => a.scope)).toEqual(["total"]);
    await boss.agent.patch("/v1/admin/settings", { aiAlerts: { workspaceDailyUsd: null, totalDailyUsd: null }, ...WHY });
    expect(await overview()).toEqual([]);
    await withSystem(h.db.db, (s) => settingsRepo.clear(s, "ai_alerts"));
  });

  /* ---------- system health ---------- */

  it("names every queue the product uses", () => {
    expect(SYSTEM_QUEUES.map((q) => q.name).sort()).toEqual([...Object.values(QUEUE), AI_QUEUE, TELEGRAM_QUEUE].sort());
  });

  it("system health: publishing per platform from the registry, extension versions, error counts", async () => {
    const w = await makeWorkspace(h.db.db);
    const [first] = registry.enabled();
    const account = await makeAccount(h.db.db, w.id, first.id);
    const post = await makePost(h.db.db, w.id, "failed", { platforms: [first.id] });
    await withSystem(h.db.db, async (s) => {
      await s.tx.insert(schema.publishJobs).values({ id: randomUUID(), workspaceId: w.id, postId: post.id, platform: first.id, socialAccountId: account.id, idempotencyKey: randomUUID(), state: "failed", finishedAt: h.clock.now(), note: "The photo is too small." });
      await s.tx.insert(schema.browserDevices).values({ id: randomUUID(), name: "Laptop", extVersion: "0.9.1", tokenHash: "hash-1", connected: true, lastSeenAt: h.engine.e.leaseClock.now() });
    });
    const res = await reader.agent.get("/v1/admin/system");
    const v = AdminSystemSchema.parse(res.json());
    expect(v.publishing.platforms.map((p) => p.platform)).toEqual(expect.arrayContaining(registry.enabled().map((m) => m.id)));
    expect(v.publishing.platforms.find((p) => p.platform === first.id)).toMatchObject({ failed: 1 });
    expect(v.publishing.reasons).toEqual([{ note: "The photo is too small.", n: 1 }]);
    expect(v.extension).toMatchObject({ paired: 1, connected: 1, versions: [{ version: "0.9.1", outdated: true }] });
    expect(v.errors.map((e) => e.id)).toEqual(["failed_posts", "ai_runs", "telegram", "billing_events"]);
    expect(v.errors[0]).toMatchObject({ d1: 1, d7: 1 });
    expect(v.queues!.map((q) => q.name)).toEqual(SYSTEM_QUEUES.map((q) => q.name));
    expect(res.body).not.toContain("hash-1");
  });

  it("a failed job: listed with its ids and reason, run again until it works, or removed; both audited", async () => {
    const q = new Queue(QUEUE.maintenance, { connection: redis, prefix });
    let healthy = false;
    const worker = new Worker(QUEUE.maintenance, async () => { if (!healthy) throw new Error("connect ECONNREFUSED postgres://app:hunter2@db:5432"); }, { connection: redis.duplicate(), prefix });
    const settled = async (id: string, state: string) => vi.waitFor(async () => expect(await (await q.getJob(id))?.getState()).toBe(state), { timeout: 10_000, interval: 50 });
    try {
      await q.add("housekeeping", { workspaceId: UUID, caption: "Private words" }, { jobId: "keep-1", attempts: 2, backoff: { type: "fixed", delay: 1 } });
      await q.add("housekeeping", {}, { jobId: "drop-1" });
      await settled("keep-1", "failed");
      await settled("drop-1", "failed");

      const sys = AdminSystemSchema.parse((await support.agent.get("/v1/admin/system")).json());
      expect(sys.queues!.find((x) => x.name === QUEUE.maintenance)).toMatchObject({ label: "Hourly work", failed: 2, waiting: 0, active: 0, stuck: 0 });
      const res = await support.agent.get(`/v1/admin/system/jobs?queue=${QUEUE.maintenance}&list=failed`);
      const page = AdminJobsPageSchema.parse(res.json());
      expect(page.total).toBe(2);
      expect(page.items.find((j) => j.id === "keep-1")).toMatchObject({ name: "housekeeping", attempts: 2, refs: { workspaceId: UUID } });
      expect(res.body).not.toMatch(/hunter2|Private words/);

      // Support sees it but can't act on it
      expect((await support.agent.post("/v1/admin/system/jobs/retry", { queue: QUEUE.maintenance, job: "keep-1", ...WHY })).statusCode).toBe(403);
      healthy = true;
      const again = await boss.agent.post("/v1/admin/system/jobs/retry", { queue: QUEUE.maintenance, job: "keep-1", reason: "Database is back" });
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json()).toEqual({ done: true });
      await settled("keep-1", "completed");
      expect((await auditFor(boss.agent, "keep-1"))[0]).toMatchObject({ action: "job.retried", permission: "system.manage", targetType: "job", targetLabel: "Hourly work: housekeeping", reason: "Database is back", detail: { queue: QUEUE.maintenance, attempts: 2, workspaceId: UUID } });

      expect((await boss.agent.post("/v1/admin/system/jobs/remove", { queue: QUEUE.maintenance, job: "drop-1", reason: "Too old to matter" })).statusCode).toBe(200);
      expect(await q.getJob("drop-1")).toBeUndefined();
      expect((await auditFor(boss.agent, "drop-1"))[0]).toMatchObject({ action: "job.removed", reason: "Too old to matter" });

      // done, gone, unknown: said plainly, nothing written
      const done = await boss.agent.post("/v1/admin/system/jobs/retry", { queue: QUEUE.maintenance, job: "keep-1", ...WHY });
      expect(done.statusCode).toBe(409);
      expect(done.json().error.message).toMatch(/isn't failed any more: it is done/);
      expect((await boss.agent.post("/v1/admin/system/jobs/remove", { queue: QUEUE.maintenance, job: "drop-1", ...WHY })).statusCode).toBe(404);
      expect((await boss.agent.post("/v1/admin/system/jobs/remove", { queue: "nope", job: "drop-1", ...WHY })).statusCode).toBe(422);
      expect(await auditFor(boss.agent, "keep-1")).toHaveLength(1);
    } finally {
      await worker.close();
      await q.close();
    }
  });

  it("stuck jobs: ready for too long with no worker; a job set for later isn't", async () => {
    const q = new Queue(QUEUE.notify, { connection: redis, prefix });
    try {
      await q.add("reports", {}, { jobId: "old-1", timestamp: Date.now() - 20 * 60_000 });
      await q.add("reports", {}, { jobId: "new-1" });
      await q.add("reports", {}, { jobId: "later-1", timestamp: Date.now() - 20 * 60_000, delay: 60 * 60_000 });
      await q.add("reports", {}, { jobId: "missed-1", timestamp: Date.now() - 60 * 60_000, delay: 30 * 60_000 });
      const v = (await queues.queues()).find((x) => x.name === QUEUE.notify)!;
      expect(v).toMatchObject({ waiting: 2, delayed: 2, stuck: 2 });
      const page = AdminJobsPageSchema.parse((await support.agent.get(`/v1/admin/system/jobs?queue=${QUEUE.notify}&list=stuck`)).json());
      expect(page.items.map((j) => j.id)).toEqual(["missed-1", "old-1"]);
      expect(page.items[0].reason).toMatch(/nothing has started it/);
      // a job that isn't failed can't be removed from here
      expect((await boss.agent.post("/v1/admin/system/jobs/remove", { queue: QUEUE.notify, job: "old-1", ...WHY })).statusCode).toBe(409);
    } finally {
      await q.close();
    }
  });

  it("Redis away: the page still loads and says so; an action answers plainly", async () => {
    const dead = new Redis("redis://127.0.0.1:1", { maxRetriesPerRequest: 1, connectTimeout: 200, lazyConnect: true });
    dead.on("error", () => {});
    const down = new BullQueueAdmin({ connection: dead, answerMs: 300 });
    vi.spyOn(queues, "queues").mockImplementation(() => down.queues());
    vi.spyOn(queues, "failed").mockImplementation((x, id) => down.failed(x, id));
    try {
      const v = AdminSystemSchema.parse((await support.agent.get("/v1/admin/system")).json());
      expect(v).toMatchObject({ queues: null, queuesNote: QUEUES_DOWN_TEXT });
      expect(v.publishing.platforms.length).toBeGreaterThan(0);
      const res = await boss.agent.post("/v1/admin/system/jobs/retry", { queue: QUEUE.publish, job: "x", ...WHY });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toBe(QUEUES_DOWN_TEXT);
    } finally {
      await down.close().catch(() => {});
      dead.disconnect();
    }
  });

  /* ---------- settings and switches ---------- */

  it("switches: off for everyone at once, only below what the server allows; audited", async () => {
    const first = AdminSettingsSchema.parse((await boss.agent.get("/v1/admin/settings")).json());
    expect(first.switches).toEqual([{ id: "browser_posting", on: true, server: true }, { id: "weekly_research", on: true, server: false }]);
    expect(first.server.find((f) => f.id === "billing_provider")!.on).toBe(true);
    expect(first.server.find((f) => f.id === "google_sign_in")!.on).toBe(true);
    expect(first.server.find((f) => f.id === "video_maker")!.on).toBe(false);
    expect(h.engine.e.browser!.config.enabled).toBe(true);
    expect((await publicSettings()).switches).toEqual({ browser_posting: true, weekly_research: false });

    const res = await boss.agent.patch("/v1/admin/settings", { switches: { browser_posting: false }, reason: "Platform changed its page" });
    expect(res.statusCode, res.body).toBe(200);
    expect(AdminSettingsSchema.parse(res.json()).switches[0]).toEqual({ id: "browser_posting", on: false, server: true });
    expect((await publicSettings()).switches.browser_posting).toBe(false);
    expect(h.engine.e.browser!.config.enabled, "the publishing engine sees it at once").toBe(false);
    expect((await auditFor(boss.agent, "switches"))[0]).toMatchObject({ action: "settings.changed", reason: "Platform changed its page", detail: { changes: { browser_posting: { from: true, to: false } } } });
    expect((await boss.agent.patch("/v1/admin/settings", { switches: { made_up: true }, ...WHY })).statusCode).toBe(422);

    await boss.agent.patch("/v1/admin/settings", { switches: { browser_posting: true }, reason: "Fixed" });
    expect(h.engine.e.browser!.config.enabled).toBe(true);
  });

  it("caption languages and market packs switched off: not offered any more, kept by who has them", async () => {
    const has = await trialOwner();
    const every = (await publicSettings()).captionLanguages;
    const [a, b] = every;
    const offered = async () => (await publicPlans()).plans[0].features.find((f) => /caption/i.test(f));
    expect(await offered()).toBe(`Captions in ${every.length} languages`);
    // two languages (the trial has Growth's features), then the second is switched off
    const captions = (list: string[]) => ({ languages: { captions: list, default: list[0], perPlatform: {} } });
    const before = await has.agent.patch("/v1/workspace", captions([a, b]));
    expect(before.statusCode, before.body).toBe(200);
    expect((await boss.agent.patch("/v1/admin/settings", { captionsOff: [b], ...WHY })).statusCode).toBe(200);
    expect((await publicSettings()).captionLanguages).not.toContain(b);
    expect(await offered(), "the pricing page counts what is on offer").toBe(`Captions in ${every.length - 1} languages`);
    const row = AdminSettingsSchema.parse((await boss.agent.get("/v1/admin/settings")).json()).captionLanguages.find((l) => l.code === b)!;
    expect(row).toMatchObject({ state: "off", workspaces: 1 });
    // kept, but not chosen anew
    expect((await has.agent.patch("/v1/workspace", captions([b, a]))).statusCode).toBe(200);
    const other = await trialOwner();
    const no = await other.agent.patch("/v1/workspace", captions([a, b]));
    expect(no.statusCode).toBe(422);
    expect(no.json().error.fields).toEqual({ languages: "off" });
    // at least one language stays, and the default pack can't go
    expect((await boss.agent.patch("/v1/admin/settings", { captionsOff: every, ...WHY })).json().error.fields.captionsOff).toBeTruthy();
    const fixed = markets.list().find((m) => m.default)!;
    expect((await boss.agent.patch("/v1/admin/settings", { marketsOff: [fixed.id], ...WHY })).json().error.fields.marketsOff).toBeTruthy();
    expect((await boss.agent.patch("/v1/admin/settings", { captionsOff: [], ...WHY })).statusCode).toBe(200);
    expect((await publicSettings()).captionLanguages).toContain(b);
  });

  /* ---------- announcements ---------- */

  it("banners: for everyone, a plan or one workspace, while they last; customers read theirs, staff view the same", async () => {
    const mine = await trialOwner();
    const other = await trialOwner({ plan: "starter" });
    const now = h.clock.now().getTime();
    const at = (ms: number) => new Date(now + ms).toISOString();
    const make = (over: object) => boss.agent.post("/v1/admin/announcements", { level: "info", audience: "all", audienceId: null, startsAt: at(-1000), endsAt: null, ...WHY, ...over });
    for (const over of [{ text: "Planned work on Sunday" }, { text: "Starter gets more posts", audience: "plan", audienceId: "starter" }, { text: "Please check your card", level: "critical", audience: "workspace", audienceId: mine.ownWorkspace }, { text: "Not yet", startsAt: at(DAY) }, { text: "Already over", startsAt: at(-2 * DAY), endsAt: at(-DAY) }]) {
      const res = await make(over);
      expect(res.statusCode, res.body).toBe(200);
    }
    const banners = async (a: Agent) => AnnouncementSchema.array().parse((await a.get("/v1/announcements")).json()).map((x) => x.text);
    expect(await banners(mine.agent)).toEqual(["Please check your card", "Planned work on Sunday"]);
    expect((await banners(other.agent)).sort()).toEqual(["Planned work on Sunday", "Starter gets more posts"]);
    expect((await new Agent(h.app).get("/v1/announcements")).statusCode).toBe(401);
    // staff who view as the customer see the customer's banners
    expect((await support.agent.post(`/v1/admin/workspaces/${mine.ownWorkspace}/view-as`, WHY)).statusCode).toBe(200);
    expect(AnnouncementSchema.array().parse((await support.agent.get("/v1/announcements", { workspace: mine.ownWorkspace })).json())).toHaveLength(2);
    await support.agent.post("/v1/admin/view-as/stop", {});

    const list = AdminSettingsSchema.parse((await boss.agent.get("/v1/admin/settings")).json()).announcements;
    expect(Object.fromEntries(list.map((x) => [x.text, x.state]))).toEqual({ "Planned work on Sunday": "live", "Starter gets more posts": "live", "Please check your card": "live", "Not yet": "scheduled", "Already over": "ended" });
    expect(list.find((x) => x.audience === "plan")!.audienceLabel).toBe("Starter");

    // checked by field: too short, no target, a workspace that isn't there, an end before the start
    for (const [over, field] of [[{ text: "x" }, "text"], [{ text: "Hello there", audience: "plan" }, "audienceId"], [{ text: "Hello there", audience: "workspace", audienceId: UUID }, "audienceId"], [{ text: "Hello there", endsAt: at(-DAY) }, "endsAt"]] as const) {
      const res = await make(over);
      expect(res.statusCode, field).toBe(422);
      expect(res.json().error.fields[field], field).toBeTruthy();
    }
    const everyone = list.find((x) => x.text === "Planned work on Sunday")!;
    const edited = await boss.agent.patch(`/v1/admin/announcements/${everyone.id}`, { text: "Planned work on Monday", level: "warning", audience: "all", audienceId: null, startsAt: everyone.startsAt, endsAt: null, reason: "Moved by a day" });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(await banners(other.agent)).toContain("Planned work on Monday");
    expect((await auditFor(boss.agent, everyone.id))[0]).toMatchObject({ action: "announcement.changed", reason: "Moved by a day", detail: { changes: { level: { from: "info", to: "warning" } } } });
    const gone = await boss.agent.post(`/v1/admin/announcements/${everyone.id}/delete`, { reason: "Work is done" });
    expect(gone.statusCode, gone.body).toBe(200);
    expect(await banners(other.agent)).toEqual(["Starter gets more posts"]);
    expect((await boss.agent.post(`/v1/admin/announcements/${everyone.id}/delete`, WHY)).statusCode).toBe(404);
    expect((await auditFor(boss.agent, everyone.id)).map((r) => r.action)).toEqual(["announcement.deleted", "announcement.changed", "announcement.created"]);
  });

  it("a server without billing: the pages open, an action says why it can't", async () => {
    const bare = await makeHarness({});
    try {
      const tools = staffTools(() => bare);
      const s = await tools.readyStaff("super_admin");
      const customer = await signUp(bare.app);
      const list = AdminSubscriptionsPageSchema.parse((await s.agent.get("/v1/admin/billing")).json());
      expect(list.items).toEqual([]);
      const res = await s.agent.post(`/v1/admin/billing/${customer.ownWorkspace}/credits`, { posts: 5, ...WHY });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toMatch(/Billing isn't set up/);
      expect(AdminSystemSchema.parse((await s.agent.get("/v1/admin/system")).json()).queues).toBeNull();
    } finally {
      await bare.close();
    }
  });
});
