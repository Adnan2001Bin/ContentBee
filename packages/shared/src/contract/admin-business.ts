/* (AD2) The admin area's business pages: billing, plans and pricing, AI usage and cost, system health, settings and
   announcements (specs/backend/api.md §2.13). Schemas only; the routes and their permissions are in contract/admin.ts.
   Nothing here carries a secret: a card is its brand and last four digits, a job is its ids and its error's first line,
   an extension is its version. */
import { z } from "zod";
import { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_LEVELS, ANNOUNCEMENT_TEXT } from "../rules/announcements";
import { SUB_STATUSES } from "../rules/billing";
import { SWITCH_IDS } from "../rules/system-settings";
import { AdminReasonSchema, Iso, paged } from "./admin-common";
import { GateSchema } from "./schemas";

const Cycle = z.enum(["month", "year"]);
const Money = z.number().finite().min(0).max(10_000_000);
const Id = z.string().min(1).max(64);

/* ---------- billing ---------- */

/** The list's filter: a subscription state, or "ending" (set to end: cancelled, access until then). */
export const ADMIN_SUB_FILTERS = ["all", ...SUB_STATUSES, "ending"] as const;
export const AdminSubscriptionsQuerySchema = z
  .object({ q: z.string().trim().max(200).optional(), status: z.enum(ADMIN_SUB_FILTERS).default("all"), page: z.coerce.number().int().min(1).max(100_000).default(1) })
  .strict();

export const AdminSubscriptionRowSchema = z.object({
  /** The workspace the subscription belongs to (its id is the id in the admin billing routes). */
  workspaceId: z.string(),
  name: z.string(),
  owner: z.object({ name: z.string(), email: z.string() }).nullable(),
  plan: z.object({ id: z.string(), name: z.string() }),
  status: z.enum(SUB_STATUSES),
  cycle: Cycle,
  /** What this customer pays per month or year (the price they signed up with), in `currency`; null before a card. */
  price: z.number().nullable(),
  currency: z.string(),
  trialEndsAt: Iso.nullable(),
  periodEnd: Iso.nullable(),
  /** Set to end then (cancelled; everything works until then). */
  cancelAt: Iso.nullable(),
  /** "Visa ending 4242": the brand and the last four digits, never more. */
  card: z.string().nullable(),
  createdAt: Iso,
});
export const AdminSubscriptionsPageSchema = paged(AdminSubscriptionRowSchema).extend({
  /** How many subscriptions each filter has (all of them, whatever the search says). */
  counts: z.record(z.enum(ADMIN_SUB_FILTERS), z.number()),
});

export const AdminInvoiceSchema = z.object({
  /** The provider's transaction id (what a refund names). */
  number: z.string(),
  date: z.string(),
  amount: z.number(),
  /** Paid back so far (0: nothing). */
  refunded: z.number(),
  currency: z.string(),
  status: z.enum(["paid", "due", "failed"]),
  kind: z.enum(["subscription", "proration", "topup"]),
  description: z.string(),
});
export const AdminSubscriptionDetailSchema = AdminSubscriptionRowSchema.extend({
  workspaceStatus: z.string(),
  suspendedAt: Iso.nullable(),
  billingEmail: z.string().nullable(),
  cardExpires: z.string().nullable(),
  /** The payment provider's name ("Test payments (fake provider)"); null: billing is off on this server. */
  provider: z.string().nullable(),
  trialStartedAt: Iso.nullable(),
  periodStart: Iso.nullable(),
  graceUntil: Iso.nullable(),
  readOnlyUntil: Iso.nullable(),
  /** A downgrade that starts when the period ends. */
  pending: z.object({ plan: z.string(), cycle: Cycle }).nullable(),
  /** Why a second free trial was refused here ("card", "user" or "page"). */
  trialRefused: z.string().nullable(),
  posts: z.object({ used: z.number(), plan: z.number(), topup: z.number(), left: z.number() }).nullable(),
  /** Extra posts: the packs bought, posts used from them and posts given by support, newest first. */
  credits: z.object({ balance: z.number(), rows: z.array(z.object({ at: Iso, delta: z.number(), reason: z.enum(["topup", "used", "adjust"]) })) }),
  invoices: z.array(AdminInvoiceSchema),
  /** What staff can do now (the API checks again); a text says why not. */
  actions: z.object({ extendTrial: z.string().nullable(), cancel: z.string().nullable(), resume: z.string().nullable(), refund: z.string().nullable(), grantPosts: z.string().nullable() }),
});

export const TRIAL_EXTENSION_MAX_DAYS = 60;
export const GRANT_POSTS_MAX = 500;
export const ExtendTrialInputSchema = z.object({ days: z.number().int().min(1).max(TRIAL_EXTENSION_MAX_DAYS), reason: AdminReasonSchema }).strict();
/** `amount` left out: everything that hasn't been refunded yet. */
export const RefundInputSchema = z.object({ invoice: z.string().min(1).max(100), amount: Money.optional(), reason: AdminReasonSchema }).strict();
export const GrantPostsInputSchema = z.object({ posts: z.number().int().min(1).max(GRANT_POSTS_MAX), reason: AdminReasonSchema }).strict();

/* ---------- plans and pricing ---------- */

/** The editable part of a plan. The numbers' limits and the rules between plans are in rules/plan-edit.ts, so a refusal
 *  names the field in plain words; the schema only keeps the shape. */
const PlanValues = { month: z.number().finite(), year: z.number().finite(), posts: z.number().finite(), workspaces: z.number().finite(), seats: z.number().finite(), gates: z.array(GateSchema).max(32), features: z.array(z.string().max(300)).max(40) };
export const PlanValuesSchema = z.object(PlanValues);
export const PlanEditInputSchema = z.object({ ...PlanValues, reason: AdminReasonSchema }).strict();

const TrialValues = { days: z.number().finite(), posts: z.number().finite(), workspaces: z.number().finite(), seats: z.number().finite(), researchRuns: z.number().finite(), weekPlans: z.number().finite(), aiCapUsd: z.number().finite(), remindDays: z.array(z.number().finite()).max(10) };
export const TrialValuesSchema = z.object(TrialValues);
export const TrialEditInputSchema = z.object({ ...TrialValues, reason: AdminReasonSchema }).strict();

export const AdminPlanSchema = PlanValuesSchema.extend({
  id: z.string(),
  name: z.string(),
  for: z.string(),
  popular: z.boolean(),
  /** When staff last changed it (null: the standard plan data; a new release may update it). */
  editedAt: Iso.nullable(),
  /** Paying and trial subscriptions on it now. */
  subscribers: z.number(),
  /** The shared plan data's own values ("Back to standard"). */
  standard: PlanValuesSchema,
});
export const AdminPlansSchema = z.object({
  plans: z.array(AdminPlanSchema),
  /** ContentBee's billing currency: every price here is in it. */
  billing: z.object({ currency: z.string(), locale: z.string(), taxNote: z.string(), localNote: z.string() }),
  trial: TrialValuesSchema.extend({ editedAt: Iso.nullable(), standard: TrialValuesSchema }),
});

/* ---------- AI usage and cost ---------- */

export const AiCostAlertSchema = z.object({ scope: z.enum(["total", "workspace"]), workspaceId: z.string().nullable(), name: z.string(), day: z.string(), spentUsd: z.number(), limitUsd: z.number() });
export const AiAlertsSchema = z.object({ workspaceDailyUsd: z.number().nullable(), totalDailyUsd: z.number().nullable() });
const DayText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date like 2026-04-06");
export const AdminAiQuerySchema = z.object({ from: DayText.optional(), to: DayText.optional() }).strict();
export const AdminAiSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** The unit of the usage records (US dollars). */
  currency: z.string(),
  total: z.object({ cost: z.number(), calls: z.number(), inputTokens: z.number(), outputTokens: z.number(), posts: z.number(), perPost: z.number().nullable() }),
  daily: z.array(z.object({ day: z.string(), cost: z.number() })),
  byModel: z.array(z.object({ model: z.string(), provider: z.string(), calls: z.number(), cost: z.number() })),
  /** By agent (the task of the usage records). */
  byTask: z.array(z.object({ task: z.string(), calls: z.number(), cost: z.number() })),
  /** The most expensive workspaces first. */
  workspaces: z.array(z.object({ id: z.string(), name: z.string(), calls: z.number(), cost: z.number(), posts: z.number(), perPost: z.number().nullable() })),
  /** How many workspaces used the AI in the range (the list above may be shorter). */
  workspaceCount: z.number(),
  today: z.object({ day: z.string(), cost: z.number(), limits: AiAlertsSchema, alerts: z.array(AiCostAlertSchema) }),
});

/* ---------- system health ---------- */

export const AdminQueueSchema = z.object({
  name: z.string(),
  label: z.string(),
  waiting: z.number(),
  active: z.number(),
  delayed: z.number(),
  failed: z.number(),
  /** Waiting or running far too long: nobody is working on them, or a worker hangs. */
  stuck: z.number(),
  /** The oldest job that waits to run now. */
  oldestWaitingAt: Iso.nullable(),
});
export const AdminSystemSchema = z.object({
  at: Iso,
  /** Null: they can't be shown (`queuesNote` says why: this server has none, or its queue store doesn't answer). */
  queues: z.array(AdminQueueSchema).nullable(),
  queuesNote: z.string().nullable(),
  publishing: z.object({
    days: z.number(),
    platforms: z.array(z.object({ platform: z.string(), published: z.number(), failed: z.number() })),
    /** The most common reasons, as the customer saw them. */
    reasons: z.array(z.object({ note: z.string(), n: z.number() })),
  }),
  extension: z.object({
    /** Browsers connected right now (an open connection, heard from in the last minute). */
    connected: z.number(),
    /** Paired browsers that weren't disconnected. */
    paired: z.number(),
    minVersion: z.string(),
    versions: z.array(z.object({ version: z.string(), paired: z.number(), connected: z.number(), outdated: z.boolean() })),
  }),
  errors: z.array(z.object({ id: z.enum(["failed_posts", "ai_runs", "telegram", "billing_events"]), d1: z.number(), d7: z.number() })),
});

export const JOB_LISTS = ["failed", "stuck"] as const;
export const AdminJobsQuerySchema = z.object({ queue: Id, list: z.enum(JOB_LISTS).default("failed"), page: z.coerce.number().int().min(1).max(10_000).default(1) }).strict();
export const AdminJobSchema = z.object({
  queue: z.string(),
  id: z.string(),
  name: z.string(),
  attempts: z.number(),
  /** When it was added, and when it failed (or started, for a stuck one). */
  createdAt: Iso,
  at: Iso.nullable(),
  /** The error's first line, secrets removed. */
  reason: z.string(),
  /** Which workspace, post or run it was for (ids only). */
  refs: z.record(z.string(), z.string()),
});
export const AdminJobsPageSchema = paged(AdminJobSchema);
export const JobActionInputSchema = z.object({ queue: Id, job: z.string().min(1).max(200), reason: AdminReasonSchema }).strict();
export const JobActionOutSchema = z.object({ done: z.literal(true) });

/* ---------- settings, switches and announcements ---------- */

export const AdminAnnouncementSchema = z.object({
  id: z.string(),
  text: z.string(),
  level: z.enum(ANNOUNCEMENT_LEVELS),
  audience: z.enum(ANNOUNCEMENT_AUDIENCES),
  audienceId: z.string().nullable(),
  /** The plan's or the workspace's name ("Everyone" for all). */
  audienceLabel: z.string(),
  startsAt: Iso,
  endsAt: Iso.nullable(),
  state: z.enum(["scheduled", "live", "ended"]),
  updatedAt: Iso,
});
export const AdminSettingsSchema = z.object({
  /** The API's clock: a new banner starts "now" by it, not by the staff member's computer. */
  at: Iso,
  switches: z.array(z.object({
    id: z.enum(SWITCH_IDS),
    on: z.boolean(),
    /** False: the server's own setting keeps it off, whatever the switch says. */
    server: z.boolean(),
  })),
  /** Parts set on the server only (rules/system-settings.ts SERVER_FLAGS), with their state. */
  server: z.array(z.object({ id: z.string(), on: z.boolean() })),
  /** Caption languages in the registry: on, off, or coming with a market pack. */
  captionLanguages: z.array(z.object({ code: z.string(), name: z.string(), native: z.string(), state: z.enum(["on", "off", "coming"]), workspaces: z.number() })),
  markets: z.array(z.object({ id: z.string(), name: z.string(), state: z.enum(["on", "off", "coming"]), fixed: z.boolean(), countries: z.number(), workspaces: z.number() })),
  aiAlerts: AiAlertsSchema,
  announcements: z.array(AdminAnnouncementSchema),
});
export const SettingsPatchSchema = z
  .object({
    switches: z.partialRecord(z.enum(SWITCH_IDS), z.boolean()).optional(),
    captionsOff: z.array(z.string().max(20)).max(100).optional(),
    marketsOff: z.array(z.string().max(20)).max(100).optional(),
    aiAlerts: z.object({ workspaceDailyUsd: z.number().finite().positive().max(100_000).nullable(), totalDailyUsd: z.number().finite().positive().max(100_000).nullable() }).strict().optional(),
    reason: AdminReasonSchema,
  })
  .strict();
const Instant = z.iso.datetime({ offset: true });
export const AnnouncementInputSchema = z
  .object({
    text: z.string().trim().max(ANNOUNCEMENT_TEXT.max),
    level: z.enum(ANNOUNCEMENT_LEVELS),
    audience: z.enum(ANNOUNCEMENT_AUDIENCES),
    audienceId: z.string().trim().max(64).nullable().default(null),
    startsAt: Instant,
    endsAt: Instant.nullable().default(null),
    reason: AdminReasonSchema,
  })
  .strict();
