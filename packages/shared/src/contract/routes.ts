/* The route table (specs/backend/api.md §2). Each area is added in the chunk that switches it to the real API.
   B3: auth (Better Auth's own endpoints, listed so the client and the tests know them), session, invites, members,
   workspace (core) and clients. */
import { z } from "zod";
import { defineRoute, type RouteDef } from "./define";
import {
  AnnouncementSchema,
  ApproveCommentInputSchema,
  CommentDecisionSchema,
  CommentListSchema,
  BrowserStatusSchema,
  SetRouteInputSchema,
  PairCodeOutSchema,
  PauseBrowserInputSchema,
  ResumeTrendsInputSchema,
  SaveTrendsInputSchema,
  TrendStatusSchema,
  TrendSuggestionSchema,
  PlatformNoticeInputSchema,
  ScanInputSchema,
  ScanOutSchema,
  LinkBrowserAccountInputSchema,
  AcceptInviteInputSchema,
  CutoutChoiceInputSchema,
  PhotoCutoutSchema,
  AnalyticsSchema,
  FirstWeekSchema,
  InsightSchema,
  InsightUndoInputSchema,
  LessonSchema,
  LessonUndoInputSchema,
  PeriodQuerySchema,
  PeriodResultsSchema,
  WeeklyReportSchema,
  AddAccountInputSchema,
  AddAccountOutSchema,
  CompleteConnectInputSchema,
  ConnectInputSchema,
  ConnectOutSchema,
  OAuthCandidateSchema,
  PublishJobSchema,
  PublishNowOutSchema,
  TelegramLinkCodeSchema,
  TelegramMessageSchema,
  TelegramStatusSchema,
  RetryInputSchema,
  ConfirmPostedInputSchema,
  MissedChoiceInputSchema,
  SocialAccountSchema,
  AnalysePhotoInputSchema,
  AnalysePhotosInputSchema,
  AiJobSchema,
  AiUsageSchema,
  ReadWebsiteInputSchema,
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
  PublicSettingsSchema,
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
  ApproveInputSchema, ApproveWithoutMediaInputSchema,
  ApproveManyInputSchema,
  ApproveManyOutSchema,
  AutomationPatchSchema,
  AutomationRulesSchema,
  CampaignCreateInputSchema,
  CampaignInputSchema,
  CampaignPatchSchema,
  CampaignSchema,
  ClockSchema,
  ContentItemSchema,
  CreatePostInputSchema,
  GenerateWeekInputSchema,
  PostCountsSchema,
  PostDraftSchema,
  PostFilterQuerySchema,
  QualityCheckSchema,
  RejectInputSchema,
  RemovePostOutSchema,
  RescheduleInputSchema,
  ResearchReportSchema,
  RewriteInputSchema,
  RewriteResultSchema,
  ToggleIdeaInputSchema,
  VideoMakeInputSchema,
  VideoRenderInputSchema,
  VideoPatchSchema,
  VideoProjectSchema,
  UseOptionInputSchema,
  GenerateInputSchema,
  BillingViewSchema,
  BillingEmailInputSchema,
  DevAdvanceInputSchema,
  DevPostsInputSchema,
  ChangePlanInputSchema,
  ChangePlanOutSchema,
  CheckoutInputSchema,
  FakePayInputSchema,
  FakePayOutSchema,
  FakeSessionSchema,
  TopupInputSchema,
  TopupOutSchema,
  UrlOutSchema,
  GoogleStartInputSchema,
  AuthOptionsSchema,
  LoginsSchema,
} from "./schemas";

/** Emails sent on someone's behalf (invites, resends): security.md §5. */
const EMAIL_LIMIT = { max: 5, window: "1 hour" } as const;

/* ---------- auth: served by Better Auth under /v1/auth (the API wraps it with rate limits, password rules and our error shape) ---------- */
const AuthUser = z.object({ user: z.object({ id: z.string(), name: z.string(), email: z.string() }).loose() }).loose();
/** (AD1) A person with two-step login on (staff) gets this instead of a session: the code step comes next. */
export const TwoFactorChallengeSchema = z.object({ twoFactorRedirect: z.literal(true), twoFactorMethods: z.array(z.string()) }).loose();
const Ok = z.object({ status: z.boolean() }).loose();

export const authRoutes = [
  defineRoute({
    id: "auth.logIn", area: "auth", method: "POST", path: "/v1/auth/sign-in/email", access: "public", external: "better-auth",
    in: z.object({ email: z.string(), password: z.string() }), out: z.union([TwoFactorChallengeSchema, AuthUser]), errors: ["invalid", "permission_denied", "rate_limited"],
  }),
  /* (AD1) The sign-in code step for people with two-step login on (staff): a 6-digit code from the authenticator app,
     or one of the backup codes. Our wrapper forwards to Better Auth's two-factor plugin (never "trust this device"). */
  defineRoute({
    id: "auth.verifyTwoFactor", area: "auth", method: "POST", path: "/v1/auth/two-factor/verify-totp", access: "public", external: "better-auth",
    in: z.object({ code: z.string() }), out: AuthUser, errors: ["invalid", "unauthenticated", "permission_denied", "rate_limited"],
  }),
  defineRoute({
    id: "auth.verifyBackupCode", area: "auth", method: "POST", path: "/v1/auth/two-factor/verify-backup-code", access: "public", external: "better-auth",
    in: z.object({ code: z.string() }), out: AuthUser, errors: ["invalid", "unauthenticated", "permission_denied", "rate_limited"],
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
  /* (G1) Google sign-in: our wrapper builds Better Auth's social sign-in (provider google, the return pages, the region
     hints, plan and invite kept in the OAuth state) and answers Google's authorization URL; the browser goes there. */
  defineRoute({
    id: "auth.google", area: "auth", method: "POST", path: "/v1/auth/sign-in/social", access: "public", external: "better-auth",
    in: GoogleStartInputSchema, out: z.object({ url: z.string() }).loose(), errors: ["not_found", "invalid", "rate_limited"],
  }),
  /** (G1) Which ways to sign in exist (the login page hides "Continue with Google" when it is off). */
  defineRoute({ id: "auth.options", area: "auth", method: "GET", path: "/v1/auth/options", access: "public", external: "better-auth", out: AuthOptionsSchema, errors: [] }),
  /** (G1) The signed-in person's ways to log in (Settings → Your login). */
  defineRoute({ id: "auth.logins", area: "auth", method: "GET", path: "/v1/auth/logins", access: "member", scope: "account", external: "better-auth", out: LoginsSchema, errors: ["unauthenticated"] }),
  /** (G1) Removes Google from the person's logins; refused while it is the only way to log in. */
  defineRoute({ id: "auth.unlinkGoogle", area: "auth", method: "POST", path: "/v1/auth/unlink-google", access: "member", scope: "account", external: "better-auth", out: LoginsSchema, errors: ["unauthenticated", "invalid", "not_found"] }),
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
  /** Reads a product photo (A1: the AI with `mediaId`, else the stand-in). Never a price, stock, sizes or SKU. */
  defineRoute({ id: "products.analysePhoto", area: "products", method: "POST", path: "/v1/products/analyse-photo", access: "edit", in: AnalysePhotoInputSchema, out: PhotoSuggestionSchema, errors: [...U, "invalid", "not_found", "plan_limit", "network"], limit: { max: 120, window: "1 hour" } }),
  /** (A7 browser test) A product photo's cut-out for "Is this only your product?": the kept one, or made now (one
   *  metered background-removal call, then kept). Never changes the photo. */
  defineRoute({ id: "products.photoCutout", area: "products", method: "POST", path: "/v1/products/photos/:mediaId/cutout", access: "edit", out: PhotoCutoutSchema, errors: [...U, "not_found", "invalid"], limit: { max: 30, window: "1 hour" } }),
  /** (A7 browser test) The owner's choice for a photo's images: "cutout", "framed" or null (the edge check decides). */
  defineRoute({ id: "products.setCutoutChoice", area: "products", method: "PUT", path: "/v1/products/photos/:mediaId/cutout-choice", access: "edit", in: CutoutChoiceInputSchema, out: PhotoCutoutSchema, errors: [...U, "not_found", "invalid"] }),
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
  defineRoute({ id: "onboarding.analysePhotos", area: "onboarding", method: "POST", path: "/v1/onboarding/analyse-photos", access: "edit", in: AnalysePhotosInputSchema, out: z.array(z.record(z.string(), z.unknown())), errors: [...U, "invalid", "plan_limit", "network"] }),
  /** (A1) Reads the business's own web page (an AI job): 202 with the job; the result is profile suggestions the owner
   *  confirms. Without AI, the job is already done with empty suggestions. */
  defineRoute({ id: "onboarding.readWebsite", area: "onboarding", method: "POST", path: "/v1/onboarding/read-website", access: "edit", accepted: true, in: ReadWebsiteInputSchema, out: AiJobSchema, errors: [...U, "invalid", "plan_limit", "rate_limited"], limit: { max: 20, window: "1 hour" } }),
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

/* =====================================================================================
   B6: the clock, posts (planning, studio, approvals), campaigns, research, automation, video.
   Posts follow one state machine (shared/rules/posts.ts); AI work is served by the stand-ins until Phase 4.
   ===================================================================================== */
const POST_GONE = [...U, "not_found"] as const;

export const clockRoutes = [
  /** Server time in the workspace's zone (pinned in dev and e2e). */
  defineRoute({ id: "clock.now", area: "clock", method: "GET", path: "/v1/clock", access: "member", out: ClockSchema, errors: [...U] }),
] as const;

export const postRoutes = [
  defineRoute({ id: "posts.list", area: "posts", method: "GET", path: "/v1/posts", access: "member", in: PostFilterQuerySchema, out: z.array(ContentItemSchema), errors: [...U, "invalid"] }),
  /** Sidebar badges. */
  defineRoute({ id: "posts.counts", area: "posts", method: "GET", path: "/v1/posts/counts", access: "member", out: PostCountsSchema, errors: [...U] }),
  defineRoute({ id: "posts.get", area: "posts", method: "GET", path: "/v1/posts/:id", access: "member", out: ContentItemSchema, errors: [...POST_GONE] }),
  /** The latest quality run (recomputed when the post changed since). */
  defineRoute({ id: "posts.qualityChecks", area: "posts", method: "GET", path: "/v1/posts/:id/quality", access: "member", out: z.array(QualityCheckSchema), errors: [...POST_GONE] }),
  /** A new post from the studio's start screen. `Idempotency-Key` returns the first post for a repeated key. */
  defineRoute({ id: "posts.create", area: "posts", method: "POST", path: "/v1/posts", access: "edit", in: CreatePostInputSchema, out: ContentItemSchema, errors: [...U, "invalid"] }),
  /** Saves the studio draft. `If-Match: <version>`: a stale version answers conflict. */
  defineRoute({ id: "posts.save", area: "posts", method: "PUT", path: "/v1/posts/:id", access: "edit", in: PostDraftSchema, out: ContentItemSchema, errors: [...POST_GONE, "invalid", "conflict"] }),
  /** Saves, runs the shared quality gate, then review (or Autopilot schedules it). */
  defineRoute({ id: "posts.submit", area: "posts", method: "POST", path: "/v1/posts/:id/submit", access: "edit", in: PostDraftSchema, out: ContentItemSchema, errors: [...POST_GONE, "invalid", "conflict"] }),
  defineRoute({ id: "posts.approve", area: "posts", method: "POST", path: "/v1/posts/:id/approve", access: "approve", in: ApproveInputSchema, out: ContentItemSchema, errors: [...POST_GONE, "invalid", "conflict"] }),
  // (I1) a post that needs a photo, approved without one: a text post on the platforms that take one (the rest skipped)
  defineRoute({ id: "posts.approveWithoutMedia", area: "posts", method: "POST", path: "/v1/posts/:id/approve-without-media", access: "approve", in: ApproveWithoutMediaInputSchema, out: ContentItemSchema, errors: [...POST_GONE, "invalid", "conflict"], limit: { max: 30, window: "1 minute" } }),
  defineRoute({ id: "posts.reject", area: "posts", method: "POST", path: "/v1/posts/:id/reject", access: "approve", in: RejectInputSchema, out: ContentItemSchema, errors: [...POST_GONE, "conflict"] }),
  /** Approves what can be and skips the rest (by title), never failing the batch. */
  defineRoute({ id: "posts.approveMany", area: "posts", method: "POST", path: "/v1/posts/approve-many", access: "approve", in: ApproveManyInputSchema, out: ApproveManyOutSchema, errors: [...U, "invalid"] }),
  /** Undo of an approval while it hasn't started publishing. */
  defineRoute({ id: "posts.unapprove", area: "posts", method: "POST", path: "/v1/posts/:id/unapprove", access: "approve", out: ContentItemSchema, errors: [...POST_GONE, "conflict"] }),
  defineRoute({ id: "posts.reschedule", area: "posts", method: "POST", path: "/v1/posts/:id/reschedule", access: "edit", in: RescheduleInputSchema, out: ContentItemSchema, errors: [...POST_GONE, "invalid", "conflict"] }),
  /** Soft delete (Undo puts it back). */
  defineRoute({ id: "posts.remove", area: "posts", method: "DELETE", path: "/v1/posts/:id", access: "edit", out: RemovePostOutSchema, errors: [...POST_GONE, "conflict"] }),
  defineRoute({ id: "posts.restore", area: "posts", method: "POST", path: "/v1/posts/:id/restore", access: "edit", out: ContentItemSchema, errors: [...POST_GONE] }),
  /** Idea posts for the week holding `date` (planner stand-in). */
  /** (A5) The strategy agent plans the week as an AI job (202 + the job; its result holds the new posts' ids, who
   *  planned them and why the rule planner stood in). AI off: the rule planner's plan as an already finished job. */
  defineRoute({ id: "posts.generateWeek", area: "posts", method: "POST", path: "/v1/posts/generate-week", access: "edit", in: GenerateWeekInputSchema, accepted: true, out: AiJobSchema, errors: [...U, "invalid", "plan_limit", "rate_limited"], limit: { max: 6, window: "1 minute" } }),
  /** AI rewrite chips and Translate (A2: the text engine; the rule-based stand-in when the AI is off, over budget or
   *  down). Synchronous, 20 s at most. */
  defineRoute({ id: "posts.rewrite", area: "posts", method: "POST", path: "/v1/posts/rewrite", access: "edit", in: RewriteInputSchema, out: RewriteResultSchema, errors: [...U, "invalid", "not_found"] }),
  /** (A2) "Write it": the text engine writes the post's captions per platform version and caption language (3 options
   *  each, the best pre-selected) as a job (202 + `ai.job`); the simple version when the AI can't. */
  defineRoute({ id: "posts.generate", area: "posts", method: "POST", path: "/v1/posts/:id/generate", access: "edit", accepted: true, in: GenerateInputSchema, out: AiJobSchema, errors: [...POST_GONE, "invalid", "conflict", "plan_limit", "rate_limited"], limit: { max: 30, window: "1 minute" } }),
  /** (A2) Puts one of the AI's caption options in a platform version's caption (approvals; the editor saves it). */
  defineRoute({ id: "posts.useOption", area: "posts", method: "POST", path: "/v1/posts/:id/use-option", access: "edit", in: UseOptionInputSchema, out: ContentItemSchema, errors: [...POST_GONE, "invalid", "conflict"] }),
  /** (A3) Runs the quality gate on the saved post now: the rules, the fact rules and the AI reviewer (code's checks only
   *  when the AI is off, over budget or down). Stores the run and answers the post with its score and review. 20 s at most. */
  defineRoute({ id: "posts.review", area: "posts", method: "POST", path: "/v1/posts/:id/review", access: "edit", out: ContentItemSchema, errors: [...POST_GONE, "conflict", "rate_limited"], limit: { max: 30, window: "1 minute" } }),
  /** A new AI background (stand-in: the next one); the product itself never changes. */
  // (A7) The image engine runs as a job (202): the real client follows it, then reads the post (the mock answers at once).
  defineRoute({ id: "posts.newImage", area: "posts", method: "POST", path: "/v1/posts/:id/new-image", access: "edit", accepted: true, out: AiJobSchema, errors: [...POST_GONE, "invalid", "conflict", "plan_limit", "rate_limited"], limit: { max: 20, window: "1 minute" } }),
  // (A7.5 browser test) the post's current design made again (same look, set, presentation) with the product's current
  // name and price; the image it replaces is kept one level back
  defineRoute({ id: "posts.rerenderImage", area: "posts", method: "POST", path: "/v1/posts/:id/rerender-image", access: "edit", accepted: true, out: AiJobSchema, errors: [...POST_GONE, "invalid", "conflict", "plan_limit", "rate_limited"], limit: { max: 20, window: "1 minute" } }),
] as const;

export const campaignRoutes = [
  defineRoute({ id: "campaigns.list", area: "campaigns", method: "GET", path: "/v1/campaigns", access: "member", out: z.array(CampaignSchema), errors: [...U] }),
  defineRoute({ id: "campaigns.get", area: "campaigns", method: "GET", path: "/v1/campaigns/:id", access: "member", out: CampaignSchema, errors: [...U, "not_found"] }),
  /** The planner's proposal; nothing is saved. */
  /** (A5) A new campaign's plan by the strategy agent, as an AI job (the result holds the proposals; nothing saved). */
  defineRoute({ id: "campaigns.propose", area: "campaigns", method: "POST", path: "/v1/campaigns/propose", access: "edit", in: CampaignInputSchema, accepted: true, out: AiJobSchema, errors: [...U, "invalid", "plan_limit", "rate_limited"], limit: { max: 10, window: "1 minute" } }),
  /** The campaign and its idea posts, in one transaction. */
  defineRoute({ id: "campaigns.create", area: "campaigns", method: "POST", path: "/v1/campaigns", access: "edit", in: CampaignCreateInputSchema, out: CampaignSchema, errors: [...U, "invalid"] }),
  defineRoute({ id: "campaigns.update", area: "campaigns", method: "PATCH", path: "/v1/campaigns/:id", access: "edit", in: CampaignPatchSchema, out: CampaignSchema, errors: [...U, "not_found", "invalid"] }),
  defineRoute({ id: "campaigns.duplicate", area: "campaigns", method: "POST", path: "/v1/campaigns/:id/duplicate", access: "edit", out: CampaignSchema, errors: [...U, "not_found"] }),
  /** Idea posts for every empty slot; answers how many were added. */
  /** (A5) "Fill empty slots" by the strategy agent, as an AI job (the result holds how many posts were added). */
  defineRoute({ id: "campaigns.fillSlots", area: "campaigns", method: "POST", path: "/v1/campaigns/:id/fill-slots", access: "edit", accepted: true, out: AiJobSchema, errors: [...U, "not_found", "plan_limit", "rate_limited"], limit: { max: 6, window: "1 minute" } }),
] as const;

export const researchRoutes = [
  defineRoute({ id: "research.get", area: "research", method: "GET", path: "/v1/research", access: "member", out: ResearchReportSchema, errors: [...U] }),
  /** (A4) Runs this week's research again as an AI job (202 + the job; the page waits on `ai.job`, then reads
   *  `research.get`). With the AI off the code-made simple version answers as an already finished job. */
  defineRoute({ id: "research.run", area: "research", method: "POST", path: "/v1/research/run", access: "edit", accepted: true, out: AiJobSchema, errors: [...U, "plan_limit", "rate_limited"], limit: { max: 6, window: "1 minute" } }),
  /** "Use in plan" on a finding: adds or removes its idea post. Answers whether it is in the plan now. */
  defineRoute({ id: "research.toggleFinding", area: "research", method: "POST", path: "/v1/research/findings/:id/plan", access: "edit", out: z.boolean(), errors: [...U, "not_found", "invalid"] }),
  /** An idea chip of the top opportunity. */
  defineRoute({ id: "research.toggleIdea", area: "research", method: "POST", path: "/v1/research/ideas/plan", access: "edit", in: ToggleIdeaInputSchema, out: z.boolean(), errors: [...U, "not_found", "invalid"] }),
  /** Every idea of the top opportunity; answers how many were added. */
  defineRoute({ id: "research.addTopIdeas", area: "research", method: "POST", path: "/v1/research/top-ideas", access: "edit", out: z.number().int(), errors: [...U] }),
] as const;

export const automationRoutes = [
  /** The rules, with the next 7 days projected by the shared `projectWeek`. */
  defineRoute({ id: "automation.get", area: "automation", method: "GET", path: "/v1/automation", access: "member", out: AutomationRulesSchema, errors: [...U] }),
  defineRoute({ id: "automation.update", area: "automation", method: "PATCH", path: "/v1/automation", access: "publish", in: AutomationPatchSchema, out: AutomationRulesSchema, errors: [...U, "invalid"] }),
  defineRoute({ id: "automation.resetRules", area: "automation", method: "POST", path: "/v1/automation/reset", access: "publish", out: AutomationRulesSchema, errors: [...U] }),
] as const;

export const videoRoutes = [
  defineRoute({ id: "video.get", area: "video", method: "GET", path: "/v1/posts/:id/video", access: "member", out: VideoProjectSchema, errors: [...POST_GONE] }),
  /** Scenes from the post's (or its campaign's) products for a template. (A8) With the video engine: the storyboard
   *  (the AI, or the simple one) and the render as one job; the project answers "rendering" with the job id. */
  defineRoute({ id: "video.make", area: "video", method: "POST", path: "/v1/posts/:id/video/make", access: "edit", in: VideoMakeInputSchema, out: VideoProjectSchema, errors: [...POST_GONE, "invalid", "plan_limit", "conflict"] }),
  defineRoute({ id: "video.update", area: "video", method: "PATCH", path: "/v1/posts/:id/video", access: "edit", in: VideoPatchSchema, out: VideoProjectSchema, errors: [...POST_GONE, "invalid", "conflict"] }),
  /** Render. (A8) A job on the worker (progress on the project and `ai.progress`), metered and cap-checked
   *  (`plan_limit`); without the engine the stand-in finishes at once. */
  defineRoute({ id: "video.render", area: "video", method: "POST", path: "/v1/posts/:id/video/render", access: "edit", in: VideoRenderInputSchema, out: VideoProjectSchema, errors: [...POST_GONE, "invalid", "plan_limit", "conflict"] }),
  /** Puts the finished video on the post (as a reel). */
  defineRoute({ id: "video.use", area: "video", method: "POST", path: "/v1/posts/:id/video/use", access: "edit", out: ContentItemSchema, errors: [...POST_GONE, "invalid", "conflict"] }),
  /** (A8 re-test) "Keep the current one": the newer render that isn't on the post is thrown away; the post keeps its video. */
  defineRoute({ id: "video.keep", area: "video", method: "POST", path: "/v1/posts/:id/video/keep", access: "edit", out: ContentItemSchema, errors: [...POST_GONE, "invalid", "conflict"] }),
] as const;

export const b6Routes: readonly RouteDef[] = [...clockRoutes, ...postRoutes, ...campaignRoutes, ...researchRoutes, ...automationRoutes, ...videoRoutes];

/* ---------- B7: connected accounts (through the mock platform until B8 adds Meta) and the publishing queue ---------- */
export const accountRoutes = [
  /** No tokens, ever. Health is derived from the status and when access ends. */
  defineRoute({ id: "accounts.list", area: "accounts", method: "GET", path: "/v1/accounts", access: "member", out: z.array(SocialAccountSchema), errors: [...U] }),
  /** Starts the official login: where to send the owner, and the state that must come back. */
  defineRoute({ id: "accounts.connect", area: "accounts", method: "POST", path: "/v1/accounts/connect", access: "manage", in: ConnectInputSchema, out: ConnectOutSchema, errors: [...U, "invalid"], limit: { max: 30, window: "10 minutes" } }),
  /** The platform sent the owner back: the accounts they can pick (their tokens are kept encrypted on the server). */
  defineRoute({ id: "accounts.completeConnect", area: "accounts", method: "POST", path: "/v1/accounts/connect/complete", access: "manage", in: CompleteConnectInputSchema, out: z.array(OAuthCandidateSchema), errors: [...U, "invalid", "permission_denied"] }),
  /** Saves the picked account; on-hold posts for its platform go back on the schedule (`back` = their titles). */
  defineRoute({ id: "accounts.add", area: "accounts", method: "POST", path: "/v1/accounts", access: "manage", in: AddAccountInputSchema, out: AddAccountOutSchema, errors: [...U, "invalid", "not_found"] }),
  /** Revokes at the platform where it can; its upcoming posts go on hold. */
  defineRoute({ id: "accounts.disconnect", area: "accounts", method: "DELETE", path: "/v1/accounts/:id", access: "manage", out: IdOutSchema, errors: [...U, "not_found"] }),
  /** Refreshes access without a new login (when the platform allows it); on-hold posts go back on the schedule. */
  defineRoute({ id: "accounts.reconnect", area: "accounts", method: "POST", path: "/v1/accounts/:id/refresh", access: "manage", out: SocialAccountSchema, errors: [...U, "not_found", "invalid"] }),
] as const;

export const publishingRoutes = [
  /** Every publish job with its attempts, newest first. */
  defineRoute({ id: "publishing.jobs", area: "publishing", method: "GET", path: "/v1/publishing/jobs", access: "member", out: z.array(PublishJobSchema), errors: [...U] }),
  /** Publish now: one job per platform version, queued at once; the steps arrive by SSE. Accepts Idempotency-Key. */
  defineRoute({ id: "publishing.publishNow", area: "publishing", method: "POST", path: "/v1/posts/:id/publish-now", access: "publish", out: PublishNowOutSchema, errors: [...POST_GONE, "conflict"] }),
  /** A new attempt on the same failed job (never a second job). */
  defineRoute({ id: "publishing.retry", area: "publishing", method: "POST", path: "/v1/publishing/jobs/:id/retry", access: "publish", in: RetryInputSchema, out: PublishJobSchema, errors: [...U, "not_found", "conflict"] }),
  // (R0) A browser post that missed its time (no browser online through the grace window): post now, next good time, skip.
  defineRoute({ id: "publishing.missed", area: "publishing", method: "POST", path: "/v1/posts/:id/missed", access: "publish", in: MissedChoiceInputSchema, out: PublishNowOutSchema, errors: [...POST_GONE, "conflict", "invalid"] }),
  defineRoute({ id: "publishing.confirm", area: "publishing", method: "POST", path: "/v1/publishing/jobs/:id/confirm", access: "publish", in: ConfirmPostedInputSchema, out: PublishJobSchema, errors: [...U, "not_found", "conflict", "invalid"] }),
] as const;

/* ---------- X1: the browser route (the ContentBee extension) ---------- */
export const browserRoutes = [
  /** The route, the paired browsers with presence, what they found, per-platform health and the last browser jobs. */
  defineRoute({ id: "browser.status", area: "browser", method: "GET", path: "/v1/browser", access: "member", out: BrowserStatusSchema, errors: [...U] }),
  /** Sets the workspace's route (null = the server's default). The browser route needs `understood: true` once. */
  defineRoute({ id: "browser.setRoute", area: "browser", method: "POST", path: "/v1/browser/route", access: "manage", in: SetRouteInputSchema, out: BrowserStatusSchema, errors: [...U, "invalid"] }),
  /** A one-time pairing code for the extension (10 minutes, hashed, used once). */
  defineRoute({ id: "browser.pairCode", area: "browser", method: "POST", path: "/v1/browser/pair-code", access: "manage", out: PairCodeOutSchema, errors: [...U, "invalid"], limit: { max: 10, window: "10 minutes" } }),
  /** "Disconnect this browser" for this workspace (its token stops working when no workspace uses it). */
  defineRoute({ id: "browser.disconnect", area: "browser", method: "DELETE", path: "/v1/browser/devices/:id", access: "manage", out: IdOutSchema, errors: [...U, "not_found"] }),
  /** "Pause browser posting" / resume. */
  defineRoute({ id: "browser.pause", area: "browser", method: "POST", path: "/v1/browser/pause", access: "manage", in: PauseBrowserInputSchema, out: BrowserStatusSchema, errors: [...U] }),
  /** (LI1) Accepts a platform's own risk notice (needed before the extension opens that platform for this workspace). */
  defineRoute({ id: "browser.notice", area: "browser", method: "POST", path: "/v1/browser/notice", access: "manage", in: PlatformNoticeInputSchema, out: BrowserStatusSchema, errors: [...U, "invalid"] }),
  /** Asks the online browsers for the Pages and accounts they can post to (on one platform, or on all). */
  defineRoute({ id: "browser.scan", area: "browser", method: "POST", path: "/v1/browser/scan", access: "manage", in: ScanInputSchema, out: ScanOutSchema, errors: [...U, "invalid"], limit: { max: 20, window: "10 minutes" } }),
  /** Links an account the extension found (one per platform, replacing the old one). On-hold posts go back. */
  defineRoute({ id: "browser.link", area: "browser", method: "POST", path: "/v1/browser/accounts", access: "manage", in: LinkBrowserAccountInputSchema, out: AddAccountOutSchema, errors: [...U, "invalid", "not_found"] }),
] as const;

/* ---------- R1: trend reading (Settings → Trend reading, onboarding) ---------- */
export const trendRoutes = [
  /** On/off, the picks, today's pages vs the limit, the last read, stops and the latest reads. */
  defineRoute({ id: "trends.get", area: "trends", method: "GET", path: "/v1/trends", access: "member", out: TrendStatusSchema, errors: [...U] }),
  /** Turns reading on/off and saves the picks (2–5 competitors and 5–10 hashtags to turn it on). */
  defineRoute({ id: "trends.save", area: "trends", method: "PUT", path: "/v1/trends", access: "manage", in: SaveTrendsInputSchema, out: TrendStatusSchema, errors: [...U, "invalid"] }),
  /** "Resume" after a stop on one platform (the owner checked the account). */
  defineRoute({ id: "trends.resume", area: "trends", method: "POST", path: "/v1/trends/resume", access: "manage", in: ResumeTrendsInputSchema, out: TrendStatusSchema, errors: [...U, "invalid"] }),
  /** Suggested competitors and hashtags (the AI's, or code's from the business brain when the AI is off). */
  defineRoute({ id: "trends.suggest", area: "trends", method: "POST", path: "/v1/trends/suggest", access: "manage", out: TrendSuggestionSchema, errors: [...U, "rate_limited"], limit: { max: 10, window: "10 minutes" } }),
  /** (R3) "Check now": the trend check for the current window (202 + the job; a window already checked answers with its
   *  check, never a second extra post). With the AI off the code-only check answers as an already finished job. */
  defineRoute({ id: "trends.check", area: "trends", method: "POST", path: "/v1/trends/check", access: "edit", accepted: true, out: AiJobSchema, errors: [...U, "invalid", "plan_limit", "rate_limited"], limit: { max: 6, window: "10 minutes" } }),
] as const;

/* ---------- R4: the comment helper (Approvals → Comments, Telegram) ---------- */
export const commentRoutes = [
  /** New comments on the own recent posts with their suggested replies or flags, and the ones replied to (30 days). */
  defineRoute({ id: "comments.list", area: "comments", method: "GET", path: "/v1/comments", access: "member", out: CommentListSchema, errors: [...U] }),
  /** Approve the suggested reply, or an edited one (`text`): only then a browser job types it under that comment. */
  defineRoute({ id: "comments.approve", area: "comments", method: "POST", path: "/v1/comments/:id/approve", access: "approve", in: ApproveCommentInputSchema, out: CommentDecisionSchema, errors: [...U, "not_found", "invalid", "conflict"] }),
  /** No reply. */
  defineRoute({ id: "comments.skip", area: "comments", method: "POST", path: "/v1/comments/:id/skip", access: "approve", out: CommentDecisionSchema, errors: [...U, "not_found", "conflict"] }),
] as const;

export const b7Routes: readonly RouteDef[] = [...accountRoutes, ...publishingRoutes, ...browserRoutes, ...trendRoutes, ...commentRoutes];

/* B9: Telegram. Each person links their own chat (a one-time code sent to the bot); the chat log and the test message
   are the caller's own. Taps and typed messages arrive at the bot webhook (POST /v1/webhooks/telegram, outside this
   table: Telegram signs it with the secret token, not a session). */
export const telegramRoutes = [
  defineRoute({ id: "telegram.status", area: "telegram", method: "GET", path: "/v1/telegram/status", access: "member", out: TelegramStatusSchema, errors: [...U] }),
  /** A new one-time code (10 minutes; older unused ones of the caller stop working). `invalid` when the bot isn't set up. */
  defineRoute({ id: "telegram.linkCode", area: "telegram", method: "POST", path: "/v1/telegram/link-code", access: "member", out: TelegramLinkCodeSchema, errors: [...U, "invalid", "rate_limited"], limit: { max: 10, window: "10 minutes" } }),
  /** What the bot sent the caller and what they answered, oldest first (the last 200). Empty when not linked. */
  defineRoute({ id: "telegram.messages", area: "telegram", method: "GET", path: "/v1/telegram/messages", access: "member", out: z.array(TelegramMessageSchema), errors: [...U] }),
  /** "Send me a test message": the bot greets the caller's chat. `invalid` when not linked. */
  defineRoute({ id: "telegram.test", area: "telegram", method: "POST", path: "/v1/telegram/test", access: "member", out: z.object({ sent: z.boolean() }), errors: [...U, "invalid", "rate_limited"], limit: { max: 5, window: "10 minutes" } }),
] as const;

export const b9Routes: readonly RouteDef[] = [...telegramRoutes];

/* B10: analytics, read from the rollups the worker builds from collected metrics. The CSV and the weekly PDF are made
   on the server (the workspace comes from X-Workspace, so the page downloads them with fetch). */
export const analyticsRoutes = [
  /** The overview: last 30 days' KPIs, 8 weeks per platform, reach by format and pillar, insights, best-time grid. */
  defineRoute({ id: "analytics.get", area: "analytics", method: "GET", path: "/v1/analytics", access: "member", out: AnalyticsSchema, errors: [...U] }),
  /** One period (7, 30 or 90 days), optionally for some platforms only, with the change against the period before. */
  defineRoute({ id: "analytics.period", area: "analytics", method: "GET", path: "/v1/analytics/period", access: "member", in: PeriodQuerySchema, out: PeriodResultsSchema, errors: [...U, "invalid"] }),
  defineRoute({ id: "analytics.firstWeek", area: "analytics", method: "GET", path: "/v1/analytics/first-week", access: "member", out: FirstWeekSchema, errors: [...U] }),
  defineRoute({ id: "analytics.weeklyReport", area: "analytics", method: "GET", path: "/v1/analytics/weekly-report", access: "member", out: WeeklyReportSchema, errors: [...U] }),
  /** Undo (or bring back) the plan change an insight suggested. */
  defineRoute({ id: "analytics.undoInsight", area: "analytics", method: "PUT", path: "/v1/analytics/insights/:id/undone", access: "edit", in: InsightUndoInputSchema, out: InsightSchema, errors: [...U, "not_found"] }),
  // (A9) A lesson's Undo / Bring it back, and "Refresh what ContentBee learned" (the learning job: lessons from edits and
  // rejections, the insights' explanations; code's version right away when the AI is off).
  defineRoute({ id: "analytics.undoLesson", area: "analytics", method: "PUT", path: "/v1/analytics/lessons/:id/undone", access: "edit", in: LessonUndoInputSchema, out: LessonSchema, errors: [...U, "not_found"] }),
  defineRoute({ id: "analytics.learn", area: "analytics", method: "POST", path: "/v1/analytics/learn", access: "edit", accepted: true, out: AiJobSchema, errors: [...U, "plan_limit", "rate_limited"], limit: { max: 6, window: "1 minute" } }),
  defineRoute({ id: "analytics.exportCsv", area: "analytics", method: "GET", path: "/v1/analytics/export.csv", access: "member", file: true, in: PeriodQuerySchema, out: z.unknown(), errors: [...U, "invalid"], limit: { max: 30, window: "10 minutes" } }),
  defineRoute({ id: "analytics.reportPdf", area: "analytics", method: "GET", path: "/v1/analytics/weekly-report.pdf", access: "member", file: true, out: z.unknown(), errors: [...U], limit: { max: 30, window: "10 minutes" } }),
] as const;

export const b10Routes: readonly RouteDef[] = [...analyticsRoutes];

/* A1: the AI layer. Usage against the caps (Settings → Billing) and the state of one AI job (its result once done). */
export const aiRoutes = [
  defineRoute({ id: "ai.usage", area: "ai", method: "GET", path: "/v1/ai/usage", access: "manage", out: AiUsageSchema, errors: [...U] }),
  defineRoute({ id: "ai.job", area: "ai", method: "GET", path: "/v1/ai/jobs/:id", access: "member", out: AiJobSchema, errors: [...U, "not_found"] }),
] as const;

export const a1Routes: readonly RouteDef[] = [...aiRoutes];

/* B11a: billing on the BillingProvider (the fake provider until B11b). Plan, trial and usage; checkout and the payment
   method on the provider's hosted page (we never see card numbers); state changes only after the provider's webhook
   (`POST /v1/webhooks/billing/:provider`, outside this table: raw body + signature). The two `fake` routes are the fake
   provider's own hosted page and exist only when BILLING_PROVIDER=fake. */
export const billingRoutes = [
  defineRoute({ id: "billing.get", area: "billing", method: "GET", path: "/v1/billing", access: "member", out: BillingViewSchema, errors: [...U] }),
  defineRoute({ id: "billing.checkout", area: "billing", method: "POST", path: "/v1/billing/checkout", access: "manage", in: CheckoutInputSchema, out: UrlOutSchema, errors: [...U, "invalid", "conflict"], limit: { max: 20, window: "10 minutes" } }),
  defineRoute({ id: "billing.changePlan", area: "billing", method: "POST", path: "/v1/billing/plan", access: "manage", in: ChangePlanInputSchema, out: ChangePlanOutSchema, errors: [...U, "invalid", "conflict", "plan_limit"] }),
  defineRoute({ id: "billing.cancel", area: "billing", method: "POST", path: "/v1/billing/cancel", access: "manage", out: BillingViewSchema, errors: [...U, "conflict"] }),
  defineRoute({ id: "billing.resume", area: "billing", method: "DELETE", path: "/v1/billing/cancel", access: "manage", out: BillingViewSchema, errors: [...U, "conflict"] }),
  defineRoute({ id: "billing.setEmail", area: "billing", method: "PUT", path: "/v1/billing/email", access: "manage", in: BillingEmailInputSchema, out: BillingViewSchema, errors: [...U, "invalid"] }),
  defineRoute({ id: "billing.portal", area: "billing", method: "POST", path: "/v1/billing/portal", access: "manage", out: UrlOutSchema, errors: [...U, "conflict"] }),
  defineRoute({ id: "billing.topup", area: "billing", method: "POST", path: "/v1/billing/topups", access: "manage", in: TopupInputSchema, out: TopupOutSchema, errors: [...U, "invalid", "conflict", "plan_limit"], limit: { max: 10, window: "10 minutes" } }),
  defineRoute({ id: "billing.startNow", area: "billing", method: "POST", path: "/v1/billing/start-now", access: "manage", out: BillingViewSchema, errors: [...U, "conflict"] }),
  /* Development only (BILLING_DEV_TOOLS with the fake provider; not registered otherwise): the Billing page's test tools. */
  defineRoute({ id: "billing.devAdvance", area: "billing", method: "POST", path: "/v1/billing/dev/advance", access: "manage", in: DevAdvanceInputSchema, out: BillingViewSchema, errors: [...U, "invalid", "conflict"] }),
  defineRoute({ id: "billing.devPosts", area: "billing", method: "POST", path: "/v1/billing/dev/posts", access: "manage", in: DevPostsInputSchema, out: BillingViewSchema, errors: [...U, "invalid", "plan_limit"] }),
  defineRoute({ id: "billing.fakeSession", area: "billing", method: "GET", path: "/v1/billing/fake/sessions/:id", access: "public", out: FakeSessionSchema, errors: ["not_found"] }),
  defineRoute({ id: "billing.fakePay", area: "billing", method: "POST", path: "/v1/billing/fake/sessions/:id/pay", access: "public", in: FakePayInputSchema, out: FakePayOutSchema, errors: ["not_found", "invalid", "conflict", "rate_limited"], limit: { max: 20, window: "10 minutes" } }),
] as const;

export const b11Routes: readonly RouteDef[] = [...billingRoutes];

/* AD2: what staff settings the app shows. The public settings (caption languages and market packs that are on, the free
   trial's offer, the switches) and the announcement banners meant for this workspace now. */
export const systemRoutes = [
  defineRoute({ id: "system.settings", area: "system", method: "GET", path: "/v1/public/settings", access: "public", out: PublicSettingsSchema, errors: [] }),
  defineRoute({ id: "system.announcements", area: "system", method: "GET", path: "/v1/announcements", access: "member", out: z.array(AnnouncementSchema), errors: [...U] }),
] as const;

export const ad2Routes: readonly RouteDef[] = [...systemRoutes];
