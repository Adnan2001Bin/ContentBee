/* Zod schemas for the areas that have switched to the real API (B3: auth, session, members, workspace, clients).
   They describe exactly what the mock returns, so the mock parity test and the real API parse with the same schema.
   Types stay the TypeScript types in ../types; a compile-time check below keeps schema and type in step. */
import { z } from "zod";
import type { StillDesign } from "../rules/still-design";
import { FORMATS, PLATFORM_IDS } from "../platforms/types";
import { MEDIA_KINDS } from "../rules/media";
import { MOTIONS, MUSIC_MOODS } from "../rules/video";
import { BILLING_PERIODS, LINK_KINDS, POST_STATUSES, PRODUCT_KINDS } from "../types";
import { CAMPAIGN_TYPES } from "../rules/campaign-plan";
import { ANNOUNCEMENT_LEVELS } from "../rules/announcements";
import { GATES } from "../rules/billing";
import { SWITCH_IDS } from "../rules/system-settings";
import type { PeriodResults } from "../rules/analytics";
import type { Analytics, AuditEvent, AutomationRules, Campaign, ClientWorkspace, ContentItem, MediaAsset, Member, Notification, OnboardingDraft, Plan, Product, PublishJob, ResearchReport, SocialAccount, TelegramMessage, VideoProject, Workspace } from "../types";

export const RoleSchema = z.enum(["owner", "editor", "approver", "viewer"]);
export const InviteRoleSchema = z.enum(["editor", "approver", "viewer"]);
export const PublishModeSchema = z.enum(["approval", "autopilot"]);
export const PlatformIdSchema = z.enum(PLATFORM_IDS);
/** "YYYY-MM-DDTHH:mm" in the workspace time zone. */
export const WallTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "a wall time like 2026-04-06T20:00");
/** (B11a) Billing access states (shared/rules/billing.ts) and plan gates. */
export const AccessStateSchema = z.enum(["unbilled", "checkout", "trialing", "active", "past_due", "read_only"]);
export const GateSchema = z.enum(GATES);
/** (BT1) A plan's or feature's own fields: how often its price is paid and what its link opens. */
const BillingPeriodSchema = z.enum(BILLING_PERIODS);
const LinkKindSchema = z.enum(LINK_KINDS);

const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));
/** A product's photos (as in onboarding): a product has at most this many. */
const MAX_PRODUCT_IMAGES = 8;
const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a colour like #C2477A");

export const MemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  initials: z.string(),
  color: z.string(),
  role: RoleSchema,
  email: z.string(),
  telegramLinked: z.boolean(),
  lastActiveAt: WallTimeSchema.nullable(),
  invited: z.boolean(),
});

export const RegionSchema = z.object({
  market: z.enum(["global", "bd", "in", "gulf"]),
  country: z.string(),
  timezone: z.string(),
  currency: z.string(),
  locale: z.string(),
  timeFormat: z.enum(["24-hour", "12-hour"]),
  weekStart: z.enum(["monday", "sunday", "saturday"]),
});

export const LanguagesSchema = z.object({
  captions: z.array(z.string()),
  default: z.string(),
  perPlatform: z.partialRecord(PlatformIdSchema, z.string()).optional(),
});

export const OpeningHoursSchema = z.object({ label: z.string(), open: z.string(), close: z.string(), isOpen: z.boolean() });

export const BrandKitSchema = z.object({
  tone: z.string(),
  colors: z.array(z.string()),
  banned: z.array(z.string()),
  hashtags: z.array(z.string()),
  ctas: z.array(z.string()),
  logo: z.lazy(() => ImageRefSchema).nullable().optional(),
  logoDark: z.lazy(() => ImageRefSchema).nullable().optional(),
});

export const WorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  initials: z.string(),
  color: z.string(),
  city: z.string(),
  plan: z.enum(["starter", "growth", "agency"]),
  about: z.string(),
  audience: z.string(),
  hours: z.string(),
  openingHours: z.array(OpeningHoursSchema),
  delivery: z.array(z.string()),
  ordersByInbox: z.boolean(),
  logoOnPosts: z.enum(["never", "corner", "big"]),
  website: z.string(),
  phone: z.string(),
  region: RegionSchema,
  languages: LanguagesSchema,
  markets: z.array(z.enum(["global", "bd", "in", "gulf"])),
  features: z.partialRecord(PlatformIdSchema, z.boolean()),
  modes: z.partialRecord(PlatformIdSchema, PublishModeSchema),
  pausedUntil: z.union([WallTimeSchema, z.literal("forever")]).nullable(),
  brand: BrandKitSchema,
  /** (I1) the server's IMAGE_ENGINE_ENABLED (read only) */
  imageEngine: z.boolean().optional(),
  /** (B11a) plan gates, the trial and read-only */
  access: z.object({ state: AccessStateSchema, gates: z.array(GateSchema), trialEndsOn: z.string().nullable(), trialDaysLeft: z.number().int().nullable(), readOnly: z.boolean() }).optional(),
  /** (AD1) suspended by ContentBee staff: nothing publishes and changes are refused (present only when true) */
  suspended: z.boolean().optional(),
});

/** What `workspace.update` may change. `hours` is accepted (the page sends it) but the server derives it from openingHours. */
export const WorkspacePatchSchema = z
  .object({
    name: z.string().max(120),
    category: z.string().max(60),
    color: Hex,
    city: z.string().max(120),
    about: z.string().max(4000),
    audience: z.string().max(2000),
    hours: z.string().max(500),
    openingHours: z.array(OpeningHoursSchema).max(14),
    delivery: z.array(z.string().max(80)).max(20),
    ordersByInbox: z.boolean(),
    logoOnPosts: z.enum(["never", "corner", "big"]),
    website: z.string().max(300),
    phone: z.string().max(60),
    languages: LanguagesSchema,
    features: z.partialRecord(PlatformIdSchema, z.boolean()),
    brand: BrandKitSchema.partial().extend({ colors: z.array(Hex).max(6).optional() }),
    /** Time zone, currency, number format, time format, week start (the country changes with PUT /v1/workspace/region). */
    region: RegionSchema.omit({ market: true, country: true }).partial().extend({ market: z.string().optional(), country: z.string().optional() }),
    /** The audit sentence for this change, e.g. "the time zone" (settings.saveWorkspace). */
    what: z.string().max(120),
  })
  .partial()
  .strict();

export const ClientWorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  initials: z.string(),
  color: z.string(),
  waiting: z.number().int(),
  failed: z.number().int(),
  health: z.enum(["ok", "warn", "danger"]),
  nextPostAt: WallTimeSchema.nullable(),
  paused: z.boolean(),
  usagePercent: z.number(),
  country: z.string(),
  currency: z.string(),
  category: z.string().optional(),
});

export const SessionSchema = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string(), emailVerified: z.boolean() }),
  /** The member in the active workspace (the one in X-Workspace, else the first one). */
  member: MemberSchema,
  /** (B11a) `billing`: the workspace's access state (`checkout` = a new owner who hasn't added a card yet). */
  /** (AD1) `suspended`: ContentBee staff suspended the workspace (nothing publishes, changes are off). */
  workspace: z.object({ id: z.string(), name: z.string(), status: z.enum(["setup", "active", "deletion_pending", "read_only"]), billing: AccessStateSchema.optional(), suspended: z.boolean().optional() }),
  workspaces: z.array(z.object({ id: z.string(), name: z.string(), role: RoleSchema, status: z.enum(["setup", "active", "deletion_pending", "read_only"]) })),
  /** (AD1) Set while ContentBee staff view this workspace as the customer (read-only). */
  viewAs: z.object({ until: z.string() }).optional(),
});

/* ---------- (G1) Google sign-in ---------- */
/** Starts a Google sign-in: from the login or sign-up page, with the browser's region guess, a plan picked on the pricing
 *  page, an invite token and the app page to go back to (the server checks each one). */
export const GoogleStartInputSchema = z
  .object({
    mode: z.enum(["login", "signup"]),
    invite: z.string().max(200).optional(),
    plan: z.string().max(20).optional(),
    next: z.string().max(500).optional(),
    timezone: z.string().max(64).optional(),
    locale: z.string().max(35).optional(),
  })
  .strict();
export const AuthOptionsSchema = z.object({ google: z.boolean() });
/** The ways one person can log in: a password (email + password) and/or Google; `googleOn`: Google sign-in exists here. */
export const LoginsSchema = z.object({ email: z.string(), password: z.boolean(), google: z.boolean(), googleOn: z.boolean() });

/* ---------- inputs ---------- */
export const InviteInputSchema = z.object({ email: Email, role: InviteRoleSchema, telegram: z.boolean().default(false) }).strict();
export const SetRoleInputSchema = z.object({ role: InviteRoleSchema }).strict();
export const AcceptInviteInputSchema = z.object({ token: z.string().min(20).max(200) }).strict();
export const SetModeInputSchema = z.object({ mode: PublishModeSchema }).strict();
export const PauseInputSchema = z.object({ until: z.union([WallTimeSchema, z.literal("forever")]) }).strict();
export const ClientCreateInputSchema = z
  .object({
    name: z.string().trim().min(1, "Give the client a name.").max(120),
    color: Hex,
    category: z.string().max(60),
    country: z.string().min(1).max(80),
    approverEmail: z.union([Email, z.literal("")]).optional(),
  })
  .strict();

/* ---------- small outputs ---------- */
export const IdOutSchema = z.object({ id: z.string() });
export const EmailOutSchema = z.object({ email: z.string() });
export const SetRoleOutSchema = z.object({ member: MemberSchema, before: InviteRoleSchema });
export const ClientsOverviewSchema = z.object({ clients: z.array(ClientWorkspaceSchema), limit: z.number().int() });

/* Compile-time: the schemas produce the shared types (a schema change that breaks a page fails typecheck). */
type Assignable<A, B extends A> = B;
export type _MemberOk = Assignable<Member, z.infer<typeof MemberSchema>>;
export type _WorkspaceOk = Assignable<Workspace, z.infer<typeof WorkspaceSchema>>;
export type _ClientOk = Assignable<ClientWorkspace, z.infer<typeof ClientWorkspaceSchema>>;

/* ---------- media (B5) ---------- */
const EdgeContactSchema = z.object({ top: z.number(), right: z.number(), bottom: z.number(), left: z.number() });
const CutoutChoiceSchema = z.enum(["cutout", "framed"]);
/** (A7 browser test) A product photo's cut-out as the product sheet shows it: the kept cut-out (src null until made),
 *  its edge check, the owner's choice and what images use now (shared/rules/images.ts PhotoCutout). */
export const PhotoCutoutSchema = z.object({
  mediaId: z.string(),
  src: z.string().nullable(),
  edges: EdgeContactSchema.nullable(),
  sides: z.array(z.enum(["top", "right", "bottom", "left"])),
  suggested: CutoutChoiceSchema.nullable(),
  choice: CutoutChoiceSchema.nullable(),
  uses: CutoutChoiceSchema,
  available: z.boolean(),
  sandbox: z.boolean().optional(),
  /** Why no cut-out could be made now (the honest sentence, written by code). */
  note: z.string().optional(),
});
export const CutoutChoiceInputSchema = z.object({ choice: CutoutChoiceSchema.nullable() }).strict();
export const ImageRefSchema = z.object({ id: z.string(), src: z.string().nullable(), name: z.string(), thumb: z.string().optional(), width: z.number().optional(), height: z.number().optional(), kind: z.enum(["image", "video"]).optional(), cutout: PhotoCutoutSchema.optional(), seconds: z.number().optional(), bytes: z.number().optional(), mime: z.string().optional(), codec: z.string().optional() });
export const MediaKindSchema = z.enum(MEDIA_KINDS);
export const MediaAssetSchema = z.object({
  id: z.string(),
  kind: MediaKindSchema,
  status: z.enum(["pending", "scanning", "ready", "rejected"]),
  name: z.string(),
  mime: z.string(),
  bytes: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  src: z.string(),
  thumb: z.string(),
  rejectReason: z.string().nullable(),
  createdAt: z.string(),
  seconds: z.number().nullable().optional(),
  codec: z.string().nullable().optional(),
});
export const StartUploadInputSchema = z
  .object({ kind: MediaKindSchema, name: z.string().trim().min(1).max(200), mime: z.string().max(100), bytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) })
  .strict();
export const StartUploadOutSchema = z.object({
  media: MediaAssetSchema,
  /** PUT the file's bytes here with exactly these headers (the Content-Type is part of the signature). */
  upload: z.object({ url: z.string(), method: z.literal("PUT"), headers: z.record(z.string(), z.string()), expiresAt: z.string() }),
});
export const MediaListQuerySchema = z.object({ kind: MediaKindSchema.optional(), limit: z.coerce.number().int().min(1).max(200).optional() }).strict();
/** `w`: the workspace (an <img> can't send X-Workspace). `v=thumb`: the small copy. */
/** `v`: the thumbnail, or (A7 browser test) a product photo's cut-out. */
export const MediaFileQuerySchema = z.object({ w: z.uuid().optional(), v: z.enum(["thumb", "cutout"]).optional() }).strict();

/* =====================================================================================
   B4: business brain (products), settings, notifications, audit, regions, onboarding, public plans
   ===================================================================================== */

export const ProductSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  price: z.number(),
  sizes: z.string(),
  stock: z.number().int().nullable(),
  color: z.string(),
  colorName: z.string().optional(),
  shape: z.string(),
  tags: z.array(z.string()),
  confirmedTags: z.array(z.string()).optional(),
  names: z.record(z.string(), z.string()).optional(),
  promote: z.boolean().optional(),
  description: z.string().optional(),
  images: z.array(ImageRefSchema).optional(),
  url: z.string().optional(),
  sku: z.string().optional(),
  priceKnown: z.boolean().optional(),
  billingPeriod: BillingPeriodSchema.nullable().optional(),
  linkKind: LinkKindSchema.nullable().optional(),
});

const ProductFields = z.object({
  name: z.string().max(200),
  category: z.string().max(80),
  price: z.number().finite(),
  sizes: z.string().max(200),
  stock: z.number().int().min(0).max(1_000_000).nullable(),
  color: z.string().max(20),
  /** The colour in words ("mid blue"), as the AI read it from the photo or the owner typed it. */
  colorName: z.string().max(60),
  shape: z.string().max(40),
  tags: z.array(z.string().max(60)).max(30),
  confirmedTags: z.array(z.string().max(60)).max(30),
  names: z.record(z.string().max(12), z.string().max(200)),
  promote: z.boolean(),
  description: z.string().max(4000),
  url: z.string().max(500),
  sku: z.string().max(80),
  priceKnown: z.boolean(),
  /** (BT1) Only for a software business's plan or feature (refused for a shop's product). */
  billingPeriod: BillingPeriodSchema.nullable(),
  linkKind: LinkKindSchema.nullable(),
  /** The product's photos as media ids, in order (first = main). Upload them first (media.upload). (BT1) A software
   *  business's plan or feature takes short videos too. */
  images: z.array(z.uuid()).max(MAX_PRODUCT_IMAGES),
});
/** A new product. Photos upload as media first; here they are only ids. */
export const ProductInputSchema = ProductFields.partial({ colorName: true, confirmedTags: true, names: true, promote: true, description: true, url: true, sku: true, priceKnown: true, billingPeriod: true, linkKind: true, images: true }).strict();
export const ProductPatchSchema = ProductFields.partial().strict();
export const AnalysePhotoInputSchema = z.object({ n: z.number().int().min(0).max(1000).default(0), mediaId: z.uuid().optional() }).strict();
/** What a photo suggests. From the AI (A1): never a price, stock, sizes (always "") or SKU; `material` is a guess
 *  ("Possibly …") and `unsure` asks the person to check. */
export const PhotoSuggestionSchema = z
  .object({
    name: z.string(),
    category: z.string(),
    sizes: z.string(),
    color: z.string(),
    shape: z.string(),
    tags: z.array(z.string()),
    description: z.string().optional(),
    colorName: z.string().optional(),
    material: z.string().nullable().optional(),
    unsure: z.boolean().optional(),
    source: z.enum(["ai", "stand-in"]).optional(),
  })
  .loose();

const Channel = z.enum(["telegram", "email", "inapp"]);
const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "a time like 23:00");
export const QuietHoursSchema = z.object({ on: z.boolean(), from: Clock, to: Clock }).strict();
export const NotifyPrefsSchema = z.record(z.string(), z.object({ telegram: z.boolean(), email: z.boolean(), inapp: z.boolean() }));
export const SettingsSchema = z.object({ notify: NotifyPrefsSchema, quietHours: QuietHoursSchema });
export const SetNotifyInputSchema = z.object({ key: z.string().max(60), channel: Channel, on: z.boolean() }).strict();
export const SetCountryInputSchema = z.object({ country: z.string().min(1).max(80) }).strict();
export const ExportSchema = z.object({ filename: z.string(), data: z.record(z.string(), z.unknown()) });
export const DeleteWorkspaceInputSchema = z.object({ confirmName: z.string().max(200) }).strict();
export const DeleteWorkspaceOutSchema = z.object({ deleted: z.string(), now: z.string(), nowId: z.string() });

export const NotificationSchema = z.object({
  id: z.string(),
  kind: z.enum(["approval_waiting", "publishing", "token_expiring", "publish_failed", "published", "posts_planned", "trends_stopped", "comment_new", "rhythm_drop", "media_needed"]),
  text: z.string(),
  at: WallTimeSchema,
  read: z.boolean(),
});
export const AuditEventSchema = z.object({ id: z.string(), at: WallTimeSchema, who: z.string(), via: z.enum(["web", "telegram", "ai", "autopilot", "system"]), what: z.string() });
export const AuditQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(500).optional() }).strict();

export const PlanSchema = z.object({
  id: z.enum(["starter", "growth", "agency"]),
  name: z.string(),
  month: z.number(),
  year: z.number(),
  for: z.string(),
  posts: z.number().int(),
  workspaces: z.number().int(),
  seats: z.number().int(),
  popular: z.boolean().optional(),
  features: z.array(z.string()),
  gates: z.array(GateSchema),
});
/** The public pricing page: plans and the billing currency (ContentBee's own prices, never the shop's currency). */
export const PlansOutSchema = z.object({
  plans: z.array(PlanSchema),
  billing: z.object({ currency: z.string(), locale: z.string(), taxNote: z.string(), localNote: z.string() }),
});

/* ---------- product-wide settings and announcements (AD2) ---------- */
/** What staff settings customers' browsers may know (rules/system-settings.ts `publicSettings`): never the AI cap. */
export const PublicSettingsSchema = z.object({
  captionLanguages: z.array(z.string()),
  markets: z.array(z.string()),
  switches: z.record(z.enum(SWITCH_IDS), z.boolean()),
  trial: z.object({
    days: z.number().int(),
    posts: z.number().int(),
    workspaces: z.number().int(),
    seats: z.number().int(),
    researchRuns: z.number().int(),
    weekPlans: z.number().int(),
    remindDays: z.array(z.number().int()),
  }),
});
/** A banner this workspace sees now (who else sees it, and until when, stays in the admin area). */
export const AnnouncementSchema = z.object({ id: z.string(), text: z.string(), level: z.enum(ANNOUNCEMENT_LEVELS) });

/* ---------- billing (B11a) ---------- */
const DateOnlyB = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date like 2026-04-06");
const PlanIdSchema = z.enum(["starter", "growth", "agency"]);
const CycleSchema = z.enum(["month", "year"]);
const Count = z.object({ used: z.number().int(), of: z.number().int() });
export const InvoiceSchema = z.object({
  id: z.string(),
  date: DateOnlyB,
  amount: z.number(),
  status: z.enum(["paid", "due", "failed"]),
  kind: z.enum(["subscription", "proration", "topup"]).optional(),
  description: z.string().optional(),
  /** (AD2) Paid back so far; left out when nothing was. */
  refunded: z.number().positive().optional(),
});
export const TopupPackSchema = z.object({ id: z.string(), posts: z.number().int(), price: z.number() });
export const BillingInfoSchema = z.object({
  currency: z.string(),
  locale: z.string(),
  method: z.object({ kind: z.literal("card"), label: z.string(), exp: z.string() }).nullable(),
  provider: z.string(),
  taxNote: z.string(),
  localNote: z.string(),
  cycle: CycleSchema,
  email: z.string(),
  renewsOn: DateOnlyB,
  cancelAt: DateOnlyB.nullable(),
});
/** `billing.get`: plan, trial, usage meters, next charge, invoices and the packs (api.md §2.10). */
export const BillingViewSchema = z.object({
  billing: BillingInfoSchema,
  plans: z.array(PlanSchema),
  usage: z.array(z.object({ key: z.string(), used: z.number().int(), of: z.number().int() })),
  invoices: z.array(InvoiceSchema),
  currentPlan: PlanIdSchema,
  /** (AD2) What this workspace pays per `billing.cycle`: the price it signed up with. The plan's own price can be newer. */
  price: z.number(),
  trialEndsOn: DateOnlyB.nullable(),
  workspaces: z.number().int(),
  state: AccessStateSchema,
  trial: z.object({ endsOn: DateOnlyB, daysLeft: z.number().int(), chargeOn: DateOnlyB, chargeAmount: z.number(), posts: Count, researchRuns: Count, weekPlans: Count }).nullable(),
  posts: z.object({ used: z.number().int(), plan: z.number().int(), topup: z.number().int(), fromTopup: z.number().int(), left: z.number().int(), level: z.union([z.literal(80), z.literal(100)]).nullable() }),
  period: z.object({ start: DateOnlyB, end: DateOnlyB }).nullable(),
  nextCharge: z.object({ on: DateOnlyB, amount: z.number() }).nullable(),
  pendingPlan: z.object({ plan: PlanIdSchema, cycle: CycleSchema, on: DateOnlyB }).nullable(),
  graceUntil: DateOnlyB.nullable(),
  readOnlyUntil: DateOnlyB.nullable(),
  /** False once this account (or its card) had a trial: checkout then starts the plan at once. */
  trialAvailable: z.boolean(),
  /** Why there is no trial: this card, this account or a connected account already had one (null when one is available or the trial was used here). */
  trialRefused: z.enum(["card", "user", "page"]).nullable().optional(),
  topups: z.array(TopupPackSchema),
  /** The fake provider's test tools (development only): move this workspace's billing dates. */
  devTools: z.boolean().optional(),
});
export const CheckoutInputSchema = z.object({ plan: PlanIdSchema, cycle: CycleSchema.default("month"), trial: z.boolean().default(true) }).strict();
export const UrlOutSchema = z.object({ url: z.string() });
export const ChangePlanInputSchema = z.object({ plan: PlanIdSchema, cycle: CycleSchema }).strict();
export const ChangePlanOutSchema = z.object({ plan: z.string(), charged: z.number(), starts: z.union([z.literal("now"), DateOnlyB]) });
export const TopupInputSchema = z.object({ pack: z.string().min(1).max(40) }).strict();
export const TopupOutSchema = z.object({ posts: z.number().int(), charged: z.number() });
export const BillingEmailInputSchema = z.object({ email: Email }).strict();
/** Development only: the Billing page's test tools. */
export const DevAdvanceInputSchema = z.object({ days: z.number().min(0.01).max(60) }).strict();
export const DevPostsInputSchema = z.object({ count: z.number().int().min(1).max(50) }).strict();

/** The fake provider's hosted page (development and tests): what the page shows. */
export const FakeSessionSchema = z.object({
  id: z.string(),
  kind: z.enum(["subscribe", "card"]),
  status: z.enum(["open", "paid", "expired"]),
  plan: z.object({ id: PlanIdSchema, name: z.string(), cycle: CycleSchema, price: z.number() }).nullable(),
  trialDays: z.number().int(),
  amountToday: z.number(),
  currency: z.string(),
  locale: z.string(),
  email: z.string(),
  savedCard: z.string().nullable(),
  returnUrl: z.string(),
  cancelUrl: z.string(),
});
export const FakePayInputSchema = z.object({ card: z.string().max(30).optional(), exp: z.string().max(7).optional(), cvc: z.string().max(4).optional(), useSaved: z.boolean().optional() }).strict();
export const FakePayOutSchema = z.object({ returnUrl: z.string() });

/* ---------- onboarding ---------- */
const Captions = z.record(z.string(), z.string());
const BrandColorSchema = z.object({ hex: z.string(), role: z.enum(["primary", "secondary", "background", "text", "accent"]) }).loose();
const DraftLogoSchema = z
  .object({
    name: z.string(), type: z.string(), width: z.number(), height: z.number(), bytes: z.number(), src: z.string().nullable(), transparent: z.boolean(),
    darkSrc: z.string().nullable().optional(), mediaId: z.string().optional(), darkMediaId: z.string().optional(),
  })
  .loose();
const DraftProductSchema = z
  .object({
    key: z.string(),
    catalogueId: z.string().optional(),
    name: z.string(),
    category: z.string(),
    price: z.number().nullable(),
    detail: z.string(),
    color: z.string(),
    shape: z.string().nullable(),
    tags: z.array(z.string()),
    confirmed: z.array(z.string()),
    images: z.array(z.object({ id: z.string(), src: z.string().nullable(), name: z.string(), thumb: z.string().optional() }).loose()),
    source: z.enum(["ai", "manual"]),
    analyzing: z.boolean().optional(),
    ai: z.object({ type: z.string(), colorName: z.string(), material: z.string().nullable(), fields: z.array(z.string()) }).nullable().optional(),
    description: z.string(),
    sizes: z.string(),
    colors: z.string(),
    availability: z.enum(["", "in", "low", "out", "made"]),
    url: z.string(),
    sku: z.string(),
    billingPeriod: BillingPeriodSchema.nullable().optional(),
    linkKind: LinkKindSchema.nullable().optional(),
  })
  .loose();
export const OnboardingDraftSchema = z
  .object({
    step: z.number().int().min(0).max(20),
    starterId: z.string(),
    name: z.string().max(200),
    city: z.string().max(200),
    country: z.string().max(80),
    captions: z.array(z.string()),
    special: z.array(z.string()),
    who: z.string(),
    ages: z.array(z.string()),
    buyers: z.array(z.string()),
    palette: z.array(BrandColorSchema),
    suggested: z.array(z.string()),
    logo: DraftLogoSchema.nullable().optional(),
    logoAuto: z.boolean(),
    tone: z.string(),
    products: z.array(DraftProductSchema).max(200),
    accounts: z.partialRecord(PlatformIdSchema, z.object({ name: z.string(), handle: z.string(), accountType: z.string(), followers: z.number(), note: z.string().optional() }).loose()),
    telegram: z.boolean(),
    modes: z.partialRecord(PlatformIdSchema, PublishModeSchema),
    website: z.string().max(500).optional(),
    about: z.string().max(1000).optional(),
  })
  .loose();
const StarterProductSchema = z.object({ id: z.string(), name: z.string(), category: z.string(), price: z.number().nullable(), detail: z.string(), color: z.string(), shape: z.string(), tags: z.array(z.string()), description: z.string().optional(), billingPeriod: BillingPeriodSchema.nullable().optional(), linkKind: LinkKindSchema.nullable().optional() });
export const StarterSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    productKind: z.enum(PRODUCT_KINDS).optional(),
    special: z.array(z.string()),
    buyers: z.array(z.string()),
    pick: z.object({ special: z.array(z.number()), who: z.string(), ages: z.array(z.number()), buyers: z.array(z.number()) }),
    sample: z.string(),
    products: z.array(StarterProductSchema),
    fromCatalogue: z.boolean(),
    name: z.string(),
    colors: z.array(z.string()),
    about: z.string(),
    audience: z.string(),
  })
  .loose();
export const OnboardingOutSchema = z.object({
  steps: z.array(z.string()),
  tones: z.array(z.object({ key: z.string(), samples: Captions })),
  pages: z.array(z.object({ name: z.string(), type: z.string(), followers: z.number(), linkedHandle: z.string().nullable() })),
  telegramCode: z.string(),
  who: z.array(z.string()),
  ages: z.array(z.string()),
  starters: z.array(StarterSchema),
  draft: OnboardingDraftSchema.nullable(),
});
/** `product` / `price`: the business's own first product (and the price the owner typed) for the fixed sample; without
 *  them the sample uses a neutral placeholder and no price. */
export const ToneSamplesQuerySchema = z.object({ starter: z.string().max(60), country: z.string().max(80), product: z.string().max(200).optional(), price: z.coerce.number().finite().min(0).optional(), billingPeriod: BillingPeriodSchema.optional(), linkKind: LinkKindSchema.optional() }).strict();
export const ToneSampleSchema = z.object({ key: z.string(), samples: Captions });
export const AnalysePhotosInputSchema = z
  .object({
    starterId: z.string().max(60),
    /** Absent: "read" the example photos of the business type. Present: the uploaded photos, grouped by product. */
    groups: z
      .array(
        z
          .object({
            key: z.string().max(80),
            color: z.string().max(20).nullable(),
            /** (A1) The group's uploaded photos (up to 3 are read); without them the stand-in answers. */
            mediaIds: z.array(z.uuid()).max(10).optional(),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    offset: z.number().int().min(0).max(10_000).default(0),
  })
  .strict();
export const PlanItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  platforms: z.array(PlatformIdSchema),
  format: z.string(),
  scheduledAt: WallTimeSchema,
  product: z.object({ name: z.string(), color: z.string(), shape: z.string() }).nullable(),
  productKey: z.string().nullable().optional(),
  pillar: z.string().optional(),
  why: z.string().optional(),
  by: z.enum(["ai", "rules"]).optional(),
  fallback: z.enum(["off", "cap", "failed"]).nullable().optional(),
});
export const SavedOutSchema = z.object({ saved: z.literal(true) });
export const FinishOutSchema = z.object({ next: z.literal("/app") });

/* Compile-time checks for B4 shapes. */
export type _ProductOk = Assignable<Product, z.infer<typeof ProductSchema>>;
export type _NotificationOk = Assignable<Notification, z.infer<typeof NotificationSchema>>;
export type _AuditOk = Assignable<AuditEvent, z.infer<typeof AuditEventSchema>>;
export type _PlanOk = Assignable<Plan, z.infer<typeof PlanSchema>>;
export type _MediaOk = Assignable<MediaAsset, z.infer<typeof MediaAssetSchema>>;
export type _DraftOk = Assignable<OnboardingDraft, z.infer<typeof OnboardingDraftSchema>>;

/* =====================================================================================
   B6: posts, planning, campaigns, research, approvals, automation, video, clock
   ===================================================================================== */
const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date like 2026-04-06");
/** (A3 fix) A giveaway the owner set on a post. */
export const GiveawaySchema = z.object({ prize: z.string().max(200), howToEnter: z.string().max(500), endsOn: DateOnly }).strict();
const FormatSchema = z.enum(FORMATS);
const PostStatusSchema = z.enum(POST_STATUSES);
const StepSchema = z.enum(["Teaser", "Launch", "Showcase", "Reminder", "Last chance"]);
const PlanFallbackSchema = z.enum(["off", "cap", "failed"]);
/** (A5) Why the planner planned a post and who planned it (shared/rules/strategy.ts PostPlan). */
/** (A9) The week's experiment on one post (shared/rules/strategy.ts PlanExperiment). */
export const PlanExperimentSchema = z.object({ kind: z.enum(["hook", "time", "format"]), what: z.string().max(200), from: z.string().max(40).optional(), to: z.string().max(40).optional() });
/** (R3) The trend an extra post came from (shared/rules/trend-check.ts TrendPlan). */
export const TrendPlanSchema = z.object({ key: z.string().max(80), title: z.string().max(300), platform: PlatformIdSchema, format: z.enum(FORMATS), strength: z.enum(["strong", "medium", "weak"]), readAt: z.string().max(10), window: z.string().max(20), evidence: z.array(z.string().max(300)).max(6) });
/** (R4) The reach playbook's choices on a post (shared/rules/playbook.ts PostPlaybook). */
export const PostPlaybookSchema = z.object({ choices: z.array(z.object({ kind: z.enum(["format", "hook", "carousel", "hashtags", "time", "experiment"]), what: z.string().max(300), why: z.string().max(400), label: z.enum(["verified", "estimated", "default"]) })).max(8) });
export const PostPlanSchema = z.object({ why: z.string().max(400), by: z.enum(["ai", "rules"]), fallback: PlanFallbackSchema.nullable().optional(), auto: z.boolean().optional(), experiment: PlanExperimentSchema.nullable().optional(), trend: TrendPlanSchema.nullable().optional(), playbook: PostPlaybookSchema.nullable().optional() });
const CaptionsSchema = z.record(z.string(), z.string());

export const ClockSchema = z.object({ iso: z.string(), wall: WallTimeSchema });

export const QualityCheckSchema = z.object({ label: z.string(), status: z.enum(["pass", "warn", "fail"]), note: z.string().optional() });
export const PostVersionSchema = z.object({ captions: CaptionsSchema, hashtags: z.array(z.string()), ratio: z.string() });
const MetricsSchema = z.object({ reach: z.number(), likes: z.number(), comments: z.number(), saves: z.number(), shares: z.number(), engagementRate: z.number() });

/** (A2) What the text engine left on a post: caption options per platform and language (code-checked), how they were
 *  made, and whether the simple (rule-based) version was used. */
const CaptionSetSchema = z.object({ options: z.array(z.object({ text: z.string(), reason: z.string() })), best: z.number().int().min(0) });
export const PostAiSchema = z.object({
  runId: z.string().nullable(),
  promptVersion: z.string(),
  model: z.string(),
  provider: z.string(),
  at: z.string(),
  fallback: z.enum(["off", "cap", "unavailable", "refused", "failed"]).nullable(),
  capScope: z.enum(["day", "month", "global"]).nullable().optional(),
  fixes: z.array(z.string()),
  versions: z.partialRecord(PlatformIdSchema, z.object({ hashtags: z.array(z.string()), captions: z.record(z.string(), CaptionSetSchema) })),
});

const ReviewStatus = z.enum(["pass", "warn", "fail"]);
/** (A3) The quality gate's review: the AI reviewer's checks, the "needs a person" flag and why. */
export const PostReviewSchema = z.object({
  by: z.enum(["ai", "rules"]),
  at: z.string(),
  checks: z.array(z.object({ label: z.string(), status: ReviewStatus, note: z.string().optional() })),
  items: z.array(z.object({ platform: PlatformIdSchema, lang: z.string(), kind: z.enum(["angle", "claims", "tone", "safety", "language", "copy", "photo"]), status: ReviewStatus, note: z.string() })),
  needsPerson: z.boolean(),
  reasons: z.array(z.string()),
  tries: z.number().int(),
  textHash: z.string(),
  model: z.string().optional(),
  promptVersion: z.string().optional(),
  unavailable: z.enum(["off", "cap", "unavailable", "refused", "failed"]).nullable().optional(),
  capScope: z.enum(["day", "month", "global"]).nullable().optional(),
});

/** (A7) The engine's image on a post (shared/rules/images.ts PostImage). */
export const PostImageSchema = z.object({
  runId: z.string().nullable(),
  at: z.string(),
  kind: z.enum(["scene", "framed", "card"]),
  scene: z.object({ provider: z.enum(["library", "openai", "fake", "none"]), id: z.string(), label: z.string() }),
  cutout: z.object({ provider: z.string(), cached: z.boolean(), sandbox: z.boolean().optional() }).nullable(),
  /** (A7 browser test) the cut-out's edge contact when one was looked at */
  edges: EdgeContactSchema.nullable().optional(),
  fallback: z.enum(["no_cutout", "cutout_limit", "cutout_failed", "cap", "scene_cap", "scene_failed", "check_failed", "no_photo", "edge_cut", "owner_framed", "mask_poor"]).nullable(),
  capScope: z.enum(["day", "month", "global"]).optional(),
  check: z.object({ status: z.enum(["pass", "fail", "skip"]), mean: z.number(), p99: z.number(), pixels: z.number(), note: z.string(), same: z.object({ iou: z.number(), aspect: z.number(), deltaE: z.array(z.number()), deltaAB: z.array(z.number()).optional(), halo: z.number().optional(), labelHalo: z.number().optional(), structure: z.number(), tile: z.number(), shown: z.boolean() }).optional() }),
  renders: z.array(z.object({ ratio: z.string(), mediaId: z.string(), width: z.number().int(), height: z.number().int(), src: z.string().optional(), thumb: z.string().optional() })),
  costMicros: z.number().int().min(0),
  attempt: z.number().int().min(0),
  history: z.array(z.string()).optional(),
  /** (A7.5) the look shown (name and why), the photo tips (never blocking), the QA summary */
  look: z.object({ id: z.string(), name: z.string(), why: z.array(z.string()) }).optional(),
  tips: z.object({ verdict: z.enum(["good", "usable"]), problems: z.array(z.enum(["cropped", "small", "low_res", "blurry", "dark", "bright", "uneven", "cluttered", "mask", "extra"])), text: z.string() }).nullable().optional(),
  qa: z.object({ ok: z.boolean(), failed: z.array(z.string()), tries: z.number().int() }).nullable().optional(),
  /** (A7.5 browser test) the saved design's parts the page needs (the label, the gate's line, the badge and "Re-render"
   *  are written from them): how the product is shown and where it was placed. The full design stays on the server. */
  // (the API sends only `presentation` and `background`: services/posts.ts slims it; typed as the shared design)
  design: z.custom<StillDesign>((v) => typeof v === "object" && v !== null).optional(),
  /** (A7.5) the image this one replaced ("New image" keeps it, one level back) */
  previous: z.object({ at: z.string(), look: z.string().nullable(), renders: z.array(z.object({ ratio: z.string(), mediaId: z.string(), width: z.number().int(), height: z.number().int() })) }).nullable().optional(),
});

export const ContentItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  productId: z.string().nullable(),
  platforms: z.array(PlatformIdSchema),
  format: FormatSchema,
  status: PostStatusSchema,
  scheduledAt: WallTimeSchema,
  score: z.number().nullable(),
  pillar: z.string(),
  campaignId: z.string().nullable(),
  step: StepSchema.nullable(),
  changesRequested: z.boolean(),
  captions: CaptionsSchema,
  variantB: CaptionsSchema.optional(),
  issues: z.array(z.string()).optional(),
  failReason: z.string().optional(),
  note: z.string().optional(),
  hasVideo: z.boolean().optional(),
  versions: z.partialRecord(PlatformIdSchema, PostVersionSchema).optional(),
  imageSeed: z.number().optional(),
  media: z.array(ImageRefSchema).optional(),
  metrics: MetricsSchema.nullable(),
  version: z.number().int().optional(),
  ai: PostAiSchema.optional(),
  review: PostReviewSchema.optional(),
  giveaway: GiveawaySchema.nullable().optional(),
  plan: PostPlanSchema.nullable().optional(),
  image: PostImageSchema.nullable().optional(),
  video: z.lazy(() => VideoOutputSchema).nullable().optional(),
  newVideo: z.lazy(() => VideoOutputSchema).nullable().optional(),
  /** (I1) what the post still needs from the owner (a photo, more photos, the owner's video) */
  mediaNeed: z.object({ kind: z.enum(["photo", "video", "photo_or_video"]), count: z.number().int(), have: z.number().int() }).nullable().optional(),
});

/** `status` is a comma list ("review,scheduled"). `from`/`to` are wall times; `to` is exclusive. */
export const PostFilterQuerySchema = z
  .object({
    status: z.string().max(200).optional(),
    platform: PlatformIdSchema.optional(),
    campaignId: z.uuid().optional(),
    /** A day (its midnight) or a wall time, like the mock: from is inclusive, to exclusive. */
    from: z.union([DateOnly, WallTimeSchema]).optional(),
    to: z.union([DateOnly, WallTimeSchema]).optional(),
  })
  .strict();
export const PostCountsSchema = z.object({ waiting: z.number().int(), failed: z.number().int(), publishing: z.number().int() });
const Via = z.enum(["web", "telegram"]).default("web");
export const ApproveInputSchema = z.object({ via: Via }).strict();
/** (I1) Approve without media: the post becomes a text post on the platforms that take one; the rest are skipped. */
export const ApproveWithoutMediaInputSchema = z.object({ via: Via }).strict();
export const RejectInputSchema = z.object({ reason: z.string().max(500).default(""), via: Via }).strict();
export const ApproveManyInputSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) }).strict();
export const ApproveManyOutSchema = z.object({ approved: z.number().int(), skipped: z.array(z.string()) });
export const RescheduleInputSchema = z.object({ at: WallTimeSchema }).strict();
export const RemovePostOutSchema = z.object({ post: ContentItemSchema, index: z.number().int() });
export const GenerateWeekInputSchema = z.object({ date: DateOnly }).strict();

const VersionInput = z.object({
  captions: z.record(z.string().max(12), z.string().max(5000)),
  hashtags: z.array(z.string().max(100)).max(60),
  ratio: z.string().max(10),
});
/** What the studio saves. `media`: the photos picked in the studio as media ids ([] = back to the AI image; missing = unchanged). */
export const PostDraftSchema = z
  .object({
    title: z.string().max(200),
    platforms: z.array(PlatformIdSchema).max(20),
    versions: z.partialRecord(PlatformIdSchema, VersionInput),
    scheduledAt: WallTimeSchema,
    media: z.array(z.uuid()).max(10).optional(),
    /** (V1) With the owner's video: post it as a Reel or a feed video (the server keeps a format every platform takes). */
    format: z.enum(["reel", "video"]).optional(),
    /** (A3 fix) The giveaway the owner set (null = none; missing = unchanged). */
    giveaway: GiveawaySchema.nullable().optional(),
  })
  .strict();
export const CreatePostInputSchema = z
  .object({ start: z.enum(["ai", "product", "blank"]), brief: z.string().max(500).optional(), productId: z.uuid().optional(), date: DateOnly.optional() })
  .strict();
/** `lang`: the caption's language (Translate: the language to write; A2). Without it the default language. */
export const RewriteInputSchema = z
  .object({
    text: z.string().max(5000),
    kind: z.enum(["shorter", "price", "pro", "emoji", "translate"]),
    productId: z.uuid().nullable(),
    source: z.string().max(5000).optional(),
    lang: z.string().min(2).max(12).optional(),
    platform: PlatformIdSchema.optional(),
  })
  .strict();
/** (A2) A rewrite chip's answer: the new caption, and why it is the rule-based simple version when the AI didn't write
 *  it (`fallback`, with the cap's scope); both null when the AI wrote it or there was nothing for it to do. */
export const RewriteResultSchema = z.object({ text: z.string(), fallback: z.enum(["off", "cap", "unavailable", "refused", "failed"]).nullable(), capScope: z.enum(["day", "month", "global"]).nullable() });
/** (A2) "Write it": an optional brief (what the person typed on the new-post page). */
export const GenerateInputSchema = z.object({ brief: z.string().max(500).optional() }).strict();
/** (A2) Puts one of the AI's caption options in the caption of a platform version. */
export const UseOptionInputSchema = z.object({ platform: PlatformIdSchema, lang: z.string().min(2).max(12), index: z.number().int().min(0).max(9) }).strict();

export const CampaignSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(["draft", "active", "finished"]),
  start: DateOnly,
  end: DateOnly,
  goal: z.string(),
  platforms: z.array(PlatformIdSchema),
  productIds: z.array(z.string()),
  slots: z.number().int(),
  published: z.number().int(),
  reach: z.number(),
  clicks: z.number(),
  coverProductId: z.string(),
  sequence: z.array(StepSchema),
  paused: z.boolean().optional(),
});
export const CampaignInputSchema = z
  .object({
    /** Every type there is; the service refuses one that isn't for what the business sells (BT1). */
    type: z.enum(CAMPAIGN_TYPES),
    name: z.string().max(120),
    goal: z.string().max(500),
    start: DateOnly,
    end: DateOnly,
    productIds: z.array(z.uuid()).max(50),
    platforms: z.array(PlatformIdSchema).max(20),
    notes: z.string().max(2000).optional(),
    /** (A3 fix) A Giveaway campaign's prize and how to enter (the last day is the campaign's end). */
    giveaway: z.object({ prize: z.string().max(200), howToEnter: z.string().max(500) }).strict().optional(),
  })
  .strict();
export const ProposedPostSchema = z.object({ step: StepSchema, date: DateOnly, hour: z.number().int().min(0).max(23), productId: z.string().nullable(), title: z.string().max(200), format: FormatSchema, why: z.string().max(300).optional(), by: z.enum(["ai", "rules"]).optional(), fallback: PlanFallbackSchema.nullable().optional() });
/** A new campaign; `proposals` is the plan the owner kept (they may have removed or reordered posts). */
export const CampaignCreateInputSchema = CampaignInputSchema.extend({ proposals: z.array(ProposedPostSchema.extend({ productId: z.uuid().nullable() }).strict()).max(60).optional() }).strict();
export const CampaignPatchSchema = z.object({ name: z.string().max(120), goal: z.string().max(500), start: DateOnly, end: DateOnly, paused: z.boolean() }).partial().strict();

const LabelSchema = z.enum(["verified", "estimated", "ai"]);
/** (A4) A finding's source: a web page with its URL, date and the quoted text, own analytics, or the holiday calendar. */
export const ResearchSourceSchema = z.object({ kind: z.enum(["web", "own", "calendar", "platform"]), title: z.string(), url: z.string().optional(), date: z.string().nullable().optional(), quote: z.string().optional(), check: z.enum(["found", "not_found", "unreachable", "not_checked"]).optional(), browser: z.boolean().optional() });
/** (R3) The twice-weekly trend check as Settings and the Research page show it. */
export const TrendCheckViewSchema = z.object({
  on: z.boolean(),
  last: z.object({ at: WallTimeSchema, outcome: z.enum(["suggested", "none"]), text: z.string(), postId: z.string().nullable(), trend: z.string().nullable() }).nullable(),
  next: WallTimeSchema.nullable(),
});
/** (R1) One page's platform signals (read in the customer's own browser). */
export const PlatformSignalSchema = z.object({
  platform: PlatformIdSchema,
  kind: z.enum(["hashtag", "explore", "competitor"]),
  target: z.string(),
  title: z.string(),
  posts: z.number().int(),
  formats: z.array(z.object({ format: z.string(), count: z.number().int() })),
  medianLikes: z.number().nullable(),
  medianComments: z.number().nullable(),
  medianViews: z.number().nullable(),
  hooks: z.array(z.string()),
  sounds: z.array(z.string()),
  readAt: WallTimeSchema,
  url: z.string(),
});
export const ResearchReportSchema = z.object({
  week: z.number().int(),
  updatedAt: WallTimeSchema,
  region: z.string(),
  top: z.object({ label: LabelSchema, title: z.string(), ideas: z.array(z.string()), source: z.string(), trend: z.array(z.number()).optional(), sources: z.array(ResearchSourceSchema).optional(), basis: z.string().optional() }),
  findings: z.array(
    z.object({
      id: z.string(),
      label: LabelSchema,
      topic: z.enum(["Seasonal", "Trends", "Audience", "Competitors"]),
      title: z.string(),
      detail: z.string(),
      source: z.string(),
      confidence: z.enum(["High", "Medium", "Try it"]),
      sources: z.array(ResearchSourceSchema).optional(),
      basis: z.string().optional(),
    }),
  ),
  competitors: z.array(
    z.object({ name: z.string(), handle: z.string(), postsPerWeek: z.number(), formats: z.string(), themes: z.string(), followers: z.number(), engagementRate: z.number(), label: LabelSchema.optional(), basis: z.string().optional(), url: z.string().optional() }),
  ),
  events: z.array(z.object({ name: z.string(), date: DateOnly, idea: z.string(), tone: z.enum(["ok", "info", "warn", "danger", "ai", "teal", "slate", "brand"]), campaignId: z.string().optional() })),
  mix: z.array(z.object({ pillar: z.string(), percent: z.number() })),
  inPlan: z.record(z.string(), z.string()).optional(),
  by: z.enum(["ai", "stand-in"]).optional(),
  fallback: z.enum(["off", "cap", "failed"]).nullable().optional(),
  searches: z.number().int().optional(),
  signals: z.array(PlatformSignalSchema).optional(),
  trendCheck: TrendCheckViewSchema.optional(),
});
export const ToggleIdeaInputSchema = z.object({ idea: z.string().min(1).max(200) }).strict();

const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "a time like 23:00");
export const AutomationRulesSchema = z.object({
  formats: z.record(FormatSchema, z.boolean()),
  minScore: z.number().int().min(0).max(100),
  alwaysAsk: z.array(z.string()),
  maxPerDay: z.number().int().min(0),
  quietHours: z.tuple([ClockTime, ClockTime]),
  report: z.string(),
  projected: z.object({ auto: z.number().int(), ask: z.number().int(), total: z.number().int() }),
  /** (AWP) After the weekly research, ContentBee plans next week by itself. */
  planNextWeek: z.boolean(),
});
export const AutomationPatchSchema = z
  .object({
    formats: z.partialRecord(FormatSchema, z.boolean()),
    minScore: z.number().int().min(0).max(100),
    alwaysAsk: z.array(z.string().trim().min(1).max(80)).max(30),
    maxPerDay: z.number().int().min(0).max(50),
    quietHours: z.tuple([ClockTime, ClockTime]),
    report: z.string().max(200),
    planNextWeek: z.boolean(),
  })
  .partial()
  .strict();

const SceneSchema = z.object({
  n: z.number().int(),
  from: z.number(),
  to: z.number(),
  productId: z.string(),
  text: z.string().max(300),
  transition: z.string().max(40),
  motion: z.enum(MOTIONS).optional(),
  sub: z.string().max(300).optional(),
  price: z.boolean().optional(),
});
const VideoCheckSchema = z.object({ status: z.enum(["pass", "fail", "skip"]), mean: z.number(), p99: z.number(), pixels: z.number(), frames: z.number().int(), note: z.string() });
/** (A8) A finished video render. */
export const VideoOutputSchema = z.object({
  mediaId: z.string(),
  src: z.string().optional(),
  coverMediaId: z.string(),
  coverSrc: z.string().optional(),
  seconds: z.number(),
  width: z.number().int(),
  height: z.number().int(),
  bytes: z.number().int(),
  renderer: z.enum(["remotion", "ffmpeg", "fake"]),
  fallback: z.enum(["remotion_off", "remotion_failed", "check_failed"]).nullable(),
  check: VideoCheckSchema,
  checks: z.array(z.object({ platform: PlatformIdSchema, label: z.string(), ok: z.boolean(), note: z.string().optional() })),
  label: z.string(),
  track: z.string().nullable(),
  kind: z.enum(["scene", "framed", "card"]),
  /** (A8.5 fix 1) How the products show (the gate line and label follow it). */
  designs: z.array(z.enum(["studio", "flat_lay", "lifestyle", "closeup", "full_photo"])).optional(),
  renderMs: z.number(),
  at: z.string(),
  vtt: z.string(),
});
const StoryboardInfoSchema = z.object({
  by: z.enum(["ai", "simple"]),
  mood: z.enum(MUSIC_MOODS),
  fallback: z.enum(["off", "cap", "unavailable", "refused", "failed"]).nullable().optional(),
  capScope: z.enum(["day", "month", "global"]).nullable().optional(),
  model: z.string().optional(),
});
export const VideoProjectSchema = z.object({
  postId: z.string(),
  title: z.string(),
  lengthSec: z.number(),
  ratio: z.string(),
  template: z.string(),
  templates: z.array(z.object({ key: z.string(), description: z.string() })),
  scenes: z.array(SceneSchema),
  music: z.array(z.object({ title: z.string(), mood: z.string(), length: z.string(), selected: z.boolean() })),
  render: z.object({
    state: z.enum(["idle", "rendering", "done", "failed"]),
    steps: z.array(z.string()),
    jobId: z.string().nullable().optional(),
    progress: z.number().optional(),
    output: VideoOutputSchema.nullable().optional(),
    error: z.string().nullable().optional(),
    waiting: z.boolean().optional(),
    usedMediaId: z.string().nullable().optional(),
  }),
  engine: z.enum(["on", "off"]).optional(),
  textStyle: z.enum(["bold", "clean", "label"]).optional(),
  subtitles: z.boolean().optional(),
  storyboard: StoryboardInfoSchema.nullable().optional(),
});
export const VideoMakeInputSchema = z.object({ template: z.string().min(1).max(40) }).strict();
/** (A8 re-test) `fresh`: "New video" (other scenes and music); a plain re-render keeps the last video's scenes and track. */
export const VideoRenderInputSchema = z.object({ fresh: z.boolean().optional() }).strict();
export const VideoPatchSchema = z
  .object({ template: z.string().max(40), textStyle: z.enum(["bold", "clean", "label"]), subtitles: z.boolean(), scenes: z.array(SceneSchema).max(20), music: z.string().max(120) })
  .partial()
  .strict();

export type _ContentItemOk = Assignable<ContentItem, z.infer<typeof ContentItemSchema>>;
export type _CampaignOk = Assignable<Campaign, z.infer<typeof CampaignSchema>>;
export type _ResearchOk = Assignable<ResearchReport, z.infer<typeof ResearchReportSchema>>;
export type _AutomationOk = Assignable<AutomationRules, z.infer<typeof AutomationRulesSchema>>;
export type _VideoOk = Assignable<VideoProject, z.infer<typeof VideoProjectSchema>>;

/* ---------- B7: accounts and publishing ---------- */
export const AccountHealthSchema = z.enum(["connected", "expiring", "needs_reconnect"]);
/** A connected account as every page sees it: never a token. */
export const SocialAccountSchema = z.object({
  id: z.string(),
  platform: PlatformIdSchema,
  name: z.string(),
  handle: z.string(),
  accountType: z.string(),
  followers: z.number().int(),
  health: AccountHealthSchema,
  tokenExpiresAt: WallTimeSchema,
  lastPostAt: WallTimeSchema.nullable(),
  /** (X1) oauth = the official login; browser = linked from the ContentBee extension's account list (no token). */
  link: z.enum(["oauth", "browser"]).optional(),
  avatarUrl: z.string().nullable().optional(),
});

/* ---------- (X1) the browser route ---------- */
export const PublishRouteSchema = z.enum(["api", "browser"]);
export const BrowserDeviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  browser: z.string(),
  extVersion: z.string(),
  online: z.boolean(),
  outdated: z.boolean(),
  lastSeenAt: WallTimeSchema.nullable(),
  pairedAt: WallTimeSchema,
  loggedIn: z.record(z.string(), z.boolean()),
  accountsAt: WallTimeSchema.nullable(),
});
export const BrowserCandidateSchema = z.object({
  platform: PlatformIdSchema,
  id: z.string(),
  name: z.string(),
  handle: z.string(),
  avatarUrl: z.string().nullable(),
  deviceIds: z.array(z.string()),
  linked: z.boolean(),
  /** (LI1) Its kind, on a platform where a person may post as more than one (a page they manage or their profile). */
  accountType: z.enum(["page", "profile"]).nullable().optional(),
});
export const BrowserHealthSchema = z.object({
  platform: PlatformIdSchema,
  accountId: z.string().nullable(),
  state: z.enum(["ok", "noBrowser", "notFound", "paused", "off", "loggedOut", "noAccount"]),
});
export const BrowserJobSummarySchema = z.object({
  id: z.string(),
  kind: z.enum(["publish", "readMetrics", "listAccounts", "ping", "readTrends", "readInsights", "readComments", "postReply"]),
  platform: z.string().nullable(),
  state: z.string(),
  errorCode: z.string().nullable(),
  at: WallTimeSchema,
});
export const BrowserStatusSchema = z.object({
  route: PublishRouteSchema,
  /** The workspace's own setting (null = the server's default). */
  setting: PublishRouteSchema.nullable(),
  defaultRoute: PublishRouteSchema,
  /** When the risk notice was accepted (needed before the browser route can be chosen or a browser paired). */
  ackAt: WallTimeSchema.nullable(),
  /** (LI1) The platforms whose own notice this workspace accepted, and when (the registry says which need one). */
  notices: z.record(z.string(), WallTimeSchema),
  paused: z.boolean(),
  /** ContentBee's kill switch (BROWSER_ROUTE_ENABLED off). */
  switchedOff: z.boolean(),
  minVersion: z.string(),
  dailyCap: z.number().int(),
  platforms: z.array(PlatformIdSchema),
  devices: z.array(BrowserDeviceSchema),
  candidates: z.array(BrowserCandidateSchema),
  health: z.array(BrowserHealthSchema),
  jobs: z.array(BrowserJobSummarySchema),
});
export const SetRouteInputSchema = z.object({ route: PublishRouteSchema.nullable(), understood: z.boolean().optional() }).strict();
export const PairCodeOutSchema = z.object({ code: z.string(), expiresAt: WallTimeSchema });
export const PauseBrowserInputSchema = z.object({ paused: z.boolean() }).strict();
/** `platform` (LI1): look on this platform only (the connect dialog); missing = every one the workspace may open. */
export const ScanInputSchema = z.object({ platform: PlatformIdSchema.optional() }).strict();
export const ScanOutSchema = z.object({ started: z.number().int() });
/** (LI1) "I understand" on a platform's own notice. */
export const PlatformNoticeInputSchema = z.object({ platform: PlatformIdSchema, understood: z.literal(true) }).strict();
export const LinkBrowserAccountInputSchema = z.object({ platform: PlatformIdSchema, externalId: z.string().min(1).max(100) }).strict();
export const ConnectInputSchema = z.object({ platform: PlatformIdSchema }).strict();
export const ConnectOutSchema = z.object({ redirectUrl: z.string(), state: z.string() });
export const CompleteConnectInputSchema = z.object({ platform: PlatformIdSchema, state: z.string().min(8).max(300), code: z.string().min(1).max(2000) }).strict();
/** An account the owner can pick after the official login. `pendingId` names the saved login (its tokens stay on the server). */
export const OAuthCandidateSchema = z.object({
  id: z.string(),
  platform: PlatformIdSchema,
  name: z.string(),
  handle: z.string(),
  accountType: z.string(),
  followers: z.number().int(),
  token: z.object({ state: z.enum(["ok", "expiring", "expired"]), expiresAt: z.string().nullable() }),
  pendingId: z.string(),
});
export const AddAccountInputSchema = z.object({ platform: PlatformIdSchema, pendingId: z.uuid(), externalId: z.string().min(1).max(200) }).strict();
export const AddAccountOutSchema = SocialAccountSchema.extend({ back: z.array(z.string()) });

export const PublishJobSchema = z.object({
  id: z.string(),
  postId: z.string(),
  platform: PlatformIdSchema,
  state: z.enum(["queued", "publishing", "published", "failed", "reconnect"]),
  step: z.number().int().min(0).max(6),
  startedAt: WallTimeSchema.optional(),
  note: z.string().optional(),
  attempts: z.array(z.object({ n: z.number().int(), at: WallTimeSchema, result: z.string() })),
  url: z.string().optional(),
  firstResults: z.string().optional(),
  needsCheck: z.boolean().optional(),
  browserMissed: z.boolean().optional(),
});
export const PublishNowOutSchema = z.object({ post: ContentItemSchema, jobs: z.array(PublishJobSchema) });
/** `repost`: the person confirmed "Post again" for a post we pressed Publish on but couldn't confirm (X1 round 9). */
export const RetryInputSchema = z.object({ smallerImage: z.boolean().optional(), repost: z.boolean().optional() }).strict();
/** (R0) What to do with a browser post that missed its time (no browser was online through the grace window). */
export const MissedChoiceInputSchema = z.object({ choice: z.enum(["post_now", "next_time", "skip"]) }).strict();
/** "It's there": the unconfirmed post is on the page; its link when the person has it. */
export const ConfirmPostedInputSchema = z.object({ url: z.string().trim().url().max(500).regex(/^https:\/\//, "Use the post's https link.").optional() }).strict();

export type _SocialAccountOk = Assignable<SocialAccount, z.infer<typeof SocialAccountSchema>>;
export type _PublishJobOk = Assignable<PublishJob, z.infer<typeof PublishJobSchema>>;

/* ---------- B9 Telegram ---------- */
const TelegramActionSchema = z.enum(["approve", "edit", "reject", "new_image", "new_video", "change_time", "undo", "edit_again", "reconnect", "remind_later", "reason", "time", "retry", "open", "confirm", "cancel", "use_video", "keep_video", "missed_now", "missed_next", "missed_skip", "comment_approve", "comment_edit", "comment_skip", "approve_text"]);
export const TelegramButtonSchema = z.object({ label: z.string(), action: TelegramActionSchema, value: z.string().optional() });
export const TelegramMessageSchema = z.object({
  id: z.string(),
  kind: z.enum(["system", "bot", "preview", "me"]),
  at: WallTimeSchema,
  text: z.string(),
  postId: z.string().optional(),
  linkPostId: z.string().optional(),
  link: z.object({ href: z.string(), label: z.string() }).optional(),
  buttons: z.array(TelegramButtonSchema).optional(),
  done: z.object({ tone: z.enum(["ok", "no", "info"]), text: z.string(), at: WallTimeSchema }).optional(),
  undo: z.record(z.string(), z.string()).optional(),
  imageSeed: z.number().int().optional(),
});
/** Linking: a one-time code (10 minutes), the bot's username and the link that opens the chat with the code. */
export const TelegramLinkCodeSchema = z.object({ code: z.string(), expiresAt: WallTimeSchema, bot: z.string(), url: z.string() });
/** Whether the caller's Telegram is linked, and the bot (null = Telegram isn't set up on this server). */
export const TelegramStatusSchema = z.object({ linked: z.boolean(), bot: z.string().nullable() });

export type _TelegramMessageOk = Assignable<TelegramMessage, z.infer<typeof TelegramMessageSchema>>;

/* ---------- B10: analytics ---------- */
const NumbersByPlatform = z.partialRecord(PlatformIdSchema, z.array(z.number()));
export const KpiSchema = z.object({
  key: z.enum(["reach", "engagement_rate", "link_clicks", "followers_gained", "posts_published"]),
  label: z.string(),
  value: z.number(),
  unit: z.enum(["count", "percent", "signed"]),
  delta: z.object({ value: z.number(), unit: z.enum(["percent", "points", "count"]) }),
  up: z.boolean(),
  spark: z.array(z.number()),
});
/** (A9) An insight's explanation in plain words: by the AI from the numbers, or by code. */
export const InsightExplanationSchema = z.object({ text: z.string(), by: z.enum(["ai", "rules"]) });
export const InsightSchema = z.object({ id: z.string().optional(), label: z.enum(["verified", "estimated", "ai"]), title: z.string(), evidence: z.string(), change: z.string(), undone: z.boolean().optional(), explanation: InsightExplanationSchema.nullable().optional(), key: z.string().optional() });
/** (A9) A lesson from the team's edits and rejections, with its evidence (shared/types Lesson). */
export const LessonEvidenceSchema = z.object({ kind: z.enum(["edit", "reject"]), postId: z.string().nullable(), title: z.string(), at: WallTimeSchema, detail: z.string(), before: z.string().optional(), after: z.string().optional() });
export const LessonSchema = z.object({
  id: z.string(),
  area: z.enum(["caption", "topic", "timing", "format", "product", "image", "offer"]),
  text: z.string(),
  evidence: z.array(LessonEvidenceSchema),
  summary: z.string(),
  by: z.enum(["ai", "rules"]),
  undone: z.boolean(),
  createdAt: WallTimeSchema,
  effect: z.object({ kind: z.literal("avoid_hour"), hour: z.number().int().min(0).max(23) }).nullable().optional(),
});
export const LessonUndoInputSchema = z.object({ undone: z.boolean() });
/** (R2) One platform's own insights (aggregates only, from the customer's own browser). */
export const AudienceInsightSchema = z.object({
  platform: PlatformIdSchema,
  readAt: WallTimeSchema,
  periodDays: z.number().int().nullable(),
  reach: z.number().nullable(),
  engaged: z.number().nullable(),
  followers: z.number().nullable(),
  followersChange: z.number().nullable(),
  profileVisits: z.number().nullable(),
  hours: z.array(z.number()).length(24).nullable(),
  days: z.array(z.number()).length(7).nullable(),
  online: z.string().nullable(),
  formats: z.array(z.object({ format: z.string(), share: z.number() })),
  topPosts: z.array(z.object({ url: z.string(), format: z.string(), reach: z.number().nullable(), views: z.number().nullable(), likes: z.number().nullable(), comments: z.number().nullable(), shares: z.number().nullable() })),
  followersTrend: z.array(z.object({ day: z.string(), followers: z.number() })),
  notes: z.array(z.enum(["viewers", "few_followers"])),
});
export const AnalyticsSchema = z.object({
  kpis: z.array(KpiSchema),
  weeks: z.array(z.string()),
  reach: NumbersByPlatform,
  engagement: NumbersByPlatform,
  markers: z.array(z.object({ index: z.number().int(), label: z.string() })),
  byFormat: z.array(z.object({ key: z.string(), value: z.number() })),
  byPillar: z.array(z.object({ key: z.string(), value: z.number() })),
  insights: z.array(InsightSchema),
  lessons: z.array(LessonSchema),
  bestTime: z.partialRecord(PlatformIdSchema, z.array(z.array(z.number()))),
  /** (R2) The business's own insights, read in its own browser. */
  audience: z.array(AudienceInsightSchema).optional(),
});
export const PeriodSchema = z.coerce.number().pipe(z.union([z.literal(7), z.literal(30), z.literal(90)]));
export const PeriodQuerySchema = z.object({ period: PeriodSchema.default(30), platform: z.union([PlatformIdSchema, z.array(PlatformIdSchema)]).optional() });
export const PeriodResultsSchema = z.object({
  period: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  kpis: z.array(KpiSchema),
  points: z.array(z.string()),
  step: z.enum(["week", "day"]),
  reach: NumbersByPlatform,
  engagement: NumbersByPlatform,
  markers: z.array(z.object({ index: z.number().int(), label: z.string() })),
  updatedAt: z.string(),
});
export const FirstWeekSchema = z.object({ day: z.number().int(), published: z.number().int() });
export const WeeklyReportSchema = z.object({ title: z.string(), lines: z.array(z.string()) });
export const InsightUndoInputSchema = z.object({ undone: z.boolean() });

export type _AnalyticsOk = Assignable<Analytics, z.infer<typeof AnalyticsSchema>>;
export type _PeriodResultsOk = Assignable<PeriodResults, z.infer<typeof PeriodResultsSchema>>;

/* ---------- A1: AI usage and jobs ---------- */
const Spend = z.object({ key: z.string(), spentMicros: z.number().int().min(0), capMicros: z.number().int().min(0) });
/** This workspace's AI spend against its caps (US dollars, in micro-dollars), by task this month. */
export const AiUsageSchema = z.object({
  on: z.boolean(),
  month: Spend,
  day: Spend,
  tasks: z.array(z.object({ task: z.string(), calls: z.number().int().min(0), costMicros: z.number().int().min(0) })),
});
export const AiJobSchema = z.object({
  id: z.string(),
  task: z.string(),
  status: z.enum(["queued", "running", "done", "failed"]),
  progress: z.number().int().min(0).max(100),
  result: z.unknown(),
  error: z.string().nullable(),
});
/** What the business's own page suggests for the profile; the owner confirms each one. */
export const WebsiteSuggestionSchema = z.object({
  url: z.string(),
  about: z.string(),
  audience: z.string(),
  special: z.array(z.string()),
  buyers: z.array(z.string()),
  who: z.string().nullable(),
  ages: z.array(z.string()),
  tone: z.string().nullable(),
  categories: z.array(z.string()),
});
export const ReadWebsiteInputSchema = z.object({ url: z.string().trim().min(3).max(500) }).strict();

/* (X1) types for the browser route's routes */
export type BrowserStatus = z.infer<typeof BrowserStatusSchema>;

/* ---------- R1: trend reading (platform trend signals in the customer's own browser) ---------- */
const TrendKindSchema = z.enum(["hashtag", "explore", "competitor"]);
export const TrendPicksSchema = z.object({
  competitors: z.array(z.object({ platform: PlatformIdSchema, handle: z.string().min(1).max(100) }).strict()).max(20),
  hashtags: z.array(z.string().min(1).max(60)).max(30),
});
export const TrendStatusSchema = z.object({
  on: z.boolean(),
  picks: TrendPicksSchema,
  /** Which platforms read which pages (from the registry). */
  platforms: z.object({ hashtag: z.array(PlatformIdSchema), explore: z.array(PlatformIdSchema), competitor: z.array(PlatformIdSchema) }),
  dailyLimit: z.number().int(),
  /** Trend pages read today per platform (the workspace's local day). */
  today: z.array(z.object({ platform: PlatformIdSchema, pages: z.number().int() })),
  lastReadAt: WallTimeSchema.nullable(),
  /** Platforms where reading stopped (a checkpoint, warning, login page or block) until the owner resumes. */
  stops: z.array(z.object({ platform: PlatformIdSchema, code: z.string(), at: WallTimeSchema, message: z.string() })),
  /** Why nothing is being read right now (null: a read is due or running). */
  wait: z.enum(["off", "no_picks", "hours", "open_job", "publish_soon", "offline", "gap", "limit", "stopped", "done"]).nullable(),
  /** A browser with the ContentBee extension is paired to this workspace. */
  browser: z.boolean(),
  /** Targets read in the last week vs all targets. */
  progress: z.object({ read: z.number().int(), total: z.number().int() }),
  /** The latest trend reads. */
  recent: z.array(z.object({ platform: z.string(), kind: TrendKindSchema, target: z.string(), state: z.string(), pages: z.number().int(), items: z.number().int(), at: WallTimeSchema })),
  /** (R2) Reading the business's own insights (same pace, budget and stops as trend reading). */
  insights: z.object({
    on: z.boolean(),
    /** Why nothing is read right now (null: a read is due or running). */
    wait: z.enum(["off", "no_account", "not_in_browser", "done", "open_job", "hours", "publish_soon", "offline", "gap", "limit", "stopped"]).nullable(),
    /** One row per platform that can read its insights and has a connected account. */
    accounts: z.array(z.object({ platform: PlatformIdSchema, name: z.string(), lastReadAt: WallTimeSchema.nullable(), nextReadAt: WallTimeSchema.nullable(), state: z.string().nullable() })),
  }),
  /** (R3) The twice-weekly trend check (its own switch; an extra post only for approval). */
  check: TrendCheckViewSchema,
  /** (R4) The comment helper: reading comments on the own recent posts (same pace, budget and stops). */
  comments: z.object({
    on: z.boolean(),
    wait: z.enum(["off", "no_account", "no_posts", "not_in_browser", "done", "open_job", "hours", "publish_soon", "offline", "gap", "limit", "stopped"]).nullable(),
    /** Comments waiting for a person. */
    open: z.number().int(),
  }),
});
export type TrendStatus = z.infer<typeof TrendStatusSchema>;
export const SaveTrendsInputSchema = z.object({ on: z.boolean().optional(), picks: TrendPicksSchema.optional(), /** (R2) Read the own insights. */ insightsOn: z.boolean().optional(), /** (R3) The twice-weekly trend check. */ checkOn: z.boolean().optional(), /** (R4) The comment helper. */ commentsOn: z.boolean().optional() }).strict();
export const ResumeTrendsInputSchema = z.object({ platform: PlatformIdSchema }).strict();
export const TrendSuggestionSchema = TrendPicksSchema.extend({ by: z.enum(["ai", "rules"]) });
export type BrowserDevice = z.infer<typeof BrowserDeviceSchema>;
export type BrowserCandidate = z.infer<typeof BrowserCandidateSchema>;

/* ---------- (R4) comments on the own posts ---------- */
export const CommentStatusSchema = z.enum(["new", "suggested", "flagged", "approved", "posting", "replied", "failed", "skipped"]);
export const CommentViewSchema = z.object({
  id: z.string(),
  platform: PlatformIdSchema,
  postId: z.string().nullable(),
  postTitle: z.string(),
  postUrl: z.string(),
  author: z.string(),
  text: z.string(),
  at: WallTimeSchema,
  status: CommentStatusSchema,
  /** Why it waits for a person instead of a suggestion. */
  flag: z.enum(["spam", "abuse", "cant_answer"]).nullable(),
  suggestion: z.string().nullable(),
  /** The reply as approved (or edited). */
  reply: z.string().nullable(),
  by: z.enum(["ai", "rules"]).nullable(),
  error: z.string().nullable(),
});
export type CommentView = z.infer<typeof CommentViewSchema>;
export const CommentListSchema = z.object({ on: z.boolean(), comments: z.array(CommentViewSchema) });
export type CommentList = z.infer<typeof CommentListSchema>;
export const ApproveCommentInputSchema = z.object({ text: z.string().min(1).max(600).optional() }).strict();
export const CommentDecisionSchema = z.object({ comment: CommentViewSchema }).strict();
