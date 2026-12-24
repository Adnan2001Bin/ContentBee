/* (AD1) The admin area's shapes: the shared contract's schemas (shared/contract/admin.ts), so the mock and the real
   admin API answer alike. */
import type { z } from "zod";
import type {
  AdminAuditPageSchema, AdminAuditQuerySchema, AdminAuditRowSchema, AdminMeSchema, AdminOverviewSchema, AdminRoleRowSchema, AdminStaffListSchema, AdminStaffRowSchema,
  AdminUserDetailSchema, AdminUserRowSchema, AdminWorkspaceDetailSchema, AdminWorkspaceRowSchema, DeleteUserOutSchema, TwoFactorSetupSchema, ViewAsSchema,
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
