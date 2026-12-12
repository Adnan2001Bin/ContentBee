/* Zod schemas for the areas that have switched to the real API (B3: auth, session, members, workspace, clients).
   They describe exactly what the mock returns, so the mock parity test and the real API parse with the same schema.
   Types stay the TypeScript types in ../types; a compile-time check below keeps schema and type in step. */
import { z } from "zod";
import { PLATFORM_IDS } from "../platforms/types";
import { MEDIA_KINDS } from "../rules/media";
import type { AuditEvent, ClientWorkspace, MediaAsset, Member, Notification, OnboardingDraft, Plan, Product, Workspace } from "../types";

export const RoleSchema = z.enum(["owner", "editor", "approver", "viewer"]);
export const InviteRoleSchema = z.enum(["editor", "approver", "viewer"]);
export const PublishModeSchema = z.enum(["approval", "autopilot"]);
export const PlatformIdSchema = z.enum(PLATFORM_IDS);
/** "YYYY-MM-DDTHH:mm" in the workspace time zone. */
export const WallTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "a wall time like 2026-04-06T20:00");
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
  workspace: z.object({ id: z.string(), name: z.string(), status: z.enum(["setup", "active", "deletion_pending"]) }),
  workspaces: z.array(z.object({ id: z.string(), name: z.string(), role: RoleSchema, status: z.enum(["setup", "active", "deletion_pending"]) })),
});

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
export const ImageRefSchema = z.object({ id: z.string(), src: z.string().nullable(), name: z.string(), thumb: z.string().optional() });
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
export const MediaFileQuerySchema = z.object({ w: z.uuid().optional(), v: z.enum(["thumb"]).optional() }).strict();

/* =====================================================================================
   B4: business brain (products), settings, notifications, audit, regions, onboarding, public plans
   ===================================================================================== */

export const ProductSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  price: z.number(),
  sizes: z.string(),
  stock: z.number().int(),
  color: z.string(),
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
});

const ProductFields = z.object({
  name: z.string().max(200),
  category: z.string().max(80),
  price: z.number().finite(),
  sizes: z.string().max(200),
  stock: z.number().int().min(0).max(1_000_000),
  color: z.string().max(20),
  shape: z.string().max(40),
  tags: z.array(z.string().max(60)).max(30),
  confirmedTags: z.array(z.string().max(60)).max(30),
  names: z.record(z.string().max(12), z.string().max(200)),
  promote: z.boolean(),
  description: z.string().max(4000),
  url: z.string().max(500),
  sku: z.string().max(80),
  priceKnown: z.boolean(),
  /** The product's photos as media ids, in order (first = main). Upload them first (media.upload). */
  images: z.array(z.uuid()).max(MAX_PRODUCT_IMAGES),
});
/** A new product. Photos upload as media first; here they are only ids. */
export const ProductInputSchema = ProductFields.partial({ confirmedTags: true, names: true, promote: true, description: true, url: true, sku: true, priceKnown: true, images: true }).strict();
export const ProductPatchSchema = ProductFields.partial().strict();
export const AnalysePhotoInputSchema = z.object({ n: z.number().int().min(0).max(1000).default(0), mediaId: z.uuid().optional() }).strict();
export const PhotoSuggestionSchema = z.object({ name: z.string(), category: z.string(), sizes: z.string(), color: z.string(), shape: z.string(), tags: z.array(z.string()) }).loose();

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
  kind: z.enum(["approval_waiting", "publishing", "token_expiring", "publish_failed", "published"]),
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
  images: z.number().int(),
  video: z.number().int(),
  workspaces: z.number().int(),
  seats: z.number().int(),
  popular: z.boolean().optional(),
  features: z.array(z.string()),
});
/** The public pricing page: plans and the billing currency (ContentBee's own prices, never the shop's currency). */
export const PlansOutSchema = z.object({
  plans: z.array(PlanSchema),
  billing: z.object({ currency: z.string(), locale: z.string(), taxNote: z.string(), localNote: z.string() }),
});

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
  })
  .loose();
const StarterProductSchema = z.object({ id: z.string(), name: z.string(), category: z.string(), price: z.number(), detail: z.string(), color: z.string(), shape: z.string(), tags: z.array(z.string()) });
export const StarterSchema = z
  .object({
    id: z.string(),
    label: z.string(),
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
export const ToneSamplesQuerySchema = z.object({ starter: z.string().max(60), country: z.string().max(80) }).strict();
export const ToneSampleSchema = z.object({ key: z.string(), samples: Captions });
export const AnalysePhotosInputSchema = z
  .object({
    starterId: z.string().max(60),
    /** Absent: "read" the example photos of the business type. Present: the uploaded photos, grouped by product. */
    groups: z.array(z.object({ key: z.string().max(80), color: z.string().max(20).nullable() }).strict()).max(50).optional(),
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
