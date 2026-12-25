/* (AD1) The admin area's shapes: the shared contract's schemas (shared/contract/admin.ts and, for AD2's business pages,
   admin-business.ts), so the mock and the real admin API answer alike. */
import type { z } from "zod";
import type {
  AdminAiSchema, AdminAnnouncementSchema, AdminAuditPageSchema, AdminAuditQuerySchema, AdminAuditRowSchema, AdminInvoiceSchema, AdminJobSchema, AdminJobsPageSchema, AdminMeSchema, AdminOverviewSchema, AdminPlanSchema,
  AdminPlansSchema, AdminQueueSchema, AdminRoleRowSchema, AdminSettingsSchema, AdminStaffListSchema, AdminStaffRowSchema, AdminSubscriptionDetailSchema, AdminSubscriptionRowSchema, AdminSubscriptionsPageSchema,
  AdminSubscriptionsQuerySchema, AdminSystemSchema, AdminUserDetailSchema, AdminUserRowSchema, AdminWorkspaceDetailSchema, AdminWorkspaceRowSchema, AnnouncementInputSchema, DeleteUserOutSchema, JOB_LISTS,
  SettingsPatchSchema, TwoFactorSetupSchema, ViewAsSchema,
} from "@contentbee/shared/contract";

export type AdminMe = z.infer<typeof AdminMeSchema>;
export type TwoFactorSetup = z.infer<typeof TwoFactorSetupSchema>;
export type AdminOverview = z.infer<typeof AdminOverviewSchema>;
export type AdminUserRow = z.infer<typeof AdminUserRowSchema>;
export type AdminUserDetail = z.infer<typeof AdminUserDetailSchema>;
export type AdminWorkspaceRow = z.infer<typeof AdminWorkspaceRowSchema>;
export type AdminWorkspaceDetail = z.infer<typeof AdminWorkspaceDetailSchema>;
export type AdminStaffRow = z.infer<typeof AdminStaffRowSchema>;
export type AdminRoleRow = z.infer<typeof AdminRoleRowSchema>;
export type AdminStaffList = z.infer<typeof AdminStaffListSchema>;
export type AdminAuditRow = z.infer<typeof AdminAuditRowSchema>;
export type AdminAuditQuery = Partial<z.input<typeof AdminAuditQuerySchema>>;
export type AdminAuditPage = z.infer<typeof AdminAuditPageSchema>;
export type ViewAs = z.infer<typeof ViewAsSchema>;
export type DeleteUserOut = z.infer<typeof DeleteUserOutSchema>;
export type Paged<T> = { items: T[]; page: number; pageSize: number; total: number };
export type PageQuery = { q?: string; page?: number };
export type RoleInput = { name: string; description: string; permissions: string[]; reason: string };
export type RolePatch = { name?: string; description?: string; permissions?: string[]; reason: string };
export type FileOut = { blob: Blob; filename: string };

/* ---------- (AD2) billing, plans, AI usage, system health, settings ---------- */

export type AdminSubscriptionRow = z.infer<typeof AdminSubscriptionRowSchema>;
export type AdminSubscriptionsPage = z.infer<typeof AdminSubscriptionsPageSchema>;
export type AdminSubscriptionDetail = z.infer<typeof AdminSubscriptionDetailSchema>;
export type AdminInvoice = z.infer<typeof AdminInvoiceSchema>;
export type AdminSubFilter = z.infer<typeof AdminSubscriptionsQuerySchema>["status"];
export type SubscriptionsQuery = PageQuery & { status?: AdminSubFilter };
export type AdminPlan = z.infer<typeof AdminPlanSchema>;
export type AdminPlans = z.infer<typeof AdminPlansSchema>;
export type AdminAi = z.infer<typeof AdminAiSchema>;
export type AiQuery = { from?: string; to?: string };
export type AdminQueue = z.infer<typeof AdminQueueSchema>;
export type AdminSystem = z.infer<typeof AdminSystemSchema>;
export type AdminJob = z.infer<typeof AdminJobSchema>;
export type AdminJobsPage = z.infer<typeof AdminJobsPageSchema>;
export type JobList = (typeof JOB_LISTS)[number];
export type JobsQuery = { queue: string; list?: JobList; page?: number };
export type JobAction = { queue: string; job: string; reason: string };
export type AdminAnnouncement = z.infer<typeof AdminAnnouncementSchema>;
export type AdminSettings = z.infer<typeof AdminSettingsSchema>;
export type SettingsPatch = z.input<typeof SettingsPatchSchema>;
export type AnnouncementInput = z.input<typeof AnnouncementInputSchema>;
