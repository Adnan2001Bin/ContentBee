/* (AD1) The admin route table: the staff-only API under /v1/admin (specs/backend/api.md §2.13). Kept apart from the
   customer table (`routes`): these routes are registered by the API's admin plugin, behind the staff gate (a session +
   an enabled staff row + a two-step-verified session + the route's one permission), never by the workspace contract.
   Each route names exactly one permission from the catalog (shared/rules/admin-permissions.ts); "self" is only for the
   staff member's own status and two-step setup (any enabled staff member, before two-step is done). */
import { z } from "zod";
import { ALL_PERMISSIONS, type AdminPermission } from "../rules/admin-permissions";
import {
  AdminAiQuerySchema, AdminAiSchema, AdminJobsPageSchema, AdminJobsQuerySchema, AdminPlansSchema, AdminSettingsSchema, AdminSubscriptionDetailSchema, AdminSubscriptionsPageSchema, AdminSubscriptionsQuerySchema, AdminSystemSchema,
  AiCostAlertSchema, AnnouncementInputSchema, ExtendTrialInputSchema, GrantPostsInputSchema, JobActionInputSchema, JobActionOutSchema, PlanEditInputSchema, RefundInputSchema, SettingsPatchSchema, TrialEditInputSchema,
} from "./admin-business";
import { AdminReasonInputSchema, AdminReasonSchema, Iso, paged, PageQuery } from "./admin-common";
import { defineRoute, type RouteDef } from "./define";
import { RoleSchema } from "./schemas";

export * from "./admin-business";
export { AdminReasonInputSchema, AdminReasonSchema };

export type AdminAccess = AdminPermission | "self";
export type AdminRouteDef = RouteDef & { permission: AdminAccess };

/** The self routes: the only admin routes without a catalog permission (the route test allow-lists exactly these). */
export const ADMIN_SELF_ROUTES = ["admin.me", "admin.twoFactorSetup", "admin.twoFactorConfirm", "admin.twoFactorVerify"] as const;

function adminRoute<Id extends string, In extends z.ZodType, Out extends z.ZodType>(permission: AdminAccess, def: Omit<RouteDef<Id, In, Out>, "area" | "access" | "scope">) {
  if (!def.path.startsWith("/v1/admin/")) throw new Error(`Admin route ${def.id}: path must start with /v1/admin/`);
  return { ...defineRoute({ ...def, area: "admin", access: "member", scope: "account" } as RouteDef<Id, In, Out>), permission };
}

/* ---------- schemas ---------- */

export const AdminPermissionSchema = z.enum(ALL_PERMISSIONS);

export const AdminMeSchema = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  role: z.object({ id: z.string(), name: z.string() }),
  permissions: z.array(z.string()),
  /** enabled: an authenticator is set up; verified: this session passed the code (within STAFF_2FA_MAX_AGE_MS);
   *  needsPassword: setting up asks for the password (the person has one). */
  twoFactor: z.object({ enabled: z.boolean(), verified: z.boolean(), needsPassword: z.boolean() }),
  /** The workspace this session is viewing as the customer (read-only), until when. */
  viewAs: z.object({ workspaceId: z.string(), name: z.string(), until: Iso }).nullable(),
});

export const TwoFactorSetupInputSchema = z.object({ password: z.string().max(200).optional() }).strict();
/** The authenticator link (shown as a QR code), its key for typing in by hand, and ten one-time backup codes. */
export const TwoFactorSetupSchema = z.object({ totpUri: z.string(), secret: z.string(), backupCodes: z.array(z.string()) });
/** A 6-digit code from the app, or a backup code (XXXXX-XXXXX). */
export const TwoFactorCodeInputSchema = z.object({ code: z.string().trim().min(6).max(24) }).strict();

export const AdminOverviewSchema = z.object({
  at: Iso,
  signUps: z.object({ d7: z.number(), d30: z.number(), daily: z.array(z.object({ day: z.string(), n: z.number() })) }),
  trials: z.number(),
  paying: z.array(z.object({ planId: z.string(), plan: z.string(), n: z.number() })),
  /** Monthly revenue from what active subscriptions pay, per billing currency (a yearly price counts as 1/12). */
  revenue: z.array(z.object({ currency: z.string(), monthly: z.number() })),
  cancellations: z.object({ d30: z.number(), scheduled: z.number() }),
  /** AI provider cost of the last 30 days, in the currency the usage records are kept in. */
  aiCost: z.object({ d30: z.number(), currency: z.string() }),
  /** (AD2) Today's AI cost passed a daily alert (Settings → AI cost alerts). */
  aiAlerts: z.array(AiCostAlertSchema),
  failedPosts: z.object({ d7: z.number() }),
  workspaces: z.object({ total: z.number(), suspended: z.number() }),
});

export const AdminUserRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  createdAt: Iso,
  lastSeenAt: Iso.nullable(),
  workspaces: z.number(),
  staffRole: z.string().nullable(),
  suspendedAt: Iso.nullable(),
});
export const AdminUserDetailSchema = AdminUserRowSchema.extend({
  /** Ways to log in: "password" and/or "google" (never the secrets themselves). */
  methods: z.array(z.string()),
  twoFactor: z.boolean(),
  memberships: z.array(z.object({ workspaceId: z.string(), name: z.string(), role: RoleSchema, status: z.string() })),
  staff: z.object({ roleId: z.string(), roleName: z.string(), disabled: z.boolean() }).nullable(),
});

export const AdminWorkspaceRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  owner: z.object({ name: z.string(), email: z.string() }).nullable(),
  plan: z.object({ id: z.string(), name: z.string() }),
  subscription: z.string().nullable(),
  status: z.string(),
  suspendedAt: Iso.nullable(),
  createdAt: Iso,
  region: z.object({ country: z.string().nullable(), timezone: z.string().nullable() }),
  postsThisPeriod: z.number(),
});
export const AdminWorkspaceDetailSchema = AdminWorkspaceRowSchema.extend({
  usage: z.object({ posts: z.number(), postsLimit: z.number().nullable(), periodStart: Iso.nullable(), aiCost30d: z.number(), aiCostCurrency: z.string() }),
  /** Connected accounts: the platform and the page's name only (never tokens). */
  accounts: z.array(z.object({ platform: z.string(), name: z.string(), status: z.string() })),
  extension: z.object({ online: z.boolean(), lastSeenAt: Iso.nullable() }).nullable(),
  failures: z.array(z.object({ id: z.string(), postId: z.string(), platform: z.string(), note: z.string(), at: Iso })),
  members: z.array(z.object({ name: z.string(), email: z.string(), role: RoleSchema, status: z.string() })),
});

export const AdminStaffRowSchema = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  disabled: z.boolean(),
  twoFactor: z.boolean(),
  addedAt: Iso,
});
export const AdminRoleRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  /** Stored keys; Super admin answers every grantable key. */
  permissions: z.array(z.string()),
  builtIn: z.boolean(),
  staff: z.number(),
});
export const AdminStaffListSchema = z.object({ staff: z.array(AdminStaffRowSchema), roles: z.array(AdminRoleRowSchema) });

export const AddStaffInputSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254), roleId: z.string().min(1).max(64), reason: AdminReasonSchema }).strict();
export const SetStaffRoleInputSchema = z.object({ roleId: z.string().min(1).max(64), reason: AdminReasonSchema }).strict();
export const RoleInputSchema = z
  .object({ name: z.string().trim().min(2).max(40), description: z.string().trim().max(200).default(""), permissions: z.array(z.string().max(64)).max(64), reason: AdminReasonSchema })
  .strict();
export const RolePatchSchema = z
  .object({ name: z.string().trim().min(2).max(40).optional(), description: z.string().trim().max(200).optional(), permissions: z.array(z.string().max(64)).max(64).optional(), reason: AdminReasonSchema })
  .strict();

export const AdminAuditRowSchema = z.object({
  id: z.string(),
  at: Iso,
  staff: z.object({ id: z.string().nullable(), label: z.string() }),
  permission: z.string(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string().nullable(),
  targetLabel: z.string(),
  reason: z.string(),
  detail: z.record(z.string(), z.unknown()),
  ip: z.string().nullable(),
});
export const AdminAuditQuerySchema = z
  .object({
    staff: z.string().max(64).optional(),
    action: z.string().max(64).optional(),
    target: z.string().trim().max(200).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
  })
  .strict();
export const AdminAuditPageSchema = paged(AdminAuditRowSchema).extend({
  staffOptions: z.array(z.object({ id: z.string(), label: z.string() })),
  actions: z.array(z.string()),
});

export const ViewAsSchema = z.object({ workspaceId: z.string(), name: z.string(), until: Iso });
export const DeleteUserInputSchema = z.object({ reason: AdminReasonSchema, confirmEmail: z.string().trim().max(254) }).strict();
export const DeleteUserOutSchema = z.object({ deleted: z.literal(true), workspacesDeleting: z.number() });

const E = ["not_found", "permission_denied"] as const;
const W = [...E, "invalid", "conflict", "rate_limited"] as const;

/* ---------- routes ---------- */

export const adminRoutes = [
  adminRoute("self", { id: "admin.me", method: "GET", path: "/v1/admin/me", out: AdminMeSchema, errors: E }),
  adminRoute("self", { id: "admin.twoFactorSetup", method: "POST", path: "/v1/admin/2fa/setup", in: TwoFactorSetupInputSchema, out: TwoFactorSetupSchema, errors: W, limit: { max: 10, window: "1 hour" } }),
  adminRoute("self", { id: "admin.twoFactorConfirm", method: "POST", path: "/v1/admin/2fa/confirm", in: TwoFactorCodeInputSchema, out: AdminMeSchema, errors: W, limit: { max: 10, window: "10 minutes" } }),
  adminRoute("self", { id: "admin.twoFactorVerify", method: "POST", path: "/v1/admin/2fa/verify", in: TwoFactorCodeInputSchema, out: AdminMeSchema, errors: W, limit: { max: 10, window: "10 minutes" } }),

  adminRoute("overview.view", { id: "admin.overview", method: "GET", path: "/v1/admin/overview", out: AdminOverviewSchema, errors: E }),

  adminRoute("users.view", { id: "admin.users", method: "GET", path: "/v1/admin/users", in: PageQuery, out: paged(AdminUserRowSchema), errors: [...E, "invalid"] }),
  adminRoute("users.view", { id: "admin.user", method: "GET", path: "/v1/admin/users/:id", out: AdminUserDetailSchema, errors: E }),
  adminRoute("users.suspend", { id: "admin.suspendUser", method: "POST", path: "/v1/admin/users/:id/suspend", in: AdminReasonInputSchema, out: AdminUserDetailSchema, errors: W }),
  adminRoute("users.suspend", { id: "admin.restoreUser", method: "POST", path: "/v1/admin/users/:id/restore", in: AdminReasonInputSchema, out: AdminUserDetailSchema, errors: W }),
  adminRoute("privacy.export", { id: "admin.exportUser", method: "POST", path: "/v1/admin/users/:id/export", in: AdminReasonInputSchema, out: z.unknown(), file: true, errors: W, limit: { max: 20, window: "1 hour" } }),
  adminRoute("privacy.delete", { id: "admin.deleteUser", method: "POST", path: "/v1/admin/users/:id/delete", in: DeleteUserInputSchema, out: DeleteUserOutSchema, errors: W, limit: { max: 10, window: "1 hour" } }),

  adminRoute("workspaces.view", { id: "admin.workspaces", method: "GET", path: "/v1/admin/workspaces", in: PageQuery, out: paged(AdminWorkspaceRowSchema), errors: [...E, "invalid"] }),
  adminRoute("workspaces.view", { id: "admin.workspace", method: "GET", path: "/v1/admin/workspaces/:id", out: AdminWorkspaceDetailSchema, errors: E }),
  adminRoute("workspaces.suspend", { id: "admin.suspendWorkspace", method: "POST", path: "/v1/admin/workspaces/:id/suspend", in: AdminReasonInputSchema, out: AdminWorkspaceDetailSchema, errors: W }),
  adminRoute("workspaces.suspend", { id: "admin.restoreWorkspace", method: "POST", path: "/v1/admin/workspaces/:id/restore", in: AdminReasonInputSchema, out: AdminWorkspaceDetailSchema, errors: W }),
  adminRoute("workspaces.view_as", { id: "admin.startViewAs", method: "POST", path: "/v1/admin/workspaces/:id/view-as", in: AdminReasonInputSchema, out: ViewAsSchema, errors: W }),
  adminRoute("workspaces.view_as", { id: "admin.endViewAs", method: "POST", path: "/v1/admin/view-as/end", out: z.object({ ended: z.boolean() }), errors: E }),

  // (AD2) billing: `:id` is the workspace; every change goes through the payment provider
  adminRoute("billing.view", { id: "admin.subscriptions", method: "GET", path: "/v1/admin/billing", in: AdminSubscriptionsQuerySchema, out: AdminSubscriptionsPageSchema, errors: [...E, "invalid"] }),
  adminRoute("billing.view", { id: "admin.subscription", method: "GET", path: "/v1/admin/billing/:id", out: AdminSubscriptionDetailSchema, errors: E }),
  adminRoute("billing.manage", { id: "admin.extendTrial", method: "POST", path: "/v1/admin/billing/:id/extend-trial", in: ExtendTrialInputSchema, out: AdminSubscriptionDetailSchema, errors: W, limit: { max: 30, window: "1 hour" } }),
  adminRoute("billing.manage", { id: "admin.cancelPlan", method: "POST", path: "/v1/admin/billing/:id/cancel", in: AdminReasonInputSchema, out: AdminSubscriptionDetailSchema, errors: W, limit: { max: 30, window: "1 hour" } }),
  adminRoute("billing.manage", { id: "admin.resumePlan", method: "POST", path: "/v1/admin/billing/:id/resume", in: AdminReasonInputSchema, out: AdminSubscriptionDetailSchema, errors: W, limit: { max: 30, window: "1 hour" } }),
  adminRoute("billing.manage", { id: "admin.refundInvoice", method: "POST", path: "/v1/admin/billing/:id/refund", in: RefundInputSchema, out: AdminSubscriptionDetailSchema, errors: W, limit: { max: 30, window: "1 hour" } }),
  adminRoute("billing.manage", { id: "admin.grantPosts", method: "POST", path: "/v1/admin/billing/:id/credits", in: GrantPostsInputSchema, out: AdminSubscriptionDetailSchema, errors: W, limit: { max: 30, window: "1 hour" } }),

  // (AD2) plans and pricing, and the free trial (one trial for every plan)
  adminRoute("plans.manage", { id: "admin.plans", method: "GET", path: "/v1/admin/plans", out: AdminPlansSchema, errors: E }),
  adminRoute("plans.manage", { id: "admin.updatePlan", method: "PATCH", path: "/v1/admin/plans/:id", in: PlanEditInputSchema, out: AdminPlansSchema, errors: W }),
  adminRoute("plans.manage", { id: "admin.resetPlan", method: "POST", path: "/v1/admin/plans/:id/reset", in: AdminReasonInputSchema, out: AdminPlansSchema, errors: W }),
  adminRoute("plans.manage", { id: "admin.updateTrial", method: "PATCH", path: "/v1/admin/trial", in: TrialEditInputSchema, out: AdminPlansSchema, errors: W }),
  adminRoute("plans.manage", { id: "admin.resetTrial", method: "POST", path: "/v1/admin/trial/reset", in: AdminReasonInputSchema, out: AdminPlansSchema, errors: W }),

  adminRoute("ai.view", { id: "admin.ai", method: "GET", path: "/v1/admin/ai", in: AdminAiQuerySchema, out: AdminAiSchema, errors: [...E, "invalid"] }),

  adminRoute("system.view", { id: "admin.system", method: "GET", path: "/v1/admin/system", out: AdminSystemSchema, errors: E }),
  adminRoute("system.view", { id: "admin.jobs", method: "GET", path: "/v1/admin/system/jobs", in: AdminJobsQuerySchema, out: AdminJobsPageSchema, errors: [...E, "invalid", "conflict"] }),
  adminRoute("system.manage", { id: "admin.retryJob", method: "POST", path: "/v1/admin/system/jobs/retry", in: JobActionInputSchema, out: JobActionOutSchema, errors: W }),
  adminRoute("system.manage", { id: "admin.removeJob", method: "POST", path: "/v1/admin/system/jobs/remove", in: JobActionInputSchema, out: JobActionOutSchema, errors: W }),

  adminRoute("settings.manage", { id: "admin.settings", method: "GET", path: "/v1/admin/settings", out: AdminSettingsSchema, errors: E }),
  adminRoute("settings.manage", { id: "admin.updateSettings", method: "PATCH", path: "/v1/admin/settings", in: SettingsPatchSchema, out: AdminSettingsSchema, errors: W }),
  adminRoute("settings.manage", { id: "admin.createAnnouncement", method: "POST", path: "/v1/admin/announcements", in: AnnouncementInputSchema, out: AdminSettingsSchema, errors: W }),
  adminRoute("settings.manage", { id: "admin.updateAnnouncement", method: "PATCH", path: "/v1/admin/announcements/:id", in: AnnouncementInputSchema, out: AdminSettingsSchema, errors: W }),
  adminRoute("settings.manage", { id: "admin.deleteAnnouncement", method: "POST", path: "/v1/admin/announcements/:id/delete", in: AdminReasonInputSchema, out: AdminSettingsSchema, errors: W }),

  adminRoute("staff.view", { id: "admin.staff", method: "GET", path: "/v1/admin/staff", out: AdminStaffListSchema, errors: E }),
  adminRoute("staff.manage", { id: "admin.addStaff", method: "POST", path: "/v1/admin/staff", in: AddStaffInputSchema, out: AdminStaffListSchema, errors: W }),
  adminRoute("staff.manage", { id: "admin.setStaffRole", method: "PATCH", path: "/v1/admin/staff/:id", in: SetStaffRoleInputSchema, out: AdminStaffListSchema, errors: W }),
  adminRoute("staff.manage", { id: "admin.disableStaff", method: "POST", path: "/v1/admin/staff/:id/disable", in: AdminReasonInputSchema, out: AdminStaffListSchema, errors: W }),
  adminRoute("staff.manage", { id: "admin.enableStaff", method: "POST", path: "/v1/admin/staff/:id/enable", in: AdminReasonInputSchema, out: AdminStaffListSchema, errors: W }),
  adminRoute("staff.manage", { id: "admin.resetStaffTwoFactor", method: "POST", path: "/v1/admin/staff/:id/reset-2fa", in: AdminReasonInputSchema, out: AdminStaffListSchema, errors: W }),

  adminRoute("roles.manage", { id: "admin.createRole", method: "POST", path: "/v1/admin/roles", in: RoleInputSchema, out: AdminStaffListSchema, errors: W }),
  adminRoute("roles.manage", { id: "admin.updateRole", method: "PATCH", path: "/v1/admin/roles/:id", in: RolePatchSchema, out: AdminStaffListSchema, errors: W }),
  adminRoute("roles.manage", { id: "admin.deleteRole", method: "POST", path: "/v1/admin/roles/:id/delete", in: AdminReasonInputSchema, out: AdminStaffListSchema, errors: W }),

  adminRoute("audit.view", { id: "admin.audit", method: "GET", path: "/v1/admin/audit", in: AdminAuditQuerySchema, out: AdminAuditPageSchema, errors: [...E, "invalid"] }),
] as const satisfies readonly AdminRouteDef[];

export const adminRouteById = (id: string): AdminRouteDef | undefined => (adminRoutes as readonly AdminRouteDef[]).find((r) => r.id === id);

/** Problems with the admin table: each route has exactly one permission from the catalog (or is one of the self routes),
 *  lives under /v1/admin and is never public. Used by the contract test. */
export function checkAdminRoutes(table: readonly AdminRouteDef[]): string[] {
  const problems: string[] = [];
  const known = new Set<string>(ALL_PERMISSIONS);
  for (const r of table) {
    const p = (r as { permission?: unknown }).permission;
    if (typeof p !== "string") problems.push(`${r.id}: no permission`);
    else if (p === "self") {
      if (!(ADMIN_SELF_ROUTES as readonly string[]).includes(r.id)) problems.push(`${r.id}: "self" is only for the staff member's own status and two-step setup`);
    } else if (!known.has(p)) problems.push(`${r.id}: "${p}" is not a grantable permission`);
    if (!r.path.startsWith("/v1/admin/")) problems.push(`${r.id}: path must start with /v1/admin/`);
    if (r.access === "public") problems.push(`${r.id}: admin routes are never public`);
    if (r.area !== "admin") problems.push(`${r.id}: area must be admin`);
  }
  return problems;
}
