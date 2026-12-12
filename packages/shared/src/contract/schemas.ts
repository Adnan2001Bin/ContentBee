/* Zod schemas for the areas that have switched to the real API (B3: auth, session, members, workspace, clients).
   They describe exactly what the mock returns, so the mock parity test and the real API parse with the same schema.
   Types stay the TypeScript types in ../types; a compile-time check below keeps schema and type in step. */
import { z } from "zod";
import { PLATFORM_IDS } from "../platforms/types";
import type { ClientWorkspace, Member, Workspace } from "../types";

export const RoleSchema = z.enum(["owner", "editor", "approver", "viewer"]);
export const InviteRoleSchema = z.enum(["editor", "approver", "viewer"]);
export const PublishModeSchema = z.enum(["approval", "autopilot"]);
export const PlatformIdSchema = z.enum(PLATFORM_IDS);
/** "YYYY-MM-DDTHH:mm" in the workspace time zone. */
export const WallTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "a wall time like 2026-04-06T20:00");
const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));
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
