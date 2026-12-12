/* The route table (specs/backend/api.md §2). Each area is added in the chunk that switches it to the real API.
   B3: auth (Better Auth's own endpoints, listed so the client and the tests know them), session, invites, members,
   workspace (core) and clients. */
import { z } from "zod";
import { defineRoute, type RouteDef } from "./define";
import {
  AcceptInviteInputSchema,
  AnalysePhotoInputSchema,
  AnalysePhotosInputSchema,
  AuditEventSchema,
  AuditQuerySchema,
  DeleteWorkspaceInputSchema,
  DeleteWorkspaceOutSchema,
  ExportSchema,
  FinishOutSchema,
  NotificationSchema,
  OnboardingDraftSchema,
  OnboardingOutSchema,
  PhotoSuggestionSchema,
  PlanItemSchema,
  PlansOutSchema,
  ProductInputSchema,
  ProductPatchSchema,
  ProductSchema,
  QuietHoursSchema,
  RegionSchema,
  SavedOutSchema,
  SetCountryInputSchema,
  SetNotifyInputSchema,
  SettingsSchema,
  ToneSampleSchema,
  ToneSamplesQuerySchema,
  ClientCreateInputSchema,
  ClientWorkspaceSchema,
  ClientsOverviewSchema,
  EmailOutSchema,
  IdOutSchema,
  InviteInputSchema,
  MemberSchema,
  PauseInputSchema,
  SessionSchema,
  SetModeInputSchema,
  SetRoleInputSchema,
  SetRoleOutSchema,
  WorkspacePatchSchema,
  WorkspaceSchema,
  MediaAssetSchema,
  MediaFileQuerySchema,
  MediaListQuerySchema,
  StartUploadInputSchema,
  StartUploadOutSchema,
} from "./schemas";

/** Emails sent on someone's behalf (invites, resends): security.md §5. */
const EMAIL_LIMIT = { max: 5, window: "1 hour" } as const;

/* ---------- auth: served by Better Auth under /v1/auth (the API wraps it with rate limits, password rules and our error shape) ---------- */
const AuthUser = z.object({ user: z.object({ id: z.string(), name: z.string(), email: z.string() }).loose() }).loose();
const Ok = z.object({ status: z.boolean() }).loose();

export const authRoutes = [
  defineRoute({
    id: "auth.logIn", area: "auth", method: "POST", path: "/v1/auth/sign-in/email", access: "public", external: "better-auth",
    in: z.object({ email: z.string(), password: z.string() }), out: AuthUser, errors: ["invalid", "rate_limited"],
  }),
  defineRoute({
    id: "auth.signUp", area: "auth", method: "POST", path: "/v1/auth/sign-up/email", access: "public", external: "better-auth",
    in: z.object({ name: z.string(), email: z.string(), password: z.string(), timezone: z.string().optional(), locale: z.string().optional(), invite: z.string().optional() }),
    out: AuthUser, errors: ["invalid", "conflict", "rate_limited"],
  }),
  defineRoute({
    id: "auth.sendLink", area: "auth", method: "POST", path: "/v1/auth/request-password-reset", access: "public", external: "better-auth",
    in: z.object({ email: z.string(), redirectTo: z.string().optional() }), out: Ok, errors: ["rate_limited"],
  }),
  defineRoute({
    id: "auth.resetPassword", area: "auth", method: "POST", path: "/v1/auth/reset-password", access: "public", external: "better-auth",
    in: z.object({ newPassword: z.string(), token: z.string() }), out: Ok, errors: ["invalid", "rate_limited"],
  }),
  defineRoute({
    id: "auth.logOut", area: "auth", method: "POST", path: "/v1/auth/sign-out", access: "public", external: "better-auth",
    out: z.object({ success: z.boolean() }).loose(), errors: [],
  }),
] as const;

/* ---------- account level: signed in, no workspace needed ---------- */
export const sessionRoutes = [
  defineRoute({ id: "session.me", area: "session", method: "GET", path: "/v1/session", access: "member", scope: "account", out: SessionSchema, errors: ["unauthenticated"] }),
  defineRoute({
    id: "invites.accept", area: "invites", method: "POST", path: "/v1/invites/accept", access: "member", scope: "account",
    in: AcceptInviteInputSchema, out: z.object({ workspaceId: z.string(), member: MemberSchema }), errors: ["unauthenticated", "not_found", "conflict"],
  }),
  defineRoute({ id: "clients.list", area: "clients", method: "GET", path: "/v1/clients", access: "member", scope: "account", out: z.array(ClientWorkspaceSchema), errors: ["unauthenticated"] }),
] as const;

/* ---------- workspace level: X-Workspace + a role ---------- */
export const memberRoutes = [
  defineRoute({ id: "members.list", area: "members", method: "GET", path: "/v1/members", access: "member", out: z.array(MemberSchema), errors: ["unauthenticated", "permission_denied"] }),
  defineRoute({
    id: "members.invite", limit: EMAIL_LIMIT, area: "members", method: "POST", path: "/v1/members/invites", access: "manage",
    in: InviteInputSchema, out: MemberSchema, errors: ["unauthenticated", "permission_denied", "invalid", "conflict", "plan_limit", "rate_limited"],
  }),
  defineRoute({ id: "members.resend", limit: EMAIL_LIMIT, area: "members", method: "POST", path: "/v1/members/:id/resend", access: "manage", out: EmailOutSchema, errors: ["unauthenticated", "permission_denied", "not_found", "conflict", "rate_limited"] }),
  defineRoute({ id: "members.setRole", area: "members", method: "PATCH", path: "/v1/members/:id", access: "manage", in: SetRoleInputSchema, out: SetRoleOutSchema, errors: ["unauthenticated", "permission_denied", "not_found", "invalid"] }),
  defineRoute({ id: "members.remove", area: "members", method: "DELETE", path: "/v1/members/:id", access: "manage", out: MemberSchema, errors: ["unauthenticated", "permission_denied", "not_found", "invalid"] }),
  defineRoute({ id: "members.transferOwnership", area: "members", method: "POST", path: "/v1/members/:id/transfer-ownership", access: "manage", out: MemberSchema, errors: ["unauthenticated", "permission_denied", "not_found", "invalid"] }),
  /** Unlinks Telegram (linking is by a code from the bot, B9). The owner, or the member themself. */
  defineRoute({ id: "members.setTelegram", area: "members", method: "DELETE", path: "/v1/members/:id/telegram", access: "member", out: MemberSchema, errors: ["unauthenticated", "permission_denied", "not_found"] }),
] as const;

export const workspaceRoutes = [
  defineRoute({ id: "workspace.get", area: "workspace", method: "GET", path: "/v1/workspace", access: "member", out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied"] }),
  defineRoute({ id: "workspace.update", area: "workspace", method: "PATCH", path: "/v1/workspace", access: "manage", in: WorkspacePatchSchema, out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied", "invalid"] }),
  defineRoute({ id: "workspace.setMode", area: "workspace", method: "PUT", path: "/v1/workspace/modes/:platform", access: "publish", in: SetModeInputSchema, out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied", "invalid"] }),
  defineRoute({ id: "workspace.pause", area: "workspace", method: "POST", path: "/v1/workspace/pause", access: "publish", in: PauseInputSchema, out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied", "invalid"] }),
  defineRoute({ id: "workspace.resume", area: "workspace", method: "DELETE", path: "/v1/workspace/pause", access: "publish", out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied"] }),
] as const;

export const clientRoutes = [
  defineRoute({ id: "clients.overview", area: "clients", method: "GET", path: "/v1/clients/overview", access: "member", out: ClientsOverviewSchema, errors: ["unauthenticated", "permission_denied"] }),
  defineRoute({ id: "clients.create", area: "clients", method: "POST", path: "/v1/clients", access: "manage", in: ClientCreateInputSchema, out: WorkspaceSchema, errors: ["unauthenticated", "permission_denied", "invalid", "plan_limit"] }),
] as const;

export const b3Routes: readonly RouteDef[] = [...authRoutes, ...sessionRoutes, ...memberRoutes, ...workspaceRoutes, ...clientRoutes];

/* =====================================================================================
   B4: business brain, settings, notifications, audit, regions, onboarding, public plans
   ===================================================================================== */
const U = ["unauthenticated", "permission_denied"] as const;

export const productRoutes = [
  defineRoute({ id: "products.list", area: "products", method: "GET", path: "/v1/products", access: "member", out: z.array(ProductSchema), errors: [...U] }),
  defineRoute({ id: "products.get", area: "products", method: "GET", path: "/v1/products/:id", access: "member", out: ProductSchema, errors: [...U, "not_found"] }),
  defineRoute({ id: "products.create", area: "products", method: "POST", path: "/v1/products", access: "edit", in: ProductInputSchema, out: ProductSchema, errors: [...U, "invalid"] }),
  defineRoute({ id: "products.update", area: "products", method: "PATCH", path: "/v1/products/:id", access: "edit", in: ProductPatchSchema, out: ProductSchema, errors: [...U, "not_found", "invalid"] }),
  defineRoute({ id: "products.remove", area: "products", method: "DELETE", path: "/v1/products/:id", access: "edit", out: IdOutSchema, errors: [...U, "not_found"] }),
  defineRoute({ id: "products.restore", area: "products", method: "POST", path: "/v1/products/:id/restore", access: "edit", out: ProductSchema, errors: [...U, "not_found"] }),
  /** AI stand-in until Phase 4: never returns a price or stock. */
  defineRoute({ id: "products.analysePhoto", area: "products", method: "POST", path: "/v1/products/analyse-photo", access: "edit", in: AnalysePhotoInputSchema, out: PhotoSuggestionSchema, errors: [...U, "invalid"] }),
] as const;

export const settingsRoutes = [
  defineRoute({ id: "settings.get", area: "settings", method: "GET", path: "/v1/settings", access: "member", out: SettingsSchema, errors: [...U] }),
  /** The country: currency, time zone and formats follow it (market packs). Posts keep their instants. */
  defineRoute({ id: "settings.setCountry", area: "settings", method: "PUT", path: "/v1/workspace/region", access: "manage", in: SetCountryInputSchema, out: WorkspaceSchema, errors: [...U, "invalid"] }),
  defineRoute({ id: "settings.setNotify", area: "settings", method: "PUT", path: "/v1/settings/notify", access: "member", in: SetNotifyInputSchema, out: SettingsSchema.shape.notify, errors: [...U, "invalid"] }),
  defineRoute({ id: "settings.setQuietHours", area: "settings", method: "PUT", path: "/v1/settings/quiet-hours", access: "member", in: QuietHoursSchema, out: QuietHoursSchema, errors: [...U, "invalid"] }),
  /** Everything in this workspace as one JSON file (B12 replaces it with an emailed ZIP built by a job). */
  defineRoute({ id: "settings.exportAll", area: "settings", method: "POST", path: "/v1/settings/export", access: "manage", out: ExportSchema, errors: [...U] }),
  /** Marks the workspace for deletion (14-day grace); its members lose access at once. B12 adds the hard delete. */
  defineRoute({ id: "settings.deleteWorkspace", area: "settings", method: "POST", path: "/v1/settings/delete-workspace", access: "manage", in: DeleteWorkspaceInputSchema, out: DeleteWorkspaceOutSchema, errors: [...U, "invalid", "conflict"] }),
] as const;

export const activityRoutes = [
  defineRoute({ id: "notifications.list", area: "notifications", method: "GET", path: "/v1/notifications", access: "member", out: z.array(NotificationSchema), errors: [...U] }),
  defineRoute({ id: "notifications.markAllRead", area: "notifications", method: "POST", path: "/v1/notifications/read-all", access: "member", out: z.array(NotificationSchema), errors: [...U] }),
  defineRoute({ id: "audit.list", area: "audit", method: "GET", path: "/v1/audit", access: "member", in: AuditQuerySchema, out: z.array(AuditEventSchema), errors: [...U, "invalid"] }),
] as const;

export const publicRoutes = [
  defineRoute({ id: "regions.list", area: "regions", method: "GET", path: "/v1/regions", access: "public", out: z.array(RegionSchema), errors: [] }),
  defineRoute({ id: "plans.list", area: "plans", method: "GET", path: "/v1/public/plans", access: "public", out: PlansOutSchema, errors: [] }),
] as const;

export const onboardingRoutes = [
  defineRoute({ id: "onboarding.get", area: "onboarding", method: "GET", path: "/v1/onboarding", access: "member", out: OnboardingOutSchema, errors: [...U] }),
  defineRoute({ id: "onboarding.toneSamples", area: "onboarding", method: "GET", path: "/v1/onboarding/tone-samples", access: "member", in: ToneSamplesQuerySchema, out: z.array(ToneSampleSchema), errors: [...U, "invalid"] }),
  /** AI stand-in: reads the photos of a business type (no groups) or the uploaded ones (groups). Never a price. */
  defineRoute({ id: "onboarding.analysePhotos", area: "onboarding", method: "POST", path: "/v1/onboarding/analyse-photos", access: "edit", in: AnalysePhotosInputSchema, out: z.array(z.record(z.string(), z.unknown())), errors: [...U, "invalid"] }),
  /** The whole draft, last write wins (autosave and "save and finish later"). */
  defineRoute({ id: "onboarding.saveDraft", area: "onboarding", method: "PUT", path: "/v1/onboarding/draft", access: "edit", in: OnboardingDraftSchema, out: SavedOutSchema, errors: [...U, "invalid"] }),
  defineRoute({ id: "onboarding.firstPlan", area: "onboarding", method: "POST", path: "/v1/onboarding/first-plan", access: "edit", in: OnboardingDraftSchema, out: z.array(PlanItemSchema), errors: [...U, "invalid"] }),
  /** One transaction: workspace fields, region, languages, brand kit, products, posting modes; the workspace becomes active. */
  defineRoute({ id: "onboarding.finish", area: "onboarding", method: "POST", path: "/v1/onboarding/finish", access: "manage", in: OnboardingDraftSchema, out: FinishOutSchema, errors: [...U, "invalid"] }),
] as const;

export const b4Routes: readonly RouteDef[] = [...productRoutes, ...settingsRoutes, ...activityRoutes, ...publicRoutes, ...onboardingRoutes];

/* =====================================================================================
   B5: media. The browser PUTs the bytes straight to storage with a presigned URL; the API never takes file bodies.
   ===================================================================================== */
export const mediaRoutes = [
  /** Step 1: a presigned PUT for one file (type and size checked first; the Content-Type is signed). */
  defineRoute({
    id: "media.start", area: "media", method: "POST", path: "/v1/media/uploads", access: "edit", limit: { max: 120, window: "1 hour" },
    in: StartUploadInputSchema, out: StartUploadOutSchema, errors: [...U, "invalid", "rate_limited"],
  }),
  /** Step 2: after the PUT. Reads the type from the bytes, checks the size, scans, re-encodes images; ready or `invalid`. */
  defineRoute({ id: "media.complete", area: "media", method: "POST", path: "/v1/media/:id/complete", access: "edit", out: MediaAssetSchema, errors: [...U, "not_found", "invalid"] }),
  defineRoute({ id: "media.get", area: "media", method: "GET", path: "/v1/media/:id", access: "member", out: MediaAssetSchema, errors: [...U, "not_found"] }),
  /** The studio's library: ready files, newest first. */
  defineRoute({ id: "media.list", area: "media", method: "GET", path: "/v1/media", access: "member", in: MediaListQuerySchema, out: z.array(MediaAssetSchema), errors: [...U, "invalid"] }),
  defineRoute({ id: "media.remove", area: "media", method: "DELETE", path: "/v1/media/:id", access: "edit", out: IdOutSchema, errors: [...U, "not_found"] }),
  /** A stable address for <img>: redirects to a short-lived signed URL. The workspace comes from `?w=`. */
  defineRoute({ id: "media.file", area: "media", method: "GET", path: "/v1/media/:id/file", access: "member", workspaceFrom: "query", redirect: true, in: MediaFileQuerySchema, out: z.unknown(), errors: [...U, "not_found"] }),
  /** Temporary public link for platforms that pull media (architecture §15): redirects while it lasts, then not_found. */
  defineRoute({ id: "media.publicFile", area: "media", method: "GET", path: "/v1/public/media/:token", access: "public", redirect: true, out: z.unknown(), errors: ["not_found"] }),
] as const;

export const b5Routes: readonly RouteDef[] = [...mediaRoutes];

export { IdOutSchema };
