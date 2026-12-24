/* Constraints that protect the data whatever the code does. */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { BILLING_PERIODS, LINK_KINDS } from "@contentbee/shared/types";
import * as t from "../schema";
import { withSystem, withWorkspace } from "../scope";
import { createTestDatabase, makeAccount, makeMember, makePost, makeProduct, makeWorkspace, type TestDb, pgFailure } from "../testing";

const run = process.env.TEST_INFRA === "1";

describe("value lists", () => {
  it("(BT1) a plan's billing periods and link kinds are the shared ones", () => {
    expect(t.PRODUCT_BILLING_PERIODS).toEqual(BILLING_PERIODS);
    expect(t.PRODUCT_LINK_KINDS).toEqual(LINK_KINDS);
  });
});

describe.skipIf(!run)("constraints", () => {
  let db: TestDb;
  let ws: string;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
    ws = (await makeWorkspace(db.db)).id;
  });
  afterAll(async () => db?.drop());

  it("refuses unknown enum values", async () => {
    expect(await pgFailure(makePost(db.db, ws, "nonsense" as never))).toMatch(/posts_status_check/);
    expect(await pgFailure(makeMember(db.db, ws, "admin" as never))).toMatch(/members_role_check/);
  });

  it("an active workspace needs its region and languages; a setup workspace doesn't", async () => {
    expect(await pgFailure(makeWorkspace(db.db, { timezone: null }))).toMatch(/workspaces_active_has_region/);
    await expect(makeWorkspace(db.db, { status: "setup", timezone: null, currency: null, locale: null, defaultLanguage: null, captionLanguages: [] })).resolves.toBeDefined();
  });

  it("one active owner per workspace; member emails are unique per workspace, ignoring case", async () => {
    const w = (await makeWorkspace(db.db)).id;
    await makeMember(db.db, w, "owner");
    expect(await pgFailure(makeMember(db.db, w, "owner"))).toMatch(/members_one_owner_key/);
    await makeMember(db.db, w, "editor", { userId: null, email: "Sam@Shop.example", status: "invited" });
    expect(await pgFailure(makeMember(db.db, w, "viewer", { userId: null, email: "sam@shop.example", status: "invited" }))).toMatch(/members_ws_email_key/);
  });

  it("a known price needs a price; prices and stock are never negative", async () => {
    expect(await pgFailure(makeProduct(db.db, ws, { price: null, priceKnown: true }))).toMatch(/products_price_known_check/);
    expect(await pgFailure(makeProduct(db.db, ws, { price: -1 }))).toMatch(/products_price_check/);
    expect(await pgFailure(makeProduct(db.db, ws, { stock: -2 }))).toMatch(/products_stock_check/);
    await expect(makeProduct(db.db, ws, { price: null, priceKnown: false })).resolves.toBeDefined();
    // Stock is three-state: unknown (null) is allowed, and a product created without one starts unknown, never 0.
    expect((await makeProduct(db.db, ws, { stock: null })).stock).toBeNull();
  });

  it("(BT1) a plan's billing period and link kind come from their lists; a shop's product has neither", async () => {
    expect(await makeProduct(db.db, ws)).toMatchObject({ billingPeriod: null, linkKind: null });
    expect(await makeProduct(db.db, ws, { billingPeriod: "month", linkKind: "trial" })).toMatchObject({ billingPeriod: "month", linkKind: "trial" });
    expect(await pgFailure(makeProduct(db.db, ws, { billingPeriod: "week" }))).toMatch(/products_billing_period_check/);
    expect(await pgFailure(makeProduct(db.db, ws, { linkKind: "shop" }))).toMatch(/products_link_kind_check/);
  });

  it("one connected account per platform per workspace (a disconnected one doesn't count)", async () => {
    const w = (await makeWorkspace(db.db)).id;
    const a = await makeAccount(db.db, w, "mock");
    expect(await pgFailure(makeAccount(db.db, w, "mock"))).toMatch(/social_accounts_one_per_platform_key/);
    await withSystem(db.db, (s) => s.tx.update(t.socialAccounts).set({ disconnectedAt: new Date() }).where(eq(t.socialAccounts.id, a.id)));
    await expect(makeAccount(db.db, w, "mock")).resolves.toBeDefined();
  });

  it("publish jobs: one live job per post and platform, one publishing job per account, unique idempotency keys", async () => {
    const w = (await makeWorkspace(db.db)).id;
    const acc = await makeAccount(db.db, w, "mock");
    const p1 = await makePost(db.db, w, "scheduled");
    const p2 = await makePost(db.db, w, "scheduled");
    const job = (postId: string, key: string, state = "queued") =>
      withSystem(db.db, (s) => s.tx.insert(t.publishJobs).values({ id: crypto.randomUUID(), workspaceId: w, postId, platform: "mock", socialAccountId: acc.id, idempotencyKey: key, state }));
    await job(p1.id, "k1");
    expect(await pgFailure(job(p1.id, "k2"))).toMatch(/publish_jobs_one_live_per_post_key/);
    expect(await pgFailure(job(p2.id, "k1"))).toMatch(/publish_jobs_idempotency_key/);
    await job(p2.id, "k3", "publishing");
    const p3 = await makePost(db.db, w, "scheduled");
    expect(await pgFailure(job(p3.id, "k4", "publishing"))).toMatch(/publish_jobs_one_per_account_key/);
    await expect(job(p3.id, "k5", "failed")).resolves.toBeDefined();
  });

  it("the audit log is append-only for the app role", async () => {
    await withWorkspace(db.db, ws, (s) => s.tx.insert(t.auditEvents).values({ id: crypto.randomUUID(), workspaceId: ws, actorLabel: "x", via: "web", action: "a" }));
    expect(await pgFailure(withWorkspace(db.db, ws, (s) => s.tx.update(t.auditEvents).set({ action: "b" })))).toMatch(/permission denied/);
    expect(await pgFailure(withWorkspace(db.db, ws, (s) => s.tx.delete(t.auditEvents)))).toMatch(/permission denied/);
  });

  it("the app role can read plans but not change them, and can't create tables", async () => {
    await expect(withWorkspace(db.db, ws, (s) => s.tx.select().from(t.plans))).resolves.toBeDefined();
    expect(await pgFailure(withWorkspace(db.db, ws, (s) => s.tx.update(t.plans).set({ name: "Free" })))).toMatch(/permission denied/);
    expect(await pgFailure(withWorkspace(db.db, ws, (s) => s.tx.execute(sql`create table evil (id int)`)))).toMatch(/permission denied/);
  });

  it("deleting a post keeps its Telegram messages but clears the link; deleting a workspace removes everything", async () => {
    const w = (await makeWorkspace(db.db)).id;
    const p = await makePost(db.db, w);
    const msg = crypto.randomUUID();
    await withSystem(db.db, (s) => s.tx.insert(t.telegramMessages).values({ id: msg, workspaceId: w, kind: "bot", postId: p.id, linkPostId: p.id }));
    await withSystem(db.db, (s) => s.tx.delete(t.posts).where(eq(t.posts.id, p.id)));
    const [m] = await withSystem(db.db, (s) => s.tx.select().from(t.telegramMessages).where(eq(t.telegramMessages.id, msg)));
    expect([m.workspaceId, m.postId, m.linkPostId]).toEqual([w, null, null]);
    await withSystem(db.db, (s) => s.tx.delete(t.workspaces).where(eq(t.workspaces.id, w)));
    expect(await withSystem(db.db, (s) => s.tx.select().from(t.telegramMessages).where(eq(t.telegramMessages.id, msg)))).toEqual([]);
  });
});
