/* ContentBee database schema (specs/backend/data-model.md). Column names are snake_case (Drizzle `casing: "snake_case"`).
   Rules: every workspace table has workspace_id + the workspace_isolation policy (RLS, forced in migration 0001);
   a child references its parent with (workspace_id, parent_id) so a row can never point into another workspace;
   parents declare unique (workspace_id, id). The schema guard test (src/__tests__/schema-guard.test.ts) enforces this. */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { bytea, createdAt, oneOf, tstz, updatedAt, workspacePolicy, workspaceSelfPolicy } from "./helpers";

/* ---------- value lists (CHECK constraints; the code imports the same lists) ---------- */
/** (B11a) `read_only`: a cancelled or unpaid workspace (seen and exported, nothing planned, written or published). */
export const WORKSPACE_STATUSES = ["setup", "active", "deletion_pending", "read_only"] as const;
export const ROLES = ["owner", "editor", "approver", "viewer"] as const;
export const MEMBER_STATUSES = ["invited", "active", "removed"] as const;
export const PUBLISH_MODES = ["approval", "autopilot"] as const;
export const LOGO_ON_POSTS = ["never", "corner", "big"] as const;
export const TIME_FORMATS = ["24-hour", "12-hour"] as const;
export const WEEK_STARTS = ["monday", "sunday", "saturday"] as const;
export const MEDIA_KINDS = ["image", "video", "logo"] as const;
export const MEDIA_SOURCES = ["upload", "ai", "render", "derived"] as const;
export const MEDIA_STATUSES = ["pending", "scanning", "ready", "rejected"] as const;
export const ACCOUNT_STATUSES = ["connected", "needs_reconnect"] as const;
export const CAMPAIGN_STATUSES = ["draft", "active", "finished"] as const;
export const RESEARCH_LABELS = ["verified", "estimated", "ai"] as const;
export const POST_STATUSES = ["idea", "draft", "review", "approved", "scheduled", "publishing", "published", "failed", "reconnect"] as const;
export const APPROVAL_ACTIONS = ["approve", "unapprove", "reject", "request_changes", "auto_approve"] as const;
export const APPROVAL_VIA = ["web", "telegram", "autopilot"] as const;
export const RENDER_STATES = ["idle", "rendering", "done", "failed"] as const;
export const JOB_STATES = ["queued", "publishing", "published", "failed", "reconnect"] as const;
export const ERROR_CLASSES = ["transient", "permanent", "auth", "unknown"] as const;
export const METRIC_WINDOWS = ["1h", "24h", "2d", "3d", "4d", "5d", "6d", "7d", "weekly"] as const;
/** (X1) Where a metric came from: the platform's API, or what the page showed in the customer's browser. */
export const METRIC_SOURCES = ["api", "browser"] as const;
/** (X1) How a workspace publishes: the official API, or the ContentBee extension in the customer's own browser. */
export const PUBLISH_ROUTES = ["api", "browser"] as const;
/** (X1) How an account was linked: the official login, or picked from what the browser extension found. */
export const ACCOUNT_LINKS = ["oauth", "browser"] as const;
export const BROWSER_JOB_KINDS = ["publish", "readMetrics", "listAccounts", "ping", "readTrends", "readInsights", "readComments", "postReply"] as const;
/** (R1) The kinds of trend page the extension reads. */
export const TREND_KINDS = ["hashtag", "explore", "competitor"] as const;
export const BROWSER_JOB_STATES = ["pending", "sent", "done", "failed", "expired", "cancelled"] as const;
export const ROLLUP_GRAINS = ["day", "week"] as const;
export const TG_KINDS = ["system", "bot", "preview", "me"] as const;
export const TG_DIRECTIONS = ["out", "in"] as const;
export const AUDIT_VIA = ["web", "telegram", "ai", "autopilot", "system"] as const;
/** (B11a) `incomplete`: signed up, no card yet (the trial starts at the provider's checkout). */
export const SUBSCRIPTION_STATUSES = ["incomplete", "trialing", "active", "past_due", "canceled"] as const;
export const INVOICE_KINDS = ["subscription", "proration", "topup"] as const;
export const CREDIT_REASONS = ["topup", "used", "adjust"] as const;
export const TRIAL_CLAIM_KINDS = ["card", "user", "page"] as const;
/** (BT1) A software business's plan or feature: how often its price is paid, and what its link opens (the shared lists). */
export const PRODUCT_BILLING_PERIODS = ["month", "year"] as const;
export const PRODUCT_LINK_KINDS = ["signup", "trial", "demo"] as const;
export const BILLING_CYCLES = ["month", "year"] as const;
/** (AD2) Announcement banners (the shared lists, rules/announcements.ts). */
export const ANNOUNCEMENT_LEVELS = ["info", "warning", "critical"] as const;
export const ANNOUNCEMENT_AUDIENCES = ["all", "plan", "workspace"] as const;
export const INVOICE_STATUSES = ["paid", "due", "failed"] as const;
export const AI_USAGE_STATUSES = ["reserved", "recorded", "released"] as const;
export const AI_RUN_STATUSES = ["queued", "running", "done", "failed"] as const;

/* =====================================================================================
   Global tables (no workspace_id). Keep this list in sync with GLOBAL_TABLES below.
   ===================================================================================== */

/** Plan catalogue (seeded). Prices per currency: { "USD": { "month": 19, "year": 190 } }. (AD2) `edited_at`: staff changed
 *  this plan on the admin Plans page, so `syncPlans` keeps its prices, limits, gates and features from then on. */
export const plans = pgTable("plans", {
  id: text().primaryKey(),
  name: text().notNull(),
  tagline: text().notNull().default(""),
  prices: jsonb().notNull().default({}),
  limits: jsonb().notNull().default({}),
  features: jsonb().notNull().default([]),
  /** (B11a) What the plan unlocks (shared/rules/billing.ts GATES). */
  gates: jsonb().notNull().default([]),
  popular: boolean().notNull().default(false),
  position: smallint().notNull().default(0),
  providerPriceIds: jsonb().notNull().default({}),
  createdAt: createdAt(),
  editedAt: tstz(),
});

/** (AD2) Product-wide settings staff change (switches, the free trial, AI cost alerts, caption languages and market packs
 *  switched off): one JSON value per key, read through shared/rules/system-settings.ts (a missing key = the code
 *  default). cb_app may read them, only cb_system (the admin services) writes. Never a secret. */
export const adminSettings = pgTable("admin_settings", {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedAt: updatedAt(),
  /** The staff member (a user id). A plain reference: the admin audit keeps who, when and why. */
  updatedBy: text(),
});

/** (AD2) Announcement banners for customers (shared/rules/announcements.ts): plain text, to everyone, one plan or one
 *  workspace (`audience_id`: the plan's or the workspace's id), from `starts_at` until `ends_at` (null: until staff end
 *  it). Reached only as cb_system: the API filters them for the workspace that asks. */
export const announcements = pgTable(
  "announcements",
  {
    id: uuid().primaryKey(),
    text: text().notNull(),
    level: text().notNull().default("info"),
    audience: text().notNull().default("all"),
    audienceId: text(),
    startsAt: tstz().notNull(),
    endsAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("announcements_starts_at_idx").on(t.startsAt.desc()),
    oneOf("announcements_level_check", t.level, ANNOUNCEMENT_LEVELS),
    oneOf("announcements_audience_check", t.audience, ANNOUNCEMENT_AUDIENCES),
    check("announcements_target_check", sql`(${t.audience} = 'all') = (${t.audienceId} is null)`),
    check("announcements_dates_check", sql`${t.endsAt} is null or ${t.endsAt} > ${t.startsAt}`),
  ],
);

/** (B11a) One free trial per card fingerprint, per account (user) and per connected Facebook Page: a hash of each,
 *  kept after the workspace is gone (that is the point). Global: a trial is claimed across workspaces. */
export const trialClaims = pgTable(
  "trial_claims",
  {
    kind: text().notNull(),
    valueHash: text().notNull(),
    /** The workspace whose trial used it (a plain reference: this table is global, so not "workspace_id"). */
    claimedBy: uuid().notNull(),
    userId: text(),
    at: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.valueHash] }), oneOf("trial_claims_kind_check", t.kind, TRIAL_CLAIM_KINDS)],
);

/** (B11a) The fake payment provider's own records (customers, subscriptions, checkout sessions, transactions): what a
 *  real provider keeps on its side. Development and tests only (BILLING_PROVIDER=fake). */
export const fakeBilling = pgTable(
  "fake_billing",
  {
    id: text().primaryKey(),
    kind: text().notNull(),
    data: jsonb().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("fake_billing_kind_idx").on(t.kind)],
);

/* Identity: Better Auth's core schema (plural names; `accounts` renamed to auth_accounts, mapped in B3). */
export const users = pgTable("users", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  /** (AD1) Better Auth's two-factor plugin: an authenticator app is set up (staff only, for now). */
  twoFactorEnabled: boolean().notNull().default(false),
  /** (AD1) Suspended by ContentBee staff: no session can be made (every sign-in way), the old ones were deleted. */
  suspendedAt: tstz(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text().primaryKey(),
    expiresAt: tstz().notNull(),
    token: text().notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text(),
    userAgent: text(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: tstz(),
    refreshTokenExpiresAt: tstz(),
    scope: text(),
    password: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("auth_accounts_user_id_idx").on(t.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: tstz().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

/** (AD1) Better Auth's two-factor plugin: one row per person with an authenticator app. `secret` and `backup_codes` are
 *  encrypted with the auth secret (never shown again after setup); `verified` is false until the first code is entered. */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: text().primaryKey(),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    verified: boolean().notNull().default(true),
    failedVerificationCount: integer().notNull().default(0),
    lockedUntil: tstz(),
  },
  (t) => [uniqueIndex("two_factors_user_id_key").on(t.userId)],
);

/* (AD1) Staff: ContentBee's own people, separate from workspace members (specs/backend/security.md §8). Global tables,
   reachable only through the API's admin services (cb_system); cb_app has no privilege on them (migration 0028). */

/** Staff roles: built-in rows (super_admin, support, billing, read_only; synced on migrate) and custom ones. Permission
 *  keys come from shared/rules/admin-permissions.ts; Super admin's are "all", computed in code (stored empty). */
export const adminRoles = pgTable("admin_roles", {
  id: text().primaryKey(),
  name: text().notNull().unique(),
  description: text().notNull().default(""),
  permissions: text().array().notNull().default(sql`'{}'::text[]`),
  builtIn: boolean().notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A person who is staff, with one role. The first Super admin is made by the CLI only (admin:grant). */
export const staff = pgTable(
  "staff",
  {
    id: uuid().primaryKey(),
    userId: text()
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: text()
      .notNull()
      .references(() => adminRoles.id),
    /** Who added them (a user id; null: the CLI). A plain reference: the audit keeps the history. */
    addedBy: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    disabledAt: tstz(),
  },
  (t) => [index("staff_role_id_idx").on(t.roleId)],
);

/** Staff sessions that passed the two-step code (when), and the workspace this session views as the customer (until). */
export const staffSessions = pgTable("staff_sessions", {
  sessionId: text()
    .primaryKey()
    .references(() => sessions.id, { onDelete: "cascade" }),
  userId: text().notNull(),
  verifiedAt: tstz().notNull(),
  viewAsWorkspaceId: uuid(),
  viewAsUntil: tstz(),
});

/** Every staff action (append-only: cb_app has nothing, cb_system may insert and read). `staff_user_id` null = the CLI;
 *  plain references, so the history outlives the people and things in it. */
export const adminAudit = pgTable(
  "admin_audit",
  {
    id: uuid().primaryKey(),
    at: tstz().notNull().defaultNow(),
    staffUserId: text(),
    staffLabel: text().notNull(),
    permission: text().notNull(),
    action: text().notNull(),
    targetType: text().notNull(),
    targetId: text(),
    targetLabel: text().notNull().default(""),
    reason: text().notNull().default(""),
    detail: jsonb().notNull().default({}),
    ip: text(),
  },
  (t) => [index("admin_audit_at_idx").on(t.at.desc()), index("admin_audit_staff_idx").on(t.staffUserId, t.at.desc()), index("admin_audit_target_idx").on(t.targetType, t.targetId)],
);

/** Telegram webhook idempotency and hand-off (kept 7 days). (A6 fix) The webhook stores the update and answers at once;
 *  the `telegram` queue's worker runs it. `state`: queued → done | failed; `stage` says how far a run got (heard: the
 *  member's message is in the chat log; acting: the action started, so a retry never runs it again). The payload is
 *  cleared when the update is done. Rows from before 0013 are done. */
export const telegramUpdates = pgTable("telegram_updates", {
  updateId: bigint({ mode: "number" }).primaryKey(),
  receivedAt: createdAt(),
  payload: jsonb(),
  state: text().notNull().default("done"),
  stage: text(),
  attempts: integer().notNull().default(0),
  doneAt: tstz(),
});

/** Billing webhook idempotency; matched to a workspace in the handler. */
export const billingEvents = pgTable(
  "billing_events",
  {
    provider: text().notNull(),
    eventId: text().notNull(),
    receivedAt: createdAt(),
    payload: jsonb().notNull(),
    processedAt: tstz(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.eventId] })],
);

/** (B8) Data-deletion and deauthorize requests from a platform (security.md §7). Not workspace-scoped: one login can
 *  have connected accounts in several workspaces. Only a hash of the platform user id is kept. */
export const platformDataRequests = pgTable(
  "platform_data_requests",
  {
    id: uuid().primaryKey(),
    platform: text().notNull(),
    kind: text().notNull(),
    platformUserHash: text().notNull(),
    confirmationCode: text().notNull(),
    status: text().notNull().default("received"),
    accounts: integer().notNull().default(0),
    receivedAt: createdAt(),
    completedAt: tstz(),
  },
  (t) => [
    uniqueIndex("platform_data_requests_code_key").on(t.confirmationCode),
    oneOf("platform_data_requests_kind_check", t.kind, ["deletion", "deauthorize"]),
    oneOf("platform_data_requests_status_check", t.status, ["received", "done"]),
  ],
);

/* =====================================================================================
   Workspace and team
   ===================================================================================== */

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid().primaryKey(),
    name: text().notNull(),
    category: text().notNull().default(""),
    initials: text().notNull().default(""),
    color: text().notNull().default(""),
    city: text().notNull().default(""),
    planId: text()
      .notNull()
      .references(() => plans.id),
    about: text().notNull().default(""),
    audience: text().notNull().default(""),
    website: text().notNull().default(""),
    phone: text().notNull().default(""),
    openingHours: jsonb().notNull().default([]),
    delivery: text().array().notNull().default(sql`'{}'::text[]`),
    ordersByInbox: boolean().notNull().default(false),
    logoOnPosts: text().notNull().default("corner"),
    status: text().notNull().default("setup"),
    deletionAt: tstz(),
    managedByWorkspaceId: uuid().references((): AnyPgColumn => workspaces.id),
    createdBy: text().references(() => users.id),
    // Region: null until onboarding picks it (status 'setup'); required once active.
    regionMarket: text(),
    regionCountry: text(),
    timezone: text(),
    currency: text(),
    locale: text(),
    timeFormat: text(),
    weekStart: text(),
    captionLanguages: text().array().notNull().default(sql`'{}'::text[]`),
    defaultLanguage: text(),
    languagePerPlatform: jsonb().notNull().default({}),
    markets: text().array().notNull().default(sql`'{}'::text[]`),
    featureSwitches: jsonb().notNull().default({}),
    pausedUntil: tstz(),
    pausedForever: boolean().notNull().default(false),
    /** (A1) Goes up when the business brain changes (profile, brand kit, products; triggers in migration 0006).
     *  Part of every AI cache key, so a changed brain never reuses an old answer. */
    brainVersion: integer().notNull().default(0),
    /** (X1) The publishing route; null = the server's PUBLISH_ROUTE_DEFAULT. */
    publishRoute: text(),
    /** (X1) When (and by whom) the risk notice of the browser route was accepted ("I understand"). */
    browserAckAt: tstz(),
    browserAckBy: uuid(),
    /** (X1) "Pause browser posting": jobs wait (and fail after the grace window) instead of going to the browser. */
    browserPaused: boolean().notNull().default(false),
    /** (LI1) The platforms whose own risk notice was accepted, when and by whom ({ [platform]: { at, by } }; the registry
     *  says which need one). Without it the extension never opens that platform for this workspace. */
    platformNotices: jsonb().$type<Record<string, { at: string; by: string | null }>>().notNull().default({}),
    /** (AD1) Suspended by ContentBee staff: nothing publishes, no schedule runs for it, members can't make changes. */
    suspendedAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    oneOf("workspaces_status_check", t.status, WORKSPACE_STATUSES),
    oneOf("workspaces_logo_on_posts_check", t.logoOnPosts, LOGO_ON_POSTS),
    oneOf("workspaces_time_format_check", t.timeFormat, TIME_FORMATS),
    oneOf("workspaces_week_start_check", t.weekStart, WEEK_STARTS),
    oneOf("workspaces_publish_route_check", t.publishRoute, PUBLISH_ROUTES),
    check(
      "workspaces_active_has_region",
      sql`${t.status} = 'setup' or (${t.timezone} is not null and ${t.currency} is not null and ${t.locale} is not null and ${t.defaultLanguage} is not null and cardinality(${t.captionLanguages}) > 0)`,
    ),
    check("workspaces_not_own_manager", sql`${t.managedByWorkspaceId} is null or ${t.managedByWorkspaceId} <> ${t.id}`),
    index("workspaces_managed_by_idx").on(t.managedByWorkspaceId),
    workspaceSelfPolicy(),
  ],
);

const wsId = () =>
  uuid()
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" });

export const workspacePlatformModes = pgTable(
  "workspace_platform_modes",
  {
    workspaceId: wsId(),
    platform: text().notNull(),
    mode: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.platform] }), oneOf("workspace_platform_modes_mode_check", t.mode, PUBLISH_MODES), workspacePolicy()],
);

export const members = pgTable(
  "members",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    userId: text().references(() => users.id),
    email: text().notNull(),
    /** Name given in the invite; the user's own name wins once they accept. */
    name: text().notNull().default(""),
    color: text().notNull().default(""),
    role: text().notNull(),
    status: text().notNull().default("invited"),
    inviteTokenHash: text(),
    inviteExpiresAt: tstz(),
    invitedBy: uuid(),
    acceptedAt: tstz(),
    lastActiveAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("members_ws_id_key").on(t.workspaceId, t.id),
    uniqueIndex("members_ws_email_key").on(t.workspaceId, sql`lower(${t.email})`),
    uniqueIndex("members_one_owner_key").on(t.workspaceId).where(sql`role = 'owner' and status = 'active'`),
    uniqueIndex("members_ws_user_key").on(t.workspaceId, t.userId).where(sql`user_id is not null`),
    index("members_user_id_idx").on(t.userId),
    foreignKey({ name: "members_invited_by_fk", columns: [t.workspaceId, t.invitedBy], foreignColumns: [t.workspaceId, t.id] }),
    oneOf("members_role_check", t.role, ROLES),
    oneOf("members_status_check", t.status, MEMBER_STATUSES),
    workspacePolicy(),
  ],
);

/** A (workspace_id, member_id) reference to members. */
const memberFk = (name: string, ws: AnyPgColumn, col: AnyPgColumn) =>
  foreignKey({ name, columns: [ws, col], foreignColumns: [members.workspaceId, members.id] });

export const memberPrefs = pgTable(
  "member_prefs",
  {
    workspaceId: wsId(),
    memberId: uuid().notNull(),
    notify: jsonb().notNull().default({}),
    quietOn: boolean().notNull().default(false),
    quietFrom: text(),
    quietTo: text(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.memberId] }), memberFk("member_prefs_member_fk", t.workspaceId, t.memberId).onDelete("cascade"), workspacePolicy()],
);

export const onboardingDrafts = pgTable(
  "onboarding_drafts",
  {
    workspaceId: wsId().primaryKey(),
    step: smallint().notNull().default(0),
    data: jsonb().notNull().default({}),
    updatedAt: updatedAt(),
  },
  () => [workspacePolicy()],
);

/* =====================================================================================
   Media, business brain
   ===================================================================================== */

export const mediaAssets = pgTable(
  "media_assets",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    kind: text().notNull(),
    source: text().notNull(),
    storageKey: text().notNull(),
    /** The file name the owner uploaded (shown in the library). */
    name: text().notNull().default(""),
    mime: text().notNull(),
    bytes: bigint({ mode: "number" }).notNull().default(0),
    width: integer(),
    height: integer(),
    durationMs: integer(),
    sha256: text(),
    status: text().notNull().default("pending"),
    rejectReason: text(),
    parentId: uuid(),
    purpose: text(),
    /** (A7 browser test) A product photo: the owner's choice for its images ("cutout" | "framed"; null = the edge check decides). */
    cutoutChoice: text(),
    /** (A7 browser test) What code measured about a derived file: a cut-out's edge contact and whether the service ran on its test key. */
    info: jsonb(),
    createdBy: uuid(),
    deletedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("media_assets_ws_id_key").on(t.workspaceId, t.id),
    uniqueIndex("media_assets_dedupe_key")
      .on(t.workspaceId, t.sha256, sql`coalesce(${t.purpose}, '')`)
      .where(sql`parent_id is null and deleted_at is null and sha256 is not null`),
    index("media_assets_ws_parent_idx").on(t.workspaceId, t.parentId),
    foreignKey({ name: "media_assets_parent_fk", columns: [t.workspaceId, t.parentId], foreignColumns: [t.workspaceId, t.id] }).onDelete("cascade"),
    memberFk("media_assets_created_by_fk", t.workspaceId, t.createdBy),
    oneOf("media_assets_kind_check", t.kind, MEDIA_KINDS),
    oneOf("media_assets_source_check", t.source, MEDIA_SOURCES),
    oneOf("media_assets_status_check", t.status, MEDIA_STATUSES),
    check("media_assets_bytes_check", sql`${t.bytes} >= 0`),
    check("media_assets_cutout_choice_check", sql`${t.cutoutChoice} is null or ${t.cutoutChoice} in ('cutout', 'framed')`),
    workspacePolicy(),
  ],
);

const mediaFk = (name: string, ws: AnyPgColumn, col: AnyPgColumn) =>
  foreignKey({ name, columns: [ws, col], foreignColumns: [mediaAssets.workspaceId, mediaAssets.id] });

/** Short-lived public links for platforms that pull media (architecture §15). */
export const mediaLinks = pgTable(
  "media_links",
  {
    tokenHash: text().primaryKey(),
    workspaceId: wsId(),
    mediaId: uuid().notNull(),
    purpose: text().notNull().default(""),
    expiresAt: tstz().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("media_links_ws_media_idx").on(t.workspaceId, t.mediaId), mediaFk("media_links_media_fk", t.workspaceId, t.mediaId).onDelete("cascade"), workspacePolicy()],
);

export const brandKits = pgTable(
  "brand_kits",
  {
    workspaceId: wsId().primaryKey(),
    tone: text().notNull().default(""),
    /** Ordered BrandColor[] (hex + role). */
    colors: jsonb().notNull().default([]),
    banned: text().array().notNull().default(sql`'{}'::text[]`),
    hashtags: text().array().notNull().default(sql`'{}'::text[]`),
    ctas: text().array().notNull().default(sql`'{}'::text[]`),
    logoMediaId: uuid(),
    logoDarkMediaId: uuid(),
    updatedAt: updatedAt(),
  },
  (t) => [mediaFk("brand_kits_logo_fk", t.workspaceId, t.logoMediaId), mediaFk("brand_kits_logo_dark_fk", t.workspaceId, t.logoDarkMediaId), workspacePolicy()],
);

export const products = pgTable(
  "products",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    name: text().notNull(),
    category: text().notNull().default(""),
    /** In the workspace currency; null until the owner types it (never guessed). */
    price: numeric({ precision: 14, scale: 2, mode: "number" }),
    priceKnown: boolean().notNull().default(false),
    sizes: text().notNull().default(""),
    /** null = unknown (the owner hasn't said; counts as available), above 0 = in stock, 0 = out of stock. Never guessed. */
    stock: integer(),
    color: text().notNull().default(""),
    /** (A3) The colour in words ("mid blue"), read from the photo or typed by the owner. */
    colorName: text().notNull().default(""),
    shape: text().notNull().default(""),
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    confirmedTags: text().array().notNull().default(sql`'{}'::text[]`),
    /** Name per extra caption language. */
    names: jsonb().notNull().default({}),
    promote: boolean().notNull().default(true),
    description: text().notNull().default(""),
    url: text().notNull().default(""),
    sku: text().notNull().default(""),
    availability: text().notNull().default(""),
    /** (BT1) Only for a software business's plan or feature: how often the price is paid, and what `url` opens. */
    billingPeriod: text(),
    linkKind: text(),
    deletedAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("products_ws_id_key").on(t.workspaceId, t.id),
    index("products_ws_list_idx").on(t.workspaceId, t.deletedAt, t.name),
    check("products_price_check", sql`${t.price} is null or ${t.price} >= 0`),
    check("products_price_known_check", sql`not ${t.priceKnown} or ${t.price} is not null`),
    check("products_stock_check", sql`${t.stock} is null or ${t.stock} >= 0`),
    oneOf("products_billing_period_check", t.billingPeriod, PRODUCT_BILLING_PERIODS),
    oneOf("products_link_kind_check", t.linkKind, PRODUCT_LINK_KINDS),
    workspacePolicy(),
  ],
);

const productFk = (name: string, ws: AnyPgColumn, col: AnyPgColumn) =>
  foreignKey({ name, columns: [ws, col], foreignColumns: [products.workspaceId, products.id] });

/** A product's photos in order (first = main). Originals are kept as references for the image agent. */
export const productMedia = pgTable(
  "product_media",
  {
    workspaceId: wsId(),
    productId: uuid().notNull(),
    mediaId: uuid().notNull(),
    position: smallint().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.productId, t.mediaId] }),
    productFk("product_media_product_fk", t.workspaceId, t.productId).onDelete("cascade"),
    mediaFk("product_media_media_fk", t.workspaceId, t.mediaId).onDelete("cascade"),
    workspacePolicy(),
  ],
);

/* =====================================================================================
   Social accounts
   ===================================================================================== */

export const socialAccounts = pgTable(
  "social_accounts",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    /** A platform id from the registry (never a DB enum: new platforms need no migration). */
    platform: text().notNull(),
    externalId: text().notNull(),
    name: text().notNull(),
    handle: text().notNull().default(""),
    accountType: text().notNull().default(""),
    followers: integer().notNull().default(0),
    status: text().notNull().default("connected"),
    tokenCiphertext: bytea(),
    tokenNonce: bytea(),
    tokenKeyId: text(),
    refreshCiphertext: bytea(),
    refreshNonce: bytea(),
    tokenExpiresAt: tstz(),
    scopes: text().array().notNull().default(sql`'{}'::text[]`),
    lastPostAt: tstz(),
    lastCheckedAt: tstz(),
    connectedBy: uuid(),
    /** (B8) The platform's app-scoped id of the person who logged in: data-deletion and deauthorize callbacks find
     *  their accounts by it. */
    platformUserId: text(),
    /** (X1) oauth = the official login (has tokens); browser = picked from the extension's account list (no token). */
    link: text().notNull().default("oauth"),
    /** (X1) The account's picture URL as the extension saw it (platform CDN only). */
    avatarUrl: text(),
    disconnectedAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("social_accounts_ws_id_key").on(t.workspaceId, t.id),
    index("social_accounts_platform_user_idx").on(t.platform, t.platformUserId).where(sql`platform_user_id is not null`),
    uniqueIndex("social_accounts_one_per_platform_key").on(t.workspaceId, t.platform).where(sql`disconnected_at is null`),
    memberFk("social_accounts_connected_by_fk", t.workspaceId, t.connectedBy),
    oneOf("social_accounts_status_check", t.status, ACCOUNT_STATUSES),
    oneOf("social_accounts_link_check", t.link, ACCOUNT_LINKS),
    workspacePolicy(),
  ],
);

export const oauthStates = pgTable(
  "oauth_states",
  {
    stateHash: text().primaryKey(),
    workspaceId: wsId(),
    platform: text().notNull(),
    memberId: uuid().notNull(),
    redirectTo: text().notNull().default(""),
    pkceVerifierEnc: bytea(),
    expiresAt: tstz().notNull(),
    usedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [index("oauth_states_ws_expires_idx").on(t.workspaceId, t.expiresAt), memberFk("oauth_states_member_fk", t.workspaceId, t.memberId).onDelete("cascade"), workspacePolicy()],
);

/** The pickable accounts from an official login, encrypted, until the owner picks one (15 min). */
export const pendingConnections = pgTable(
  "pending_connections",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    platform: text().notNull(),
    memberId: uuid().notNull(),
    stateHash: text().notNull(),
    candidatesCiphertext: bytea().notNull(),
    candidatesNonce: bytea().notNull(),
    keyId: text().notNull(),
    expiresAt: tstz().notNull(),
    usedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("pending_connections_ws_id_key").on(t.workspaceId, t.id),
    memberFk("pending_connections_member_fk", t.workspaceId, t.memberId).onDelete("cascade"),
    workspacePolicy(),
  ],
);

/* =====================================================================================
   Planning
   ===================================================================================== */

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    name: text().notNull(),
    status: text().notNull().default("draft"),
    startDate: date({ mode: "string" }).notNull(),
    endDate: date({ mode: "string" }).notNull(),
    goal: text().notNull().default(""),
    platforms: text().array().notNull().default(sql`'{}'::text[]`),
    sequence: text().array().notNull().default(sql`'{}'::text[]`),
    coverProductId: uuid(),
    paused: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("campaigns_ws_id_key").on(t.workspaceId, t.id),
    index("campaigns_ws_start_idx").on(t.workspaceId, t.startDate),
    productFk("campaigns_cover_product_fk", t.workspaceId, t.coverProductId),
    oneOf("campaigns_status_check", t.status, CAMPAIGN_STATUSES),
    check("campaigns_dates_check", sql`${t.endDate} >= ${t.startDate}`),
    workspacePolicy(),
  ],
);

const campaignFk = (name: string, ws: AnyPgColumn, col: AnyPgColumn) =>
  foreignKey({ name, columns: [ws, col], foreignColumns: [campaigns.workspaceId, campaigns.id] });

export const campaignProducts = pgTable(
  "campaign_products",
  {
    workspaceId: wsId(),
    campaignId: uuid().notNull(),
    productId: uuid().notNull(),
    position: smallint().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.campaignId, t.productId] }),
    campaignFk("campaign_products_campaign_fk", t.workspaceId, t.campaignId).onDelete("cascade"),
    productFk("campaign_products_product_fk", t.workspaceId, t.productId).onDelete("cascade"),
    workspacePolicy(),
  ],
);

/* =====================================================================================
   Content and approvals
   ===================================================================================== */

export const posts = pgTable(
  "posts",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    title: text().notNull().default(""),
    productId: uuid(),
    format: text().notNull(),
    status: text().notNull().default("idea"),
    scheduledAt: tstz(),
    score: smallint(),
    pillar: text().notNull().default(""),
    campaignId: uuid(),
    /** Campaign sequence step ("Teaser", "Launch", …). */
    step: text(),
    changesRequested: boolean().notNull().default(false),
    note: text(),
    failReason: text(),
    hasVideo: boolean().notNull().default(false),
    imageSeed: integer(),
    variantB: jsonb(),
    /** (A2) The text engine's caption options per platform and language, how they were made (shared/rules/captions.ts PostAi). */
    ai: jsonb(),
    /** (A3 fix) The giveaway the owner set ({prize, howToEnter, endsOn}); only then may a caption announce a giveaway. */
    giveaway: jsonb(),
    /** (A5) How the planner made this post: {why, by: "ai" | "rules", refs?} (shared/rules/strategy.ts PostPlan). */
    plan: jsonb(),
    /** (A7) The image the engine made (shared/rules/images.ts PostImage): renders per ratio (media ids), how, its check. */
    image: jsonb(),
    /** Optimistic lock (If-Match). */
    version: integer().notNull().default(1),
    /** Idempotency-Key of the request that made it (posts.create): a repeated key returns this post. */
    idempotencyKey: text(),
    createdBy: uuid(),
    deletedAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("posts_ws_id_key").on(t.workspaceId, t.id),
    index("posts_ws_scheduled_idx").on(t.workspaceId, t.scheduledAt),
    index("posts_ws_status_scheduled_idx").on(t.workspaceId, t.status, t.scheduledAt),
    index("posts_ws_campaign_idx").on(t.workspaceId, t.campaignId),
    uniqueIndex("posts_ws_idempotency_key").on(t.workspaceId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
    productFk("posts_product_fk", t.workspaceId, t.productId),
    campaignFk("posts_campaign_fk", t.workspaceId, t.campaignId),
    memberFk("posts_created_by_fk", t.workspaceId, t.createdBy),
    oneOf("posts_status_check", t.status, POST_STATUSES),
    check("posts_score_check", sql`${t.score} is null or (${t.score} between 0 and 100)`),
    workspacePolicy(),
  ],
);

const postFk = (name: string, ws: AnyPgColumn, col: AnyPgColumn) =>
  foreignKey({ name, columns: [ws, col], foreignColumns: [posts.workspaceId, posts.id] });

/** The platforms of a post are its rows here. `position` 0 is the first version (its captions mirror into ContentItem.captions). */
export const postVersions = pgTable(
  "post_versions",
  {
    workspaceId: wsId(),
    postId: uuid().notNull(),
    platform: text().notNull(),
    position: smallint().notNull().default(0),
    captions: jsonb().notNull().default({}),
    hashtags: text().array().notNull().default(sql`'{}'::text[]`),
    ratio: text().notNull().default(""),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.postId, t.platform] }), postFk("post_versions_post_fk", t.workspaceId, t.postId).onDelete("cascade"), workspacePolicy()],
);

/** Media on a post. platform '' = every platform of the post. */
export const postMedia = pgTable(
  "post_media",
  {
    workspaceId: wsId(),
    postId: uuid().notNull(),
    mediaId: uuid().notNull(),
    platform: text().notNull().default(""),
    position: smallint().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.postId, t.mediaId, t.platform] }),
    postFk("post_media_post_fk", t.workspaceId, t.postId).onDelete("cascade"),
    mediaFk("post_media_media_fk", t.workspaceId, t.mediaId).onDelete("cascade"),
    workspacePolicy(),
  ],
);

export const qualityRuns = pgTable(
  "quality_runs",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    postId: uuid().notNull(),
    ranAt: tstz().notNull().defaultNow(),
    score: smallint(),
    checks: jsonb().notNull().default([]),
    blocking: boolean().notNull().default(false),
    /** (A3) A person must look before it goes out (Autopilot never publishes it). */
    needsPerson: boolean().notNull().default(false),
    /** (A3) The AI reviewer's review (shared/rules/review.ts PostReview); null for runs before A3. */
    review: jsonb(),
  },
  (t) => [index("quality_runs_ws_post_idx").on(t.workspaceId, t.postId, t.ranAt.desc()), postFk("quality_runs_post_fk", t.workspaceId, t.postId).onDelete("cascade"), workspacePolicy()],
);

export const approvals = pgTable(
  "approvals",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    postId: uuid().notNull(),
    memberId: uuid(),
    action: text().notNull(),
    reason: text(),
    via: text().notNull(),
    at: tstz().notNull().defaultNow(),
  },
  (t) => [
    index("approvals_ws_post_idx").on(t.workspaceId, t.postId, t.at),
    postFk("approvals_post_fk", t.workspaceId, t.postId).onDelete("cascade"),
    memberFk("approvals_member_fk", t.workspaceId, t.memberId),
    oneOf("approvals_action_check", t.action, APPROVAL_ACTIONS),
    oneOf("approvals_via_check", t.via, APPROVAL_VIA),
    workspacePolicy(),
  ],
);

export const automationRules = pgTable(
  "automation_rules",
  {
    workspaceId: wsId().primaryKey(),
    /** Format → allowed on Autopilot. */
    formats: jsonb().notNull().default({}),
    minScore: smallint().notNull().default(90),
    alwaysAsk: text().array().notNull().default(sql`'{}'::text[]`),
    maxPerDay: smallint().notNull().default(3),
    quietFrom: text(),
    quietTo: text(),
    report: text().notNull().default(""),
    /** (AWP) After the weekly research, ContentBee plans next week by itself (on by default). */
    planNextWeek: boolean().notNull().default(true),
    updatedAt: updatedAt(),
  },
  (t) => [check("automation_rules_min_score_check", sql`${t.minScore} between 0 and 100`), check("automation_rules_max_per_day_check", sql`${t.maxPerDay} >= 0`), workspacePolicy()],
);

export const videoProjects = pgTable(
  "video_projects",
  {
    workspaceId: wsId(),
    postId: uuid().notNull(),
    title: text().notNull().default(""),
    lengthSec: smallint().notNull().default(15),
    ratio: text().notNull().default("9:16"),
    template: text().notNull().default(""),
    scenes: jsonb().notNull().default([]),
    music: jsonb().notNull().default([]),
    textStyle: text(),
    subtitles: boolean().notNull().default(false),
    renderState: text().notNull().default("idle"),
    renderSteps: jsonb().notNull().default([]),
    outputMediaId: uuid(),
    /** (A8) The render: the job while it runs, its progress, the finished video's facts (VideoOutput) or why it failed,
     *  and how the storyboard was written (StoryboardInfo). */
    info: jsonb(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.postId] }),
    postFk("video_projects_post_fk", t.workspaceId, t.postId).onDelete("cascade"),
    mediaFk("video_projects_output_fk", t.workspaceId, t.outputMediaId),
    oneOf("video_projects_render_state_check", t.renderState, RENDER_STATES),
    workspacePolicy(),
  ],
);

/* =====================================================================================
   Research and learning
   ===================================================================================== */

export const researchReports = pgTable(
  "research_reports",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    week: smallint().notNull(),
    region: text().notNull().default(""),
    top: jsonb().notNull().default({}),
    mix: jsonb().notNull().default([]),
    /** (A4) Who wrote it: the research agent ("ai") or the code-made simple version ("stand-in"), why the AI didn't
     *  ("off" | "cap" | "failed", null when it did), the web searches used, the job, and every web source of the run. */
    madeBy: text().notNull().default("stand-in"),
    fallback: text(),
    searches: smallint().notNull().default(0),
    runId: uuid(),
    sources: jsonb().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("research_reports_ws_id_key").on(t.workspaceId, t.id), index("research_reports_ws_created_idx").on(t.workspaceId, t.createdAt.desc()), workspacePolicy()],
);

const reportFk = (name: string, ws: AnyPgColumn, col: AnyPgColumn) =>
  foreignKey({ name, columns: [ws, col], foreignColumns: [researchReports.workspaceId, researchReports.id] });

export const researchFindings = pgTable(
  "research_findings",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    reportId: uuid().notNull(),
    position: smallint().notNull().default(0),
    label: text().notNull(),
    topic: text().notNull(),
    title: text().notNull(),
    detail: text().notNull().default(""),
    source: text().notNull().default(""),
    confidence: text().notNull().default(""),
    hidden: boolean().notNull().default(false),
    /** (A4) The sources code could read back (URL, title, date, quote) and what the label is based on. */
    sources: jsonb().notNull().default([]),
    basis: text().notNull().default(""),
    /** (A5 fix) Web quotes code could NOT find on the live page they cite ({url, quote}[]): kept for audit only, never
     *  shown as evidence (the finding is then an AI suggestion, or dropped when it states a figure). */
    rejected: jsonb().notNull().default([]),
  },
  (t) => [
    index("research_findings_ws_report_idx").on(t.workspaceId, t.reportId, t.position),
    reportFk("research_findings_report_fk", t.workspaceId, t.reportId).onDelete("cascade"),
    oneOf("research_findings_label_check", t.label, RESEARCH_LABELS),
    workspacePolicy(),
  ],
);

export const researchCompetitors = pgTable(
  "research_competitors",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    reportId: uuid().notNull(),
    position: smallint().notNull().default(0),
    name: text().notNull(),
    handle: text().notNull().default(""),
    postsPerWeek: numeric({ precision: 6, scale: 2, mode: "number" }).notNull().default(0),
    formats: text().notNull().default(""),
    themes: text().notNull().default(""),
    followers: integer().notNull().default(0),
    engagementRate: numeric({ precision: 6, scale: 2, mode: "number" }).notNull().default(0),
    /** (A4) Public pages only: ESTIMATED at best; the page it comes from. */
    label: text().notNull().default("estimated"),
    basis: text().notNull().default(""),
    url: text().notNull().default(""),
  },
  (t) => [
    index("research_competitors_ws_report_idx").on(t.workspaceId, t.reportId, t.position),
    reportFk("research_competitors_report_fk", t.workspaceId, t.reportId).onDelete("cascade"),
    workspacePolicy(),
  ],
);

/** Findings and idea chips the owner put in the plan: key → the idea post made for it. */
export const researchPlanItems = pgTable(
  "research_plan_items",
  {
    workspaceId: wsId(),
    key: text().notNull(),
    postId: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] }), postFk("research_plan_items_post_fk", t.workspaceId, t.postId).onDelete("cascade"), workspacePolicy()],
);

export const insights = pgTable(
  "insights",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    position: smallint().notNull().default(0),
    label: text().notNull(),
    title: text().notNull(),
    evidence: text().notNull().default(""),
    change: text().notNull().default(""),
    undone: boolean().notNull().default(false),
    source: jsonb().notNull().default({}),
    /** (A9) What the numbers mean in plain words ({text, by: "ai" | "rules", title, evidence, model?, promptVersion?,
     *  at}): kept while the insight's title and evidence stay the same, written again when they change. */
    explanation: jsonb(),
    createdAt: createdAt(),
  },
  (t) => [index("insights_ws_created_idx").on(t.workspaceId, t.createdAt.desc()), oneOf("insights_label_check", t.label, RESEARCH_LABELS), workspacePolicy()],
);

/* =====================================================================================
   Learning (A9): what the team's edits and rejections teach, kept as lessons with evidence and Undo
   ===================================================================================== */

export const SIGNAL_KINDS = ["edit", "reject"] as const;
export const LESSON_AREAS = ["caption", "topic", "timing", "format", "product", "image", "offer"] as const;

/** One thing a person did that the learning loop reads: an edit of the AI's caption (before/after) or a rejection with
 *  its reasons. `learnedAt`: a learning run has read it (a new run waits for new signals). */
export const brainSignals = pgTable(
  "brain_signals",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    kind: text().notNull(),
    postId: uuid(),
    memberId: uuid(),
    /** No foreign key: posts are soft-deleted and the signal keeps its own snapshot (title, texts) as evidence.
     *  edit: {title, platform, lang, before, after}; reject: {title, reasons, note, hour, format, pillar, platforms}. */
    detail: jsonb().notNull().default({}),
    learnedAt: tstz(),
    at: tstz().notNull().defaultNow(),
  },
  (t) => [
    index("brain_signals_ws_at_idx").on(t.workspaceId, t.at.desc()),
    memberFk("brain_signals_member_fk", t.workspaceId, t.memberId),
    oneOf("brain_signals_kind_check", t.kind, SIGNAL_KINDS),
    workspacePolicy(),
  ],
);

/** (A9) A short rule learned from signals, with the evidence it stands on (a snapshot), the code effect it may have
 *  (avoid an hour) and the owner's Undo. `key` is stable per lesson (code's rule key, or the AI lesson's id), so a
 *  rebuild never brings an undone lesson back. */
export const brainLessons = pgTable(
  "brain_lessons",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    key: text().notNull(),
    position: smallint().notNull().default(0),
    area: text().notNull(),
    text: text().notNull(),
    evidence: jsonb().notNull().default([]),
    summary: text().notNull().default(""),
    effect: jsonb(),
    by: text().notNull(),
    undone: boolean().notNull().default(false),
    model: text(),
    promptVersion: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("brain_lessons_ws_key").on(t.workspaceId, t.key),
    index("brain_lessons_ws_created_idx").on(t.workspaceId, t.createdAt),
    oneOf("brain_lessons_area_check", t.area, LESSON_AREAS),
    oneOf("brain_lessons_by_check", t.by, ["ai", "rules"]),
    workspacePolicy(),
  ],
);

/* =====================================================================================
   Publishing
   ===================================================================================== */

export const publishJobs = pgTable(
  "publish_jobs",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    postId: uuid().notNull(),
    platform: text().notNull(),
    socialAccountId: uuid(),
    postVersionHash: text().notNull().default(""),
    idempotencyKey: text().notNull(),
    state: text().notNull().default("queued"),
    step: smallint().notNull().default(0),
    checkpoint: jsonb().notNull().default({}),
    runAt: tstz(),
    claimedBy: text(),
    claimExpiresAt: tstz(),
    outcomeUnknown: boolean().notNull().default(false),
    externalId: text(),
    externalUrl: text(),
    note: text(),
    firstResults: text(),
    startedAt: tstz(),
    finishedAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("publish_jobs_ws_id_key").on(t.workspaceId, t.id),
    uniqueIndex("publish_jobs_idempotency_key").on(t.idempotencyKey),
    index("publish_jobs_ws_state_run_idx").on(t.workspaceId, t.state, t.runAt),
    index("publish_jobs_state_run_idx").on(t.state, t.runAt),
    index("publish_jobs_ws_post_idx").on(t.workspaceId, t.postId),
    // One publishing job per account at a time; one live job per post and platform.
    uniqueIndex("publish_jobs_one_per_account_key").on(t.socialAccountId).where(sql`state = 'publishing'`),
    uniqueIndex("publish_jobs_one_live_per_post_key").on(t.postId, t.platform).where(sql`state in ('queued', 'publishing')`),
    postFk("publish_jobs_post_fk", t.workspaceId, t.postId).onDelete("cascade"),
    foreignKey({ name: "publish_jobs_account_fk", columns: [t.workspaceId, t.socialAccountId], foreignColumns: [socialAccounts.workspaceId, socialAccounts.id] }),
    oneOf("publish_jobs_state_check", t.state, JOB_STATES),
    check("publish_jobs_step_check", sql`${t.step} between 0 and 6`),
    workspacePolicy(),
  ],
);

const jobFk = (name: string, ws: AnyPgColumn, col: AnyPgColumn) =>
  foreignKey({ name, columns: [ws, col], foreignColumns: [publishJobs.workspaceId, publishJobs.id] });

export const publishAttempts = pgTable(
  "publish_attempts",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    jobId: uuid().notNull(),
    n: smallint().notNull(),
    at: tstz().notNull().defaultNow(),
    step: smallint().notNull().default(0),
    result: text().notNull().default(""),
    errorClass: text(),
    errorCode: text(),
    errorDetail: text(),
  },
  (t) => [
    uniqueIndex("publish_attempts_ws_job_n_key").on(t.workspaceId, t.jobId, t.n),
    jobFk("publish_attempts_job_fk", t.workspaceId, t.jobId).onDelete("cascade"),
    oneOf("publish_attempts_error_class_check", t.errorClass, ERROR_CLASSES),
    workspacePolicy(),
  ],
);

export const postMetrics = pgTable(
  "post_metrics",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    jobId: uuid().notNull(),
    takenAt: tstz().notNull(),
    window: text().notNull(),
    reach: integer().notNull().default(0),
    likes: integer().notNull().default(0),
    comments: integer().notNull().default(0),
    saves: integer().notNull().default(0),
    shares: integer().notNull().default(0),
    clicks: integer().notNull().default(0),
    engagementRate: numeric({ precision: 6, scale: 2, mode: "number" }).notNull().default(0),
    raw: jsonb().notNull().default({}),
    /** (X1) api = the platform's numbers; browser = what the post's page showed (may be fewer than Insights). */
    source: text().notNull().default("api"),
  },
  (t) => [
    oneOf("post_metrics_source_check", t.source, METRIC_SOURCES),
    uniqueIndex("post_metrics_ws_job_window_key").on(t.workspaceId, t.jobId, t.window),
    jobFk("post_metrics_job_fk", t.workspaceId, t.jobId).onDelete("cascade"),
    oneOf("post_metrics_window_check", t.window, METRIC_WINDOWS),
    workspacePolicy(),
  ],
);

export const accountMetricsDaily = pgTable(
  "account_metrics_daily",
  {
    workspaceId: wsId(),
    platform: text().notNull(),
    day: date({ mode: "string" }).notNull(),
    followers: integer().notNull().default(0),
    reach: integer().notNull().default(0),
    engagement: integer().notNull().default(0),
    linkClicks: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.platform, t.day] }), workspacePolicy()],
);

export const analyticsRollups = pgTable(
  "analytics_rollups",
  {
    workspaceId: wsId(),
    platform: text().notNull(),
    grain: text().notNull(),
    periodStart: date({ mode: "string" }).notNull(),
    reach: integer().notNull().default(0),
    engagementRate: numeric({ precision: 6, scale: 2, mode: "number" }).notNull().default(0),
    linkClicks: integer().notNull().default(0),
    followersGained: integer().notNull().default(0),
    postsPublished: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.platform, t.grain, t.periodStart] }), oneOf("analytics_rollups_grain_check", t.grain, ROLLUP_GRAINS), workspacePolicy()],
);

/** 7 × 24 scores per platform; dow 0 = Monday. */
export const bestTimeGrid = pgTable(
  "best_time_grid",
  {
    workspaceId: wsId(),
    platform: text().notNull(),
    dow: smallint().notNull(),
    hour: smallint().notNull(),
    score: smallint().notNull(),
    computedAt: tstz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.platform, t.dow, t.hour] }),
    check("best_time_grid_range_check", sql`${t.dow} between 0 and 6 and ${t.hour} between 0 and 23 and ${t.score} between 0 and 100`),
    workspacePolicy(),
  ],
);

/* =====================================================================================
   Telegram
   ===================================================================================== */

export const telegramLinkCodes = pgTable(
  "telegram_link_codes",
  {
    codeHash: text().primaryKey(),
    workspaceId: wsId(),
    memberId: uuid().notNull(),
    expiresAt: tstz().notNull(),
    usedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [index("telegram_link_codes_ws_member_idx").on(t.workspaceId, t.memberId), memberFk("telegram_link_codes_member_fk", t.workspaceId, t.memberId).onDelete("cascade"), workspacePolicy()],
);

export const telegramLinks = pgTable(
  "telegram_links",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    memberId: uuid().notNull(),
    tgUserId: bigint({ mode: "number" }).notNull(),
    tgChatId: bigint({ mode: "number" }).notNull(),
    verifiedAt: tstz().notNull().defaultNow(),
    revokedAt: tstz(),
    /** The last report sent to this chat, per kind: `{daily: "2026-12-13", weekly: "2026-12-07"}` (B9, sent once). */
    reportsSent: jsonb().notNull().default({}),
  },
  (t) => [
    uniqueIndex("telegram_links_ws_member_active_key").on(t.workspaceId, t.memberId).where(sql`revoked_at is null`),
    index("telegram_links_tg_user_idx").on(t.tgUserId),
    memberFk("telegram_links_member_fk", t.workspaceId, t.memberId).onDelete("cascade"),
    workspacePolicy(),
  ],
);

export const telegramMessages = pgTable(
  "telegram_messages",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    memberId: uuid(),
    chatId: bigint({ mode: "number" }),
    direction: text().notNull().default("out"),
    kind: text().notNull(),
    text: text().notNull().default(""),
    postId: uuid(),
    linkPostId: uuid(),
    link: jsonb(),
    buttons: jsonb(),
    done: jsonb(),
    undo: jsonb(),
    imageSeed: integer(),
    imageMediaId: uuid(),
    tgMessageId: bigint({ mode: "number" }),
    at: tstz().notNull().defaultNow(),
  },
  (t) => [
    index("telegram_messages_ws_at_idx").on(t.workspaceId, t.at),
    index("telegram_messages_chat_at_idx").on(t.chatId, t.at),
    memberFk("telegram_messages_member_fk", t.workspaceId, t.memberId),
    postFk("telegram_messages_post_fk", t.workspaceId, t.postId).onDelete("set null"),
    postFk("telegram_messages_link_post_fk", t.workspaceId, t.linkPostId).onDelete("set null"),
    mediaFk("telegram_messages_image_fk", t.workspaceId, t.imageMediaId),
    oneOf("telegram_messages_kind_check", t.kind, TG_KINDS),
    oneOf("telegram_messages_direction_check", t.direction, TG_DIRECTIONS),
    workspacePolicy(),
  ],
);

/* =====================================================================================
   System: notifications, audit, billing, usage
   ===================================================================================== */

export const notifications = pgTable(
  "notifications",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    /** null = for every member. */
    memberId: uuid(),
    kind: text().notNull(),
    text: text().notNull(),
    link: text(),
    readAt: tstz(),
    at: tstz().notNull().defaultNow(),
  },
  (t) => [index("notifications_ws_at_idx").on(t.workspaceId, t.at.desc()), memberFk("notifications_member_fk", t.workspaceId, t.memberId).onDelete("cascade"), workspacePolicy()],
);

/** Append-only: cb_app has INSERT and SELECT only (migration 0001). */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    at: tstz().notNull().defaultNow(),
    actorMemberId: uuid(),
    actorLabel: text().notNull(),
    via: text().notNull(),
    action: text().notNull(),
    targetType: text(),
    targetId: text(),
    detail: jsonb().notNull().default({}),
  },
  (t) => [index("audit_events_ws_at_idx").on(t.workspaceId, t.at.desc()), memberFk("audit_events_actor_fk", t.workspaceId, t.actorMemberId), oneOf("audit_events_via_check", t.via, AUDIT_VIA), workspacePolicy()],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    workspaceId: wsId().primaryKey(),
    planId: text()
      .notNull()
      .references(() => plans.id),
    status: text().notNull().default("trialing"),
    cycle: text().notNull().default("month"),
    currency: text().notNull(),
    trialEndsOn: date({ mode: "string" }),
    currentPeriodEnd: tstz(),
    cancelAt: tstz(),
    billingEmail: text(),
    /** What the billing page shows (e.g. "Visa ending 4242"); never card numbers. */
    paymentMethod: jsonb(),
    provider: text(),
    providerCustomerId: text(),
    providerSubscriptionId: text(),
    /** (B11a) The trial's exact start and end (the first charge is at the end). */
    trialStartedAt: tstz(),
    trialEndsAt: tstz(),
    currentPeriodStart: tstz(),
    /** (B11a) After a failed charge: the card must be fixed by then, or the workspace becomes read-only. */
    graceUntil: tstz(),
    /** (B11a) Read-only since / until (30 days after the plan ended). */
    readOnlyAt: tstz(),
    readOnlyUntil: tstz(),
    /** (B11a) A downgrade waits for the period's end. */
    pendingPlanId: text(),
    pendingCycle: text(),
    /** (AD2) What this workspace pays per cycle: the price it signed up with, kept until it changes plan (a plan's price
     *  can be edited later). Null: from before AD2, or no card yet; then the plan's own price. */
    price: numeric({ precision: 14, scale: 2, mode: "number" }),
    pendingPrice: numeric({ precision: 14, scale: 2, mode: "number" }),
    /** (B11a) Why the last trial was refused ("card", "user" or "page"): checkout then offers the plan without a trial. */
    trialRefused: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [oneOf("subscriptions_status_check", t.status, SUBSCRIPTION_STATUSES), oneOf("subscriptions_cycle_check", t.cycle, BILLING_CYCLES), workspacePolicy()],
);

export const usageCounters = pgTable(
  "usage_counters",
  {
    workspaceId: wsId(),
    key: text().notNull(),
    periodStart: date({ mode: "string" }).notNull(),
    used: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key, t.periodStart] }), check("usage_counters_used_check", sql`${t.used} >= 0`), workspacePolicy()],
);

/** One row per counted thing; unique ref so a retry never counts twice. */
export const usageEvents = pgTable(
  "usage_events",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    key: text().notNull(),
    amount: integer().notNull().default(1),
    ref: text().notNull(),
    at: tstz().notNull().defaultNow(),
  },
  (t) => [uniqueIndex("usage_events_ws_key_ref_key").on(t.workspaceId, t.key, t.ref), workspacePolicy()],
);

/** (B11a) Top-up posts: +posts for a pack bought, −posts written off when a period used them (plan credits first;
 *  unused top-ups carry over). `ref` is unique per workspace so a webhook or a period is counted once. Replaces the
 *  unused video_credit_ledger (V1). */
export const postCreditLedger = pgTable(
  "post_credit_ledger",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    delta: integer().notNull(),
    reason: text().notNull(),
    ref: text().notNull(),
    at: tstz().notNull().defaultNow(),
  },
  (t) => [uniqueIndex("post_credit_ledger_ws_ref_key").on(t.workspaceId, t.ref), oneOf("post_credit_ledger_reason_check", t.reason, CREDIT_REASONS), workspacePolicy()],
);

export const invoices = pgTable(
  "invoices",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    number: text().notNull(),
    providerInvoiceId: text(),
    date: date({ mode: "string" }).notNull(),
    amount: numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
    currency: text().notNull(),
    status: text().notNull(),
    url: text(),
    /** (B11a) The plan, an upgrade's pro-rata difference, or a top-up pack. */
    kind: text().notNull().default("subscription"),
    description: text().notNull().default(""),
    /** (AD2) Paid back so far (the provider's refund event says the total). */
    refunded: numeric({ precision: 14, scale: 2, mode: "number" }).notNull().default(0),
  },
  (t) => [
    oneOf("invoices_kind_check", t.kind, INVOICE_KINDS),
    index("invoices_ws_date_idx").on(t.workspaceId, t.date.desc()),
    uniqueIndex("invoices_ws_number_key").on(t.workspaceId, t.number),
    oneOf("invoices_status_check", t.status, INVOICE_STATUSES),
    workspacePolicy(),
  ],
);

/* =====================================================================================
   AI (Phase 4, A1; specs/ai/architecture.md §8, §13)
   ===================================================================================== */

/** Every metered AI call (reserve → record). Insert and update only for the app (migration 0006): a reservation holds
 *  its estimate until the real cost replaces it (`recorded`) or the call never ran (`released`). Money in micro-dollars. */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    /** Who started it (null: a schedule or the system). */
    memberId: uuid(),
    task: text().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
    status: text().notNull().default("reserved"),
    estimateMicros: bigint({ mode: "number" }).notNull().default(0),
    costMicros: bigint({ mode: "number" }).notNull().default(0),
    inputTokens: integer().notNull().default(0),
    cachedTokens: integer().notNull().default(0),
    cacheWriteTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    searches: integer().notNull().default(0),
    images: integer().notNull().default(0),
    renders: integer().notNull().default(0),
    runId: uuid(),
    jobId: text(),
    requestId: text(),
    /** The global month this call counts in (UTC "YYYY-MM"), so a record or release adjusts the right total. */
    globalPeriod: text().notNull(),
    at: tstz().notNull().defaultNow(),
    recordedAt: tstz(),
  },
  (t) => [
    index("ai_usage_ws_at_idx").on(t.workspaceId, t.at),
    index("ai_usage_at_idx").on(t.at),
    memberFk("ai_usage_member_fk", t.workspaceId, t.memberId),
    oneOf("ai_usage_status_check", t.status, AI_USAGE_STATUSES),
    check("ai_usage_money_check", sql`${t.estimateMicros} >= 0 and ${t.costMicros} >= 0`),
    workspacePolicy(),
  ],
);

/** One AI result or job (§4, §5): task, prompt version, model, input hash, output, status. Also the job record of the
 *  `ai` queue (an idempotency key is unique while the job is queued or running). Kept 90 days. */
export const aiRuns = pgTable(
  "ai_runs",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    memberId: uuid(),
    task: text().notNull(),
    promptVersion: text().notNull().default(""),
    provider: text().notNull().default(""),
    model: text().notNull().default(""),
    inputHash: text().notNull().default(""),
    idemKey: text(),
    status: text().notNull().default("queued"),
    /** What the job was asked (small; never secrets). */
    input: jsonb().notNull().default({}),
    output: jsonb(),
    error: text(),
    progress: smallint().notNull().default(0),
    /** (A8 fix) Who runs it now (one try of the worker) and until when its lease holds; the worker renews it while the
     *  job runs. A run whose lease ran out is taken over by the queue's retry, or failed by the sweeper. */
    owner: text(),
    leaseUntil: tstz(),
    /** How many times a worker started it (a takeover counts). */
    starts: smallint().notNull().default(0),
    createdAt: createdAt(),
    finishedAt: tstz(),
  },
  (t) => [
    index("ai_runs_ws_created_idx").on(t.workspaceId, t.createdAt.desc()),
    index("ai_runs_running_lease_idx").on(t.leaseUntil).where(sql`status = 'running'`),
    uniqueIndex("ai_runs_ws_idem_active_key").on(t.workspaceId, t.idemKey).where(sql`idem_key is not null and status in ('queued', 'running')`),
    memberFk("ai_runs_member_fk", t.workspaceId, t.memberId),
    oneOf("ai_runs_status_check", t.status, AI_RUN_STATUSES),
    check("ai_runs_progress_check", sql`${t.progress} between 0 and 100`),
    workspacePolicy(),
  ],
);

/** Result cache per workspace (§6): photo readings by the photo's sha256, website readings by URL, … Keys include the
 *  prompt version (and the brain version where the answer depends on it). */
export const aiCache = pgTable(
  "ai_cache",
  {
    workspaceId: wsId(),
    key: text().notNull(),
    value: jsonb().notNull(),
    expiresAt: tstz().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] }), workspacePolicy()],
);

/** The spend of every workspace together this month (UTC "YYYY-MM"), for the global cap. Sums only: no workspace data. */
export const aiSpendGlobal = pgTable(
  "ai_spend_global",
  {
    period: text().primaryKey(),
    micros: bigint({ mode: "number" }).notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [check("ai_spend_global_micros_check", sql`${t.micros} >= 0`)],
);

/* =====================================================================================
   (X1) The browser route: paired browsers (devices), their workspaces, pairing codes and jobs
   ===================================================================================== */

/** A browser with the ContentBee extension. Global (no workspace): one browser may serve several workspaces (an
 *  agency's shops) through browser_device_links. Only token hashes are stored; the previous hash stays valid for a
 *  short time after a rotation (the extension may not have saved the new one yet). */
export const browserDevices = pgTable(
  "browser_devices",
  {
    id: uuid().primaryKey(),
    name: text().notNull(),
    browser: text().notNull().default("other"),
    extVersion: text().notNull().default(""),
    tokenHash: text().notNull(),
    prevTokenHash: text(),
    tokenRotatedAt: tstz().notNull().defaultNow(),
    createdByUserId: text().references(() => users.id, { onDelete: "set null" }),
    lastSeenAt: tstz(),
    connected: boolean().notNull().default(false),
    connectedAt: tstz(),
    /** The accounts the extension last found in this browser: [{platform, id, name, handle, avatarUrl}]. */
    accounts: jsonb().notNull().default([]),
    loggedIn: jsonb().notNull().default({}),
    accountsAt: tstz(),
    revokedAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("browser_devices_token_key").on(t.tokenHash), index("browser_devices_prev_token_idx").on(t.prevTokenHash).where(sql`prev_token_hash is not null`)],
);

/** Which workspaces a browser serves, and who paired it there. "Disconnect this browser" sets revoked_at. */
export const browserDeviceLinks = pgTable(
  "browser_device_links",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    deviceId: uuid()
      .notNull()
      .references(() => browserDevices.id, { onDelete: "cascade" }),
    memberId: uuid().notNull(),
    revokedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("browser_device_links_ws_id_key").on(t.workspaceId, t.id),
    uniqueIndex("browser_device_links_live_key").on(t.workspaceId, t.deviceId).where(sql`revoked_at is null`),
    index("browser_device_links_device_idx").on(t.deviceId),
    memberFk("browser_device_links_member_fk", t.workspaceId, t.memberId).onDelete("cascade"),
    workspacePolicy(),
  ],
);

/** A one-time pairing code (hashed, 10 minutes, single use). */
export const browserPairCodes = pgTable(
  "browser_pair_codes",
  {
    codeHash: text().primaryKey(),
    workspaceId: wsId(),
    memberId: uuid().notNull(),
    expiresAt: tstz().notNull(),
    usedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [index("browser_pair_codes_ws_idx").on(t.workspaceId, t.expiresAt), memberFk("browser_pair_codes_member_fk", t.workspaceId, t.memberId).onDelete("cascade"), workspacePolicy()],
);

/** One job for a browser: posted by the worker (publish, readMetrics) or the API (listAccounts, ping), handed to an
 *  online device by the API's socket gateway, answered by the extension. `key` dedupes: the same (kind, key) is one
 *  row, so a retry reads the stored answer instead of posting again. */
export const browserJobs = pgTable(
  "browser_jobs",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    kind: text().notNull(),
    key: text().notNull(),
    platform: text(),
    socialAccountId: uuid(),
    /** The device it must go to (picked: online, has the account); null = any of the workspace's online devices. */
    deviceId: uuid().references(() => browserDevices.id, { onDelete: "set null" }),
    body: jsonb().notNull().default({}),
    state: text().notNull().default("pending"),
    result: jsonb(),
    errorCode: text(),
    errorMessage: text(),
    errorStage: text(),
    step: text(),
    /** (X1 round 9) Every progress step the browser reported, with its time (live runs are diagnosable). */
    steps: jsonb().notNull().default([]),
    expiresAt: tstz().notNull(),
    sentAt: tstz(),
    finishedAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("browser_jobs_ws_id_key").on(t.workspaceId, t.id),
    uniqueIndex("browser_jobs_ws_kind_key").on(t.workspaceId, t.kind, t.key),
    index("browser_jobs_state_idx").on(t.state, t.createdAt),
    oneOf("browser_jobs_kind_check", t.kind, BROWSER_JOB_KINDS),
    oneOf("browser_jobs_state_check", t.state, BROWSER_JOB_STATES),
    workspacePolicy(),
  ],
);

/* =====================================================================================
   Trend reading (R1): platform trend signals read in the customer's own browser, at a human pace
   ===================================================================================== */

/** A workspace's trend reading: on/off, the picks (2–5 competitors, 5–10 hashtags), the planner's "not before" (the
 *  random gap after the last read), and per platform the stop (a checkpoint, warning, login page or block) and the
 *  owner's last Resume. */
export const trendSettings = pgTable(
  "trend_settings",
  {
    workspaceId: wsId().primaryKey(),
    on: boolean().notNull().default(false),
    /** (R2) Read the business's own insights in its browser (same pace, budget and stops as trend reading). */
    insightsOn: boolean().notNull().default(false),
    /** (R3) The twice-weekly trend check (an extra post for approval when a strong trend fits). */
    checkOn: boolean().notNull().default(true),
    /** (R4) The comment helper: read comments on the own recent posts and suggest replies (each reply needs a person). */
    commentsOn: boolean().notNull().default(false),
    /** {competitors: [{platform, handle}], hashtags: string[]} */
    picks: jsonb().notNull().default({ competitors: [], hashtags: [] }),
    nextAt: tstz(),
    /** {[platform]: {code, at, message}} */
    stops: jsonb().notNull().default({}),
    /** {[platform]: ISO instant} */
    resumed: jsonb().notNull().default({}),
    updatedAt: updatedAt(),
  },
  () => [workspacePolicy()],
);

/** One public post the browser read on a trend page: its link, format, public counts and short public text (caption
 *  snippet ≤ 150, its opening line, hashtags, a sound's name). Never who liked or commented, never comment text. */
export const trendSignals = pgTable(
  "trend_signals",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    /** The browser job that read it (no foreign key: old jobs may be cleaned up). */
    jobId: uuid(),
    platform: text().notNull(),
    kind: text().notNull(),
    target: text().notNull(),
    url: text().notNull(),
    format: text().notNull(),
    likes: bigint({ mode: "number" }),
    comments: bigint({ mode: "number" }),
    views: bigint({ mode: "number" }),
    snippet: text().notNull().default(""),
    hook: text().notNull().default(""),
    hashtags: text().array().notNull().default(sql`'{}'::text[]`),
    sound: text(),
    postedAt: tstz(),
    readAt: tstz().notNull(),
  },
  (t) => [index("trend_signals_ws_read_idx").on(t.workspaceId, t.readAt.desc()), index("trend_signals_ws_target_idx").on(t.workspaceId, t.platform, t.kind, t.target), oneOf("trend_signals_kind_check", t.kind, TREND_KINDS), workspacePolicy()],
);

/** (R2) One read of the business's OWN account insights in its browser: aggregate numbers for the period the platform
 *  states, when the followers are online (24 hourly scores in the workspace's time zone, 7 daily scores), the
 *  content-type split and the account's own top posts with their numbers. Never anything about a follower. */
export const accountInsights = pgTable(
  "account_insights",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    /** The browser job that read it (no foreign key: old jobs may be cleaned up). */
    jobId: uuid(),
    platform: text().notNull(),
    /** "browser": read from the platform's pages in the customer's own browser. */
    source: text().notNull().default("browser"),
    periodDays: integer(),
    reach: bigint({ mode: "number" }),
    engaged: bigint({ mode: "number" }),
    followers: bigint({ mode: "number" }),
    followersChange: bigint({ mode: "number" }),
    profileVisits: bigint({ mode: "number" }),
    /** 24 scores 0–100, the workspace's own hours (moved from the browser's time zone). */
    activeHours: jsonb(),
    /** 7 scores 0–100, Monday first. */
    activeDays: jsonb(),
    /** [{format, share}] */
    formats: jsonb().notNull().default([]),
    /** [{url, format, reach?, views?, likes?, comments?, shares?, postedAt?}] */
    topPosts: jsonb().notNull().default([]),
    /** Which kinds of page gave numbers. */
    sources: text().array().notNull().default(sql`'{}'::text[]`),
    /** (R2 fix) `viewers` (reach is the viewers count), `few_followers` (no audience data yet: a normal outcome). */
    notes: text().array().notNull().default(sql`'{}'::text[]`),
    readAt: tstz().notNull(),
  },
  (t) => [index("account_insights_ws_platform_read_idx").on(t.workspaceId, t.platform, t.readAt.desc()), workspacePolicy()],
);

/** (R3) One trend check per workspace and window (twice a week, in the workspace's time zone): what it decided, why, by
 *  whom (the AI's pick checked by code, or code alone), the trend it used and the one extra post it made for approval.
 *  The unique window makes a check idempotent: a second run for the same window finds it. */
export const trendChecks = pgTable(
  "trend_checks",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    /** The window's key (its first local date, or in TREND_CHECK_FAST its local start time). */
    window: text().notNull(),
    /** `running` while a run holds it, then `suggested` or `none`. */
    outcome: text().notNull().default("running"),
    /** A TrendCheckSkip when none ("weak", "no_signals"…). */
    skip: text(),
    /** The owner-facing sentence (what was suggested, or why nothing). */
    text: text().notNull().default(""),
    by: text().notNull().default("rules"),
    /** The TrendPlan used (title, platform, format, strength, evidence), or null. */
    trend: jsonb(),
    /** Every candidate's key and strength (audit). */
    candidates: jsonb().notNull().default([]),
    /** The extra post (no foreign key: a deleted post keeps the check's history). */
    postId: uuid(),
    /** The AI run (or inline run) that holds it. */
    runId: uuid(),
    at: tstz().notNull(),
  },
  (t) => [uniqueIndex("trend_checks_ws_window_key").on(t.workspaceId, t.window), index("trend_checks_ws_at_idx").on(t.workspaceId, t.at.desc()), oneOf("trend_checks_outcome_check", t.outcome, ["running", "suggested", "none"]), workspacePolicy()],
);

/** (R4) A comment on one of the workspace's OWN posts, read in its browser, and what a person decided about it. Kept:
 *  the comment's text (≤ 500), the commenter's display handle (≤ 60, the reply's context), the post's link; nothing else
 *  about the commenter. Deleted after 30 days (COMMENT_DEFAULTS.keepDays). A reply goes out only after `approved`. */
export const postComments = pgTable(
  "post_comments",
  {
    id: uuid().primaryKey(),
    workspaceId: wsId(),
    /** Our post (no foreign key: a deleted post keeps its comments until they are pruned). */
    postId: uuid(),
    platform: text().notNull(),
    postUrl: text().notNull(),
    /** rules/comments.ts commentKey: platform + post link + the comment's id (a re-read never makes it twice). */
    key: text().notNull(),
    externalId: text().notNull(),
    author: text().notNull(),
    text: text().notNull(),
    commentedAt: tstz(),
    readAt: tstz().notNull(),
    status: text().notNull().default("new"),
    /** CommentKind: spam, abuse, question, praise, other. */
    kind: text(),
    /** Why it waits for a person (spam, abuse, cant_answer). */
    flag: text(),
    suggestion: text(),
    /** "ai" or "rules". */
    by: text(),
    /** The approved (maybe edited) reply. */
    reply: text(),
    decidedBy: uuid(),
    decidedAt: tstz(),
    /** The postReply browser job's key (`reply:<id>`, `:c<n>` for a check). */
    jobKey: text(),
    attempts: smallint().notNull().default(0),
    repliedAt: tstz(),
    error: text(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("post_comments_ws_key").on(t.workspaceId, t.key),
    index("post_comments_ws_status_idx").on(t.workspaceId, t.status, t.readAt.desc()),
    index("post_comments_read_idx").on(t.readAt),
    oneOf("post_comments_status_check", t.status, ["new", "suggested", "flagged", "approved", "posting", "replied", "failed", "skipped"]),
    workspacePolicy(),
  ],
);

/** Tables without workspace_id (identity, catalogues, webhook idempotency). The schema guard test checks this list. */
export const GLOBAL_TABLES = ["plans", "users", "sessions", "auth_accounts", "verifications", "telegram_updates", "billing_events", "platform_data_requests", "ai_spend_global", "browser_devices", "trial_claims", "fake_billing", "two_factors", "admin_roles", "staff", "staff_sessions", "admin_audit", "admin_settings", "announcements"] as const;
/** (AD1) Staff tables: no privilege for cb_app (only the API's services reach them, as cb_system). */
export const STAFF_TABLES = ["admin_roles", "staff", "staff_sessions", "admin_audit", "announcements"] as const;
