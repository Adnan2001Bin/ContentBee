/* Migrations run up, down and up again on an empty database; every migration has a down file. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appliedMigrations, journal, migrateDown, migrateUp, MIGRATIONS_DIR } from "../migrate";
import { planRows } from "../seed/plans";
import { bootstrapRoles } from "../sql/bootstrap-roles";
import { createEmptyDatabase } from "../testing";

const run = process.env.TEST_INFRA === "1";

describe("migration files", () => {
  it("every migration in the journal has a down file", () => {
    for (const e of journal()) expect(existsSync(join(MIGRATIONS_DIR, "down", `${e.tag}.sql`)), e.tag).toBe(true);
  });
});

describe.skipIf(!run)("migrations against Postgres", () => {
  let db: Awaited<ReturnType<typeof createEmptyDatabase>>;
  let c: pg.Client;
  const publicTables = async () => Number((await c.query("select count(*) from pg_tables where schemaname = 'public'")).rows[0].count);

  beforeAll(async () => {
    db = await createEmptyDatabase();
    c = new pg.Client({ connectionString: db.url });
    await c.connect();
  });
  afterAll(async () => {
    await c?.end();
    await db?.drop();
  });

  it("go up, all the way down, and up again", async () => {
    await migrateUp(db.url);
    expect(await appliedMigrations(c)).toEqual(journal().map((e) => e.tag));
    const tables = await publicTables();
    expect(tables).toBeGreaterThan(40);

    // newest first: (LI1) workspaces.platform_notices, (AD2) product settings, announcements, plan edits, the subscription's own price and refunds, (BT1) products.billing_period + link_kind, (AD1) the admin dashboard, (B11a) billing core, (R4) post_comments + trend_settings.comments_on, (R3) trend_checks + trend_settings.check_on, (R2 fix) account_insights.notes, (R2) account_insights + trend_settings.insights_on, (R1) trend_settings + trend_signals, (X1 round 9) browser_jobs.steps, (X1) the browser route's tables and columns, (A9) brain_signals, brain_lessons and insights.explanation, (AWP) automation_rules.plan_next_week, the A8 fix's AI run lease, A8 video_projects.info, the A7 fix's media cut-out choice and info, A7 posts.image, the A6 fix's Telegram queue columns, A5 posts.plan + research_findings.rejected, A4 research agent report fields, the A3 fix posts.giveaway, A3 quality review columns + product colour in words, products.stock three-state (unknown = null), A2 posts.ai, A1 AI tables, brain_version and its triggers; B9 Telegram reports + chat index, B8 Meta account owner + data requests, B6 post idempotency keys, B5 media name, then the security migration (forced RLS goes with it)
    // (LI1) the accepted notices of platforms that need their own
    expect(await migrateDown(db.url, 1)).toEqual(["0031_platform_notices"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'workspaces' and column_name = 'platform_notices'")).rowCount).toBe(0);
    // (AD2) the admin dashboard, part 2 (its permission keys leave the built-in roles too)
    expect((await c.query("select permissions from admin_roles where id = 'billing'")).rows[0].permissions).toContain("billing.manage");
    expect(await migrateDown(db.url, 1)).toEqual(["0030_admin_business"]);
    expect((await c.query("select 1 from information_schema.tables where table_name in ('admin_settings', 'announcements')")).rowCount).toBe(0);
    for (const [t, col] of [["plans", "edited_at"], ["subscriptions", "price"], ["subscriptions", "pending_price"], ["invoices", "refunded"]]) expect((await c.query("select 1 from information_schema.columns where table_name = $1 and column_name = $2", [t, col])).rowCount, col).toBe(0);
    expect((await c.query("select permissions from admin_roles where id = 'billing'")).rows[0].permissions).toEqual(["overview.view", "users.view", "workspaces.view"]);
    // (BT1) a software business's plans and features: the billing period and what the link opens
    expect(await migrateDown(db.url, 1)).toEqual(["0029_plan_products"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'products' and column_name in ('billing_period', 'link_kind')")).rowCount).toBe(0);
    // (AD1) the admin dashboard: staff tables, two-factor, the suspension columns
    expect(await migrateDown(db.url, 1)).toEqual(["0028_admin"]);
    expect((await c.query("select 1 from information_schema.tables where table_name in ('admin_roles', 'staff', 'staff_sessions', 'admin_audit', 'two_factors')")).rowCount).toBe(0);
    expect((await c.query("select 1 from information_schema.columns where (table_name = 'users' and column_name in ('two_factor_enabled', 'suspended_at')) or (table_name = 'workspaces' and column_name = 'suspended_at')")).rowCount).toBe(0);
    // (B11a) billing core: trial claims, the fake provider's records, the post top-up ledger (the video credit ledger back)
    expect(await migrateDown(db.url, 1)).toEqual(["0027_billing_core"]);
    expect((await c.query("select 1 from information_schema.tables where table_name in ('trial_claims', 'fake_billing', 'post_credit_ledger')")).rowCount).toBe(0);
    expect((await c.query("select 1 from information_schema.tables where table_name = 'video_credit_ledger'")).rowCount).toBe(1);
    expect(await migrateDown(db.url, 1)).toEqual(["0026_post_comments"]);
    expect((await c.query("select 1 from information_schema.tables where table_name = 'post_comments'")).rowCount).toBe(0);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'trend_settings' and column_name = 'comments_on'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0025_trend_checks"]);
    expect((await c.query("select 1 from information_schema.tables where table_name = 'trend_checks'")).rowCount).toBe(0);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'trend_settings' and column_name = 'check_on'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0024_insights_notes"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'account_insights' and column_name = 'notes'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0023_account_insights"]);
    expect((await c.query("select 1 from information_schema.tables where table_name = 'account_insights'")).rowCount).toBe(0);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'trend_settings' and column_name = 'insights_on'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0022_trend_signals"]);
    for (const t of ["trend_settings", "trend_signals"]) expect((await c.query("select 1 from information_schema.tables where table_name = $1", [t])).rowCount, t).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0021_browser_job_steps"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'browser_jobs' and column_name = 'steps'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0020_browser_route"]);
    for (const t of ["browser_devices", "browser_device_links", "browser_pair_codes", "browser_jobs"]) expect((await c.query("select 1 from information_schema.tables where table_name = $1", [t])).rowCount, t).toBe(0);
    for (const [t, col] of [["workspaces", "publish_route"], ["social_accounts", "link"], ["post_metrics", "source"]]) expect((await c.query("select 1 from information_schema.columns where table_name = $1 and column_name = $2", [t, col])).rowCount, col).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0019_learning"]);
    for (const t of ["brain_signals", "brain_lessons"]) expect((await c.query("select 1 from information_schema.tables where table_name = $1", [t])).rowCount, t).toBe(0);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'insights' and column_name = 'explanation'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0018_auto_plan"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'automation_rules' and column_name = 'plan_next_week'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0017_ai_run_lease"]);
    for (const col of ["owner", "lease_until", "starts"]) expect((await c.query("select 1 from information_schema.columns where table_name = 'ai_runs' and column_name = $1", [col])).rowCount, col).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0016_video_info"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'video_projects' and column_name = 'info'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0015_media_cutout"]);
    for (const col of ["cutout_choice", "info"]) expect((await c.query("select 1 from information_schema.columns where table_name = 'media_assets' and column_name = $1", [col])).rowCount, col).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0014_posts_image"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'posts' and column_name = 'image'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0013_telegram_queue"]);
    for (const col of ["payload", "state", "stage", "attempts", "done_at"]) expect((await c.query("select 1 from information_schema.columns where table_name = 'telegram_updates' and column_name = $1", [col])).rowCount, col).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0012_strategy_agent"]);
    for (const [t, col] of [["posts", "plan"], ["research_findings", "rejected"]]) expect((await c.query("select 1 from information_schema.columns where table_name = $1 and column_name = $2", [t, col])).rowCount, col).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0011_research_agent"]);
    for (const [t, col] of [["research_reports", "made_by"], ["research_reports", "sources"], ["research_findings", "sources"], ["research_competitors", "url"]]) expect((await c.query("select 1 from information_schema.columns where table_name = $1 and column_name = $2", [t, col])).rowCount, col).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0010_posts_giveaway"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'posts' and column_name = 'giveaway'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0009_quality_review"]);
    for (const [t, col] of [["quality_runs", "review"], ["quality_runs", "needs_person"], ["products", "color_name"]]) expect((await c.query("select 1 from information_schema.columns where table_name = $1 and column_name = $2", [t, col])).rowCount, col).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0008_products_stock_unknown"]);
    expect((await c.query("select is_nullable, column_default from information_schema.columns where table_name = 'products' and column_name = 'stock'")).rows[0]).toEqual({ is_nullable: "NO", column_default: "0" });
    expect(await migrateDown(db.url, 1)).toEqual(["0007_posts_ai"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'posts' and column_name = 'ai'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0006_ai"]);
    for (const t of ["ai_usage", "ai_runs", "ai_cache", "ai_spend_global"]) expect((await c.query("select 1 from information_schema.tables where table_name = $1", [t])).rowCount, t).toBe(0);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'workspaces' and column_name = 'brain_version'")).rowCount).toBe(0);
    expect((await c.query("select 1 from pg_proc where proname in ('cb_brain_version_bump', 'cb_brain_version_on_workspace')")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0005_telegram_bot"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'telegram_links' and column_name = 'reports_sent'")).rowCount).toBe(0);
    expect((await c.query("select 1 from pg_indexes where indexname = 'telegram_messages_chat_at_idx'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0004_meta_accounts"]);
    expect((await c.query("select 1 from information_schema.tables where table_name = 'platform_data_requests'")).rowCount).toBe(0);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'social_accounts' and column_name = 'platform_user_id'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0003_posts_idempotency"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'posts' and column_name = 'idempotency_key'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0002_media_name"]);
    expect((await c.query("select 1 from information_schema.columns where table_name = 'media_assets' and column_name = 'name'")).rowCount).toBe(0);
    expect(await migrateDown(db.url, 1)).toEqual(["0001_security"]);
    const forced = await c.query("select count(*) from pg_class where relforcerowsecurity and relnamespace = 'public'::regnamespace");
    expect(Number(forced.rows[0].count)).toBe(0);

    expect(await migrateDown(db.url, Infinity)).toEqual(["0000_init"]);
    expect(await publicTables()).toBe(0);
    expect(await appliedMigrations(c)).toEqual([]);

    await migrateUp(db.url);
    expect(await publicTables()).toBe(tables);
    expect(await appliedMigrations(c)).toEqual(journal().map((e) => e.tag));
  });

  it("running up again changes nothing", async () => {
    await migrateUp(db.url);
    expect(await appliedMigrations(c)).toHaveLength(journal().length);
  });

  it("(B11a fix 1) up brings stale plan rows in line with the shared plan data (cards, prices, limits, gates)", async () => {
    // a database made before the 2026-12-24 plan cards: old features, no gates, an old price and limit
    await c.query(`update plans set features = '["Weekly research", "Best-time scheduling", "Client approval links"]'::jsonb, gates = '[]'::jsonb, name = 'Old', limits = '{"posts": 1, "workspaces": 1, "seats": 1, "images": 9}'::jsonb, prices = '{"USD": {"month": 1, "year": 10}}'::jsonb`);
    await migrateUp(db.url);
    const rows = (await c.query("select id, name, tagline, prices, limits, gates, features, popular, position from plans order by position")).rows;
    expect(rows).toEqual(planRows());
    expect(JSON.stringify(rows)).not.toMatch(/Client approval links|Best-time scheduling|images/);
    expect(rows.find((r) => r.id === "growth").gates).toEqual(expect.arrayContaining(["autopilot", "campaigns"]));
  });

  it("(AD2) a database from AD1 gets the new permissions on its built-in roles once; a role somebody edited keeps the edits", async () => {
    const old = await createEmptyDatabase();
    try {
      await migrateUp(old.url);
      expect(await migrateDown(old.url, 2)).toEqual(["0031_platform_notices", "0030_admin_business"]);
      const o = new pg.Client({ connectionString: old.url });
      await o.connect();
      try {
        await o.query("update admin_roles set permissions = '{overview.view,privacy.export}', description = 'Our own words' where id = 'support'");
        await o.query("insert into admin_roles (id, name, permissions) values ('custom-1', 'Account checker', '{users.view}')");
        await migrateUp(old.url);
        const roles = new Map((await o.query("select id, description, permissions from admin_roles")).rows.map((r) => [r.id, r]));
        expect(roles.get("support")).toMatchObject({ description: "Our own words", permissions: ["overview.view", "privacy.export", "billing.view", "system.view"] });
        expect(roles.get("billing")).toMatchObject({ description: expect.stringMatching(/refunds and extra posts/), permissions: ["overview.view", "users.view", "workspaces.view", "billing.view", "billing.manage"] });
        expect(roles.get("read_only").permissions).toEqual(expect.arrayContaining(["staff.view", "audit.view", "billing.view", "ai.view", "system.view"]));
        expect(roles.get("custom-1").permissions, "custom roles get nothing by themselves").toEqual(["users.view"]);
        expect(roles.get("super_admin").permissions).toEqual([]);
      } finally {
        await o.end();
      }
    } finally {
      await old.drop();
    }
  });

  it("run as the non-superuser cb_migrator in production: it owns the tables and is itself filtered by forced RLS", async () => {
    const fresh = await createEmptyDatabase();
    try {
      const admin = new pg.Client({ connectionString: fresh.url });
      await admin.connect();
      await bootstrapRoles(admin, { migrator: "test-migrator-password" });
      await admin.end();
      const u = new URL(fresh.url);
      u.username = "cb_migrator";
      u.password = "test-migrator-password";
      await migrateUp(u.toString());
      const m = new pg.Client({ connectionString: u.toString() });
      await m.connect();
      try {
        const owner = await m.query("select tableowner from pg_tables where schemaname = 'public' and tablename = 'posts'");
        expect(owner.rows[0].tableowner).toBe("cb_migrator");
        // Owner but not exempt: with FORCE ROW LEVEL SECURITY and no workspace set, it sees no rows.
        await m.query("insert into plans (id, name) values ('p', 'P')");
        await expect(
          m.query("insert into workspaces (id, name, plan_id, status) values ('00000000-0000-4000-8000-000000000001', 'x', 'p', 'setup')"),
        ).rejects.toThrow(/row-level security/);
        expect((await m.query("select count(*)::int as n from workspaces")).rows[0].n).toBe(0);
      } finally {
        await m.end();
      }
    } finally {
      await fresh.drop();
    }
  });
});
