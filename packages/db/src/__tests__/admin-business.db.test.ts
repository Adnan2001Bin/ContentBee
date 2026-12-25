/* (AD2) Product settings (and who may read them), announcements for one workspace only, plan edits that a migrate keeps,
   the price people signed up with, refunds, trial settings in force, AI cost by range and by day, system health. */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { plans as shared } from "@contentbee/shared/fixtures";
import { TRIAL } from "@contentbee/shared/rules/billing";
import { cleanPlanEdit, trialEditOf } from "@contentbee/shared/rules/plan-edit";
import { AI_ALERTS, DEFAULT_SETTINGS } from "@contentbee/shared/rules/system-settings";
import { migrateUp } from "../migrate";
import { adminBusinessRepo as biz, announcementsRepo, billingRepo, settingsReader, settingsRepo } from "../repos";
import { aiCostReport, aiUsageBetween } from "../reports/ai-cost";
import * as schema from "../schema";
import { withSystem, withWorkspace } from "../scope";
import { seedPlans } from "../seed/plans";
import { createTestDatabase, makeAccount, makePost, makeWorkspace, pgFailure, type TestDb } from "../testing";

const run = process.env.TEST_INFRA === "1";
const NOW = new Date("2026-04-06T15:00:00Z");
const DAY = 864e5;
const growth = shared.find((p) => p.id === "growth")!;

describe.skipIf(!run)("AD2 data", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());
  const sys = <T>(fn: Parameters<typeof withSystem<T>>[1]) => withSystem(db.db, fn);

  const has = async (role: string, table: string, priv: string) => (await db.pool.query<{ ok: boolean }>("select has_table_privilege($1, $2, $3) as ok", [role, `public.${table}`, priv])).rows[0].ok;

  it("settings: customers' requests may read them, only the admin services write them", async () => {
    expect(await has("cb_app", "admin_settings", "SELECT")).toBe(true);
    for (const p of ["INSERT", "UPDATE", "DELETE"]) expect(await has("cb_app", "admin_settings", p), p).toBe(false);
    const w = await makeWorkspace(db.db);
    expect(await withWorkspace(db.db, w.id, settingsRepo.load)).toEqual(DEFAULT_SETTINGS);
    expect(await pgFailure(withWorkspace(db.db, w.id, (s) => s.tx.execute(sql`insert into admin_settings (key, value) values ('switches', '{}')`)))).toMatch(/permission denied/);

    await sys((s) => settingsRepo.put(s, "switches", { browser_posting: false }, "u1", NOW));
    await sys((s) => settingsRepo.put(s, "ai_alerts", { workspaceDailyUsd: 1, totalDailyUsd: null }, "u1", NOW));
    const now = await withWorkspace(db.db, w.id, settingsRepo.load);
    expect(now.switches).toEqual({ browser_posting: false, weekly_research: true });
    expect(now.aiAlerts).toEqual({ workspaceDailyUsd: 1, totalDailyUsd: null });
    expect((await sys((s) => settingsRepo.changedAt(s, "switches")))!.toISOString()).toBe(NOW.toISOString());
    expect(await sys((s) => settingsRepo.clear(s, "switches"))).toBe(true);
    expect(await sys((s) => settingsRepo.clear(s, "ai_alerts"))).toBe(true);
    expect(await sys((s) => settingsRepo.changedAt(s, "switches"))).toBeNull();
    expect(await sys(settingsRepo.load)).toMatchObject({ aiAlerts: AI_ALERTS, switches: DEFAULT_SETTINGS.switches });
  });

  it("the reader's copy: defaults first, read again when old, at once after a change, the last one when the database fails", async () => {
    let t = 0;
    const errors: unknown[] = [];
    const r = settingsReader(db.db, { ttlMs: 1000, now: () => t, onError: (e) => errors.push(e) });
    expect(r.current()).toEqual(DEFAULT_SETTINGS);
    await r.get();
    await sys((s) => settingsRepo.put(s, "switches", { weekly_research: false }, null, NOW));
    t = 500;
    expect((await r.get()).switches.weekly_research, "still fresh").toBe(true);
    t = 1500;
    expect((await r.get()).switches.weekly_research).toBe(false);
    await sys((s) => settingsRepo.clear(s, "switches"));
    expect((await r.refresh()).switches.weekly_research).toBe(true);
    expect(r.current().switches.weekly_research).toBe(true);

    const broken = settingsReader({ transaction: () => Promise.reject(new Error("no database")) } as never, { onError: (e) => errors.push(e) });
    expect(await broken.get()).toEqual(DEFAULT_SETTINGS);
    expect(errors).toHaveLength(1);
  });

  it("announcements: a workspace gets the ones for everyone, its plan and itself, while they are live", async () => {
    const mine = await makeWorkspace(db.db, { planId: "growth" });
    const other = await makeWorkspace(db.db, { planId: "agency" });
    const add = (text: string, over: Partial<announcementsRepo.AnnouncementFields> = {}) =>
      sys((s) => announcementsRepo.create(s, { text, level: "info", audience: "all", audienceId: null, startsAt: new Date(NOW.getTime() - DAY), endsAt: null, ...over }, NOW));
    const all = await add("for everyone");
    await add("for growth", { audience: "plan", audienceId: "growth" });
    await add("for agency", { audience: "plan", audienceId: "agency" });
    await add("only the other", { audience: "workspace", audienceId: other.id });
    await add("tomorrow", { startsAt: new Date(NOW.getTime() + DAY) });
    await add("over", { endsAt: NOW });
    const texts = async (w: { id: string; planId: string }) => (await sys((s) => announcementsRepo.liveFor(s, { workspaceId: w.id, planId: w.planId }, NOW))).map((a) => a.text).sort();
    expect(await texts(mine)).toEqual(["for everyone", "for growth"]);
    expect(await texts(other)).toEqual(["for agency", "for everyone", "only the other"]);
    // a customer's own request can't reach the table at all
    expect(await pgFailure(withWorkspace(db.db, mine.id, (s) => s.tx.execute(sql`select * from announcements`)))).toMatch(/permission denied/);
    // an audience needs its target, an end comes after the start
    expect(await pgFailure(add("no target", { audience: "plan" }))).toMatch(/announcements_target_check/);
    expect(await pgFailure(add("backwards", { endsAt: new Date(NOW.getTime() - 2 * DAY) }))).toMatch(/announcements_dates_check/);

    const edited = await sys((s) => announcementsRepo.update(s, all.id, { text: "new words", level: "critical", audience: "all", audienceId: null, startsAt: all.startsAt, endsAt: null }, NOW));
    expect(edited).toMatchObject({ text: "new words", level: "critical" });
    expect(await sys((s) => announcementsRepo.remove(s, all.id))).toBe(true);
    expect(await sys((s) => announcementsRepo.remove(s, all.id))).toBe(false);
  });

  it("a plan edit survives migrate and seed; its name still follows the shared data; back to standard undoes it", async () => {
    await sys(seedPlans);
    const edit = { ...cleanPlanEdit(growth), month: 59, year: 590, posts: 120, features: ["Everything in Starter", "Campaigns"] };
    await sys((s) => biz.editPlan(s, "growth", edit, "USD", NOW));
    await db.pool.query("update plans set name = 'Old name' where id in ('growth', 'starter')");
    await db.pool.query(`update plans set limits = '{"posts": 1, "workspaces": 1, "seats": 1}' where id = 'starter'`);

    await migrateUp(db.url);
    const after = await sys((s) => biz.plansForAdmin(s));
    const g = after.find((p) => p.id === "growth")!;
    expect(g).toMatchObject({ name: "Growth", prices: { USD: { month: 59, year: 590 } }, limits: { posts: 120, workspaces: 1, seats: 5 }, features: edit.features });
    expect(g.editedAt!.toISOString()).toBe(NOW.toISOString());
    // a plan nobody edited still follows the shared data
    expect(after.find((p) => p.id === "starter")).toMatchObject({ name: "Starter", limits: { posts: 30, workspaces: 1, seats: 2 }, editedAt: null });

    expect(await sys((s) => biz.resetPlan(s, "growth"))).toBe(true);
    expect((await sys((s) => biz.plansForAdmin(s))).find((p) => p.id === "growth")).toMatchObject({ prices: { USD: { month: 49, year: 490 } }, limits: { posts: 90, workspaces: 1, seats: 5 }, features: growth.features, editedAt: null });
    expect(await sys((s) => biz.resetPlan(s, "nope"))).toBe(false);
  });

  it("people already on a plan keep today's price when it is edited (rows from before AD2 too); limits change for all", async () => {
    const old = await makeWorkspace(db.db, { planId: "growth" });
    const signed = await makeWorkspace(db.db, { planId: "growth" });
    const waiting = await makeWorkspace(db.db, { planId: "growth" });
    const moving = await makeWorkspace(db.db, { planId: "agency" });
    const sub = (id: string, row: Partial<typeof schema.subscriptions.$inferInsert>) => withWorkspace(db.db, id, (s) => billingRepo.upsert(s, { planId: "growth", currency: "USD", status: "active", cycle: "month", ...row }));
    await sub(old.id, { cycle: "year" });
    await sub(signed.id, { price: 39 });
    await sub(waiting.id, { status: "incomplete" });
    await sub(moving.id, { planId: "agency", price: 129, pendingPlanId: "growth", pendingCycle: "month" });

    await sys((s) => biz.editPlan(s, "growth", { ...cleanPlanEdit(growth), month: 59, year: 590, posts: 120 }, "USD", NOW));
    const g = (await sys((s) => billingRepo.plan(s, "growth")))!;
    const of = async (id: string) => (await withWorkspace(db.db, id, billingRepo.subscription))!;
    expect(billingRepo.subPrice(await of(old.id), g)).toBe(490);
    expect(billingRepo.subPrice(await of(signed.id), g)).toBe(39);
    expect((await of(waiting.id)).price, "no card yet: it pays the new price").toBeNull();
    expect(billingRepo.subPrice(await of(waiting.id), g)).toBe(59);
    expect(billingRepo.pendingPrice(await of(moving.id), g)).toBe(49);
    expect((await withWorkspace(db.db, old.id, billingRepo.state)).limits.posts).toBe(120);
    expect((await sys((s) => biz.plansForAdmin(s))).find((p) => p.id === "growth")!.subscribers).toBe(2);
    await sys((s) => biz.resetPlan(s, "growth"));
  });

  it("the trial's limits come from the settings in force", async () => {
    const w = await makeWorkspace(db.db, { planId: "agency" });
    await withWorkspace(db.db, w.id, (s) => billingRepo.upsert(s, { planId: "agency", currency: "USD", status: "trialing", trialStartedAt: NOW, trialEndsAt: new Date(NOW.getTime() + 5 * DAY) }));
    expect(await withWorkspace(db.db, w.id, billingRepo.state)).toMatchObject({ limits: { posts: 15, seats: 2, researchRuns: 2 }, trial: TRIAL });
    await sys((s) => settingsRepo.put(s, "trial", { ...trialEditOf(), posts: 5, researchRuns: 1, aiCapUsd: 3 }, null, NOW));
    expect(await withWorkspace(db.db, w.id, billingRepo.state)).toMatchObject({ limits: { posts: 5, seats: 2, researchRuns: 1 }, trial: { aiCapUsd: 3, featuresOf: "growth" } });
    expect(await withWorkspace(db.db, w.id, (s) => billingRepo.trialRunsLeft(s, "research.run"))).toBe(1);
    await sys((s) => settingsRepo.clear(s, "trial"));
  });

  it("a refund is the total paid back: the same event twice changes nothing, never more than was paid", async () => {
    const w = await makeWorkspace(db.db);
    const other = await makeWorkspace(db.db);
    const inv = { number: "txn_1", date: "2026-04-01", amount: 49, currency: "USD", status: "paid" };
    await withWorkspace(db.db, w.id, (s) => billingRepo.addInvoice(s, inv));
    await withWorkspace(db.db, other.id, (s) => billingRepo.addInvoice(s, inv));
    const refund = (id: string, total: number) => withWorkspace(db.db, id, (s) => billingRepo.setRefunded(s, "txn_1", total));
    expect((await refund(w.id, 10))!.refunded).toBe(10);
    expect((await refund(w.id, 10))!.refunded).toBe(10);
    expect((await refund(w.id, 4))!.refunded, "an older event arriving late").toBe(10);
    expect((await refund(w.id, 100))!.refunded).toBe(49);
    expect((await withWorkspace(db.db, other.id, (s) => billingRepo.invoiceByNumber(s, "txn_1")))!.refunded).toBe(0);
    expect(await withWorkspace(db.db, w.id, (s) => billingRepo.setRefunded(s, "txn_nope", 1))).toBeNull();
  });

  it("a trial that now ends later may remind again, only for that subscription", async () => {
    const w = await makeWorkspace(db.db);
    const mark = (ref: string) => withWorkspace(db.db, w.id, (s) => billingRepo.once(s, "billing.reminder", ref, NOW));
    for (const ref of [billingRepo.reminderRef("sub_a", 3), billingRepo.reminderRef("sub_a", 1), billingRepo.reminderRef("sub_ab", 3)]) expect(await mark(ref)).toBe(true);
    await withWorkspace(db.db, w.id, (s) => billingRepo.forgetReminders(s, "sub_a"));
    expect(await mark(billingRepo.reminderRef("sub_a", 3))).toBe(true);
    expect(await mark(billingRepo.reminderRef("sub_ab", 3)), "another subscription's stays").toBe(false);
  });

  it("subscriptions: search, filters and counts; the card is only its label", async () => {
    const a = await makeWorkspace(db.db, { name: "Zebra 100% Shop", planId: "growth" });
    const b = await makeWorkspace(db.db, { name: "Yak Shop", planId: "starter" });
    const sub = (id: string, row: Partial<typeof schema.subscriptions.$inferInsert>) => withWorkspace(db.db, id, (s) => billingRepo.upsert(s, { planId: "growth", currency: "USD", ...row }));
    await sub(a.id, { status: "past_due", billingEmail: "money@zebra.example", paymentMethod: { kind: "card", label: "Visa ending 4242", exp: "08/28" } });
    await sub(b.id, { planId: "starter", status: "active", cancelAt: new Date(NOW.getTime() + DAY) });
    const page = (f: { q?: string; status?: string }) => sys((s) => biz.subscriptionPage(s, { status: "all", ...f }, 1, 25));
    expect((await page({ q: "zebra 100%" })).items.map((r) => r.name)).toEqual(["Zebra 100% Shop"]);
    expect((await page({ q: "money@zebra" })).items.map((r) => r.workspaceId)).toEqual([a.id]);
    expect((await page({ q: a.id })).total).toBe(1);
    expect((await page({ status: "past_due" })).items.map((r) => r.workspaceId)).toEqual([a.id]);
    expect((await page({ status: "ending" })).items.map((r) => r.workspaceId)).toEqual([b.id]);
    const counts = await sys(biz.subscriptionCounts);
    expect(counts).toMatchObject({ past_due: 1, ending: 1 });
    expect(counts.all).toBe((await page({})).total);
    expect(await sys((s) => biz.subscriptionById(s, a.id))).toMatchObject({ planName: "Growth", paymentMethod: { label: "Visa ending 4242" } });
    expect(await sys((s) => biz.subscriptionById(s, randomUUID()))).toBeNull();
  });

  it("AI cost over a range of days, and a day's spend against the alerts", async () => {
    const [a, b] = [await makeWorkspace(db.db, { name: "Big spender" }), await makeWorkspace(db.db, { name: "Small spender" })];
    const row = (ws: string, iso: string, task: string, model: string, micros: number, status = "recorded") => ({ id: randomUUID(), workspaceId: ws, task, provider: "anthropic", model, status, costMicros: micros, estimateMicros: micros, inputTokens: 100, outputTokens: 10, globalPeriod: iso.slice(0, 7), at: new Date(iso) });
    await sys((s) =>
      s.tx.insert(schema.aiUsage).values([
        row(a.id, "2027-02-01T00:00:00Z", "research.run", "claude-sonnet-5-6", 3_000_000),
        row(a.id, "2027-02-02T23:59:59Z", "post.generate", "claude-haiku-5-5", 1_000_000),
        row(b.id, "2027-02-02T10:00:00Z", "post.generate", "claude-haiku-5-5", 500_000),
        row(b.id, "2027-02-02T10:00:00Z", "post.review", "claude-haiku-5-5", 9_000_000, "released"),
        row(a.id, "2027-02-03T00:00:00Z", "post.generate", "claude-haiku-5-5", 7_000_000),
      ]),
    );
    await makePost(db.db, a.id, "scheduled", { createdAt: new Date("2027-02-02T08:00:00Z") });
    await makePost(db.db, a.id, "scheduled", { createdAt: new Date("2027-02-02T09:00:00Z") });
    const r = await sys((s) => aiUsageBetween(s, "2027-02-01", "2027-02-02"));
    expect(r.total).toMatchObject({ cost: 4.5, calls: 3, inputTokens: 300, outputTokens: 30, posts: 2, perPost: 2.25 });
    expect(r.daily).toEqual([{ day: "2027-02-01", cost: 3 }, { day: "2027-02-02", cost: 1.5 }]);
    expect(r.byModel).toEqual([{ model: "claude-sonnet-5-6", provider: "anthropic", calls: 1, cost: 3 }, { model: "claude-haiku-5-5", provider: "anthropic", calls: 2, cost: 1.5 }]);
    expect(r.byTask).toEqual([{ task: "research.run", calls: 1, cost: 3 }, { task: "post.generate", calls: 2, cost: 1.5 }]);
    expect(r.workspaces).toEqual([{ id: a.id, name: "Big spender", calls: 2, cost: 4, posts: 2, perPost: 2 }, { id: b.id, name: "Small spender", calls: 1, cost: 0.5, posts: 0, perPost: null }]);
    expect(r.workspaceCount).toBe(2);
    expect((await sys((s) => aiUsageBetween(s, "2027-02-01", "2027-02-02", 1))).workspaces.map((w) => w.name)).toEqual(["Big spender"]);

    expect(await sys((s) => biz.aiDaySpend(s, "2027-02-02", { workspaceDailyUsd: 1, totalDailyUsd: 1 }))).toEqual({ totalUsd: 1.5, workspaces: [{ id: a.id, name: "Big spender", usd: 1 }] });
    expect(await sys((s) => biz.aiDaySpend(s, "2027-02-02", { workspaceDailyUsd: null, totalDailyUsd: 1 }))).toEqual({ totalUsd: 1.5, workspaces: [] });
    expect(await sys((s) => biz.aiDaySpend(s, "2027-03-01", { workspaceDailyUsd: 1, totalDailyUsd: 1 }))).toEqual({ totalUsd: 0, workspaces: [] });
  });

  it("the admin's AI page and the cost-report command give the same numbers for a month", async () => {
    const [a, b] = [await makeWorkspace(db.db, { name: "Month A" }), await makeWorkspace(db.db, { name: "Month B" })];
    const row = (ws: string, iso: string, task: string, model: string, micros: number, status = "recorded") => ({ id: randomUUID(), workspaceId: ws, task, provider: "anthropic", model, status, costMicros: micros, estimateMicros: micros, inputTokens: 100, outputTokens: 10, globalPeriod: iso.slice(0, 7), at: new Date(iso) });
    await sys((s) =>
      s.tx.insert(schema.aiUsage).values([
        row(a.id, "2027-04-30T23:59:59Z", "post.generate", "claude-haiku-5-5", 8_000_000), // the month before
        row(a.id, "2027-05-01T00:00:00Z", "research.run", "claude-sonnet-5-6", 3_000_000),
        row(a.id, "2027-05-31T23:59:59Z", "post.generate", "claude-haiku-5-5", 1_250_000),
        row(b.id, "2027-05-15T12:00:00Z", "post.generate", "claude-sonnet-5-6", 500_000),
        row(b.id, "2027-05-15T12:00:00Z", "post.review", "claude-haiku-5-5", 9_000_000, "released"),
        row(b.id, "2027-06-01T00:00:00Z", "post.generate", "claude-haiku-5-5", 7_000_000), // the month after
      ]),
    );
    for (const at of ["2027-05-01T00:00:00Z", "2027-05-31T23:59:59Z", "2027-06-01T00:00:00Z"]) await makePost(db.db, a.id, "scheduled", { createdAt: new Date(at) });

    const cli = await aiCostReport(db.db, { month: "2027-05" });
    const page = await sys((s) => aiUsageBetween(s, "2027-05-01", "2027-05-31"));
    const sum = <T,>(rows: T[], of: (r: T) => number) => rows.reduce((t, r) => t + of(r), 0);
    expect(page.total).toMatchObject({ cost: 4.75, calls: 3, posts: 2 });
    expect({ cost: sum(cli.totals, (t) => t.cost), calls: sum(cli.totals, (t) => t.calls), posts: sum(cli.totals, (t) => t.posts) }).toEqual({ cost: 4.75, calls: 3, posts: 2 });
    // workspace by workspace, with the cost per post
    expect(cli.totals.map((t) => ({ name: t.workspace, calls: t.calls, cost: t.cost, posts: t.posts, perPost: t.perPost })).sort((x, y) => y.cost - x.cost))
      .toEqual(page.workspaces.map(({ name, calls, cost, posts, perPost }) => ({ name, calls, cost, posts, perPost })));
    // and split by agent and by model
    for (const t of page.byTask) expect(sum(cli.byTask.filter((x) => x.task === t.task), (x) => x.cost), t.task).toBe(t.cost);
    for (const m of page.byModel) expect(sum(cli.byTask.filter((x) => x.model === m.model), (x) => x.cost), m.model).toBe(m.cost);
    expect(new Set(page.byTask.map((t) => t.task))).toEqual(new Set(cli.byTask.map((t) => t.task)));
    expect(new Set(page.byModel.map((m) => m.model))).toEqual(new Set(cli.byTask.map((t) => t.model)));
  });

  it("system health: publishing by platform, extension versions, error counts, who uses a language", async () => {
    const w = await makeWorkspace(db.db, { captionLanguages: ["en", "fr"] });
    const account = await makeAccount(db.db, w.id, "mock");
    const job = async (platform: string, state: string, finishedAt: Date, note: string | null = null) => {
      const post = await makePost(db.db, w.id, state === "published" ? "published" : "failed", { platforms: [platform] });
      await sys((s) => s.tx.insert(schema.publishJobs).values({ id: randomUUID(), workspaceId: w.id, postId: post.id, platform, socialAccountId: account.id, idempotencyKey: randomUUID(), state, finishedAt, note }));
    };
    await job("mock", "failed", new Date(NOW.getTime() - 3600_000), "The photo is too small.");
    await job("mock", "failed", new Date(NOW.getTime() - 3 * DAY), "The photo is too small.");
    await job("mock", "published", new Date(NOW.getTime() - 3 * DAY));
    await job("mock", "failed", new Date(NOW.getTime() - 9 * DAY), "Too old to count.");
    const h = await sys((s) => biz.publishHealth(s, new Date(NOW.getTime() - 7 * DAY)));
    expect(h.platforms).toEqual([{ platform: "mock", published: 1, failed: 2 }]);
    expect(h.reasons).toEqual([{ note: "The photo is too small.", n: 2 }]);

    await sys((s) =>
      s.tx.insert(schema.browserDevices).values([
        { id: randomUUID(), name: "A", extVersion: "1.0.24", tokenHash: "h1", connected: true, lastSeenAt: NOW },
        { id: randomUUID(), name: "B", extVersion: "1.0.20", tokenHash: "h2", lastSeenAt: NOW },
        { id: randomUUID(), name: "C", extVersion: "1.0.20", tokenHash: "h3", revokedAt: NOW, connected: true, lastSeenAt: NOW },
        // its server stopped hard: the flag stayed on, but nothing was heard from it
        { id: randomUUID(), name: "D", extVersion: "1.0.24", tokenHash: "h4", connected: true, lastSeenAt: new Date(NOW.getTime() - 5 * 60_000) },
      ]),
    );
    expect((await sys((s) => biz.extensionVersions(s, NOW))).sort((x, y) => x.version.localeCompare(y.version))).toEqual([{ version: "1.0.20", paired: 1, connected: 0 }, { version: "1.0.24", paired: 2, connected: 1 }]);

    await sys(async (s) => {
      await s.tx.insert(schema.telegramUpdates).values([{ updateId: 1, state: "failed", receivedAt: new Date(NOW.getTime() - 2 * DAY) }, { updateId: 2, state: "done", receivedAt: NOW }]);
      await s.tx.insert(schema.billingEvents).values([
        { provider: "fake", eventId: "e1", payload: {}, receivedAt: new Date(NOW.getTime() - 3600_000) },
        { provider: "fake", eventId: "e2", payload: {}, receivedAt: new Date(NOW.getTime() - 1000) },
        { provider: "fake", eventId: "e3", payload: {}, receivedAt: new Date(NOW.getTime() - 3600_000), processedAt: NOW },
      ]);
      await s.tx.insert(schema.aiRuns).values([{ id: randomUUID(), workspaceId: w.id, task: "post.generate", status: "failed", createdAt: NOW, finishedAt: NOW }, { id: randomUUID(), workspaceId: w.id, task: "post.generate", status: "done", createdAt: NOW }]);
    });
    expect(await sys((s) => biz.errorCounts(s, NOW))).toEqual({ failed_posts: { d1: 1, d7: 2 }, ai_runs: { d1: 1, d7: 1 }, telegram: { d1: 0, d7: 1 }, billing_events: { d1: 1, d7: 1 } });

    expect((await sys(biz.captionLanguageUse)).get("fr")).toBe(1);
    expect((await sys(biz.marketUse)).get("global")).toBeGreaterThan(0);
  });
});
