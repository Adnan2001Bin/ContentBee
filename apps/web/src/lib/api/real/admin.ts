/* (AD1) The real admin API: /v1/admin (shared/contract/admin.ts), same function names as the mock (mocks/api/admin.ts).
   Account routes: no X-Workspace. The server answers 404 to anyone who isn't staff and 403 (with fields.twoFactor or
   fields.permission) to staff who must set up or pass two-step login first, or lack the permission. */
import { adminRouteById, routeById } from "@contentbee/shared/contract";
import { ApiError } from "@contentbee/shared/contract";
import type { mockApi } from "@/mocks/api";
import type {
  AdminAi, AdminAuditPage, AdminAuditQuery, AdminJobsPage, AdminMe, AdminOverview, AdminPlans, AdminSettings, AdminStaffList, AdminSubscriptionDetail, AdminSubscriptionsPage, AdminSystem, AdminUserDetail, AdminUserRow,
  AdminWorkspaceDetail, AdminWorkspaceRow, AiQuery, DeleteUserOut, FileOut, JobsQuery, PageQuery, Paged, RoleInput, RolePatch, SubscriptionsQuery, TwoFactorSetup, ViewAs,
} from "../admin-types";
import { createHttpClient } from "./client";

const http = createHttpClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "",
  workspaceId: () => undefined,
  routes: (id) => adminRouteById(id) ?? routeById(id),
});

const q = (p: PageQuery) => ({ ...(p.q?.trim() ? { q: p.q.trim() } : {}), page: p.page ?? 1 });
const clean = (o: Record<string, string | number | undefined>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ""));

export const admin: (typeof mockApi)["admin"] = {
  me: () => http.call<AdminMe>("admin.me"),
  twoFactorSetup: (input = {}) => http.call<TwoFactorSetup>("admin.twoFactorSetup", { body: input.password ? { password: input.password } : {} }),
  twoFactorConfirm: (code) => http.call<AdminMe>("admin.twoFactorConfirm", { body: { code } }),
  twoFactorVerify: (code) => http.call<AdminMe>("admin.twoFactorVerify", { body: { code } }),
  overview: () => http.call<AdminOverview>("admin.overview"),
  users: (p = {}) => http.call<Paged<AdminUserRow>>("admin.users", { query: q(p) }),
  user: (id) => http.call<AdminUserDetail>("admin.user", { params: { id } }),
  suspendUser: (id, reason) => http.call<AdminUserDetail>("admin.suspendUser", { params: { id }, body: { reason } }),
  restoreUser: (id, reason) => http.call<AdminUserDetail>("admin.restoreUser", { params: { id }, body: { reason } }),
  exportUser: (id, reason) => http.call<FileOut>("admin.exportUser", { params: { id }, body: { reason } }),
  deleteUser: (id, input) => http.call<DeleteUserOut>("admin.deleteUser", { params: { id }, body: input }),
  workspaces: (p = {}) => http.call<Paged<AdminWorkspaceRow>>("admin.workspaces", { query: q(p) }),
  workspace: (id) => http.call<AdminWorkspaceDetail>("admin.workspace", { params: { id } }),
  suspendWorkspace: (id, reason) => http.call<AdminWorkspaceDetail>("admin.suspendWorkspace", { params: { id }, body: { reason } }),
  restoreWorkspace: (id, reason) => http.call<AdminWorkspaceDetail>("admin.restoreWorkspace", { params: { id }, body: { reason } }),
  startViewAs: (id, reason) => http.call<ViewAs>("admin.startViewAs", { params: { id }, body: { reason } }),
  endViewAs: () => http.call<{ ended: boolean }>("admin.endViewAs", { body: {} }),
  // (AD2) billing (`id` is the workspace), plans and the free trial, AI usage, system health, settings
  subscriptions: (p: SubscriptionsQuery = {}) => http.call<AdminSubscriptionsPage>("admin.subscriptions", { query: { ...q(p), status: p.status ?? "all" } }),
  subscription: (id) => http.call<AdminSubscriptionDetail>("admin.subscription", { params: { id } }),
  extendTrial: (id, input) => http.call<AdminSubscriptionDetail>("admin.extendTrial", { params: { id }, body: input }),
  cancelPlan: (id, reason) => http.call<AdminSubscriptionDetail>("admin.cancelPlan", { params: { id }, body: { reason } }),
  resumePlan: (id, reason) => http.call<AdminSubscriptionDetail>("admin.resumePlan", { params: { id }, body: { reason } }),
  refundInvoice: (id, input) => http.call<AdminSubscriptionDetail>("admin.refundInvoice", { params: { id }, body: input }),
  grantPosts: (id, input) => http.call<AdminSubscriptionDetail>("admin.grantPosts", { params: { id }, body: input }),
  plans: () => http.call<AdminPlans>("admin.plans"),
  updatePlan: (id, input) => http.call<AdminPlans>("admin.updatePlan", { params: { id }, body: input }),
  resetPlan: (id, reason) => http.call<AdminPlans>("admin.resetPlan", { params: { id }, body: { reason } }),
  updateTrial: (input) => http.call<AdminPlans>("admin.updateTrial", { body: input }),
  resetTrial: (reason) => http.call<AdminPlans>("admin.resetTrial", { body: { reason } }),
  ai: (p: AiQuery = {}) => http.call<AdminAi>("admin.ai", { query: clean({ from: p.from, to: p.to }) }),
  system: () => http.call<AdminSystem>("admin.system"),
  jobs: (p: JobsQuery) => http.call<AdminJobsPage>("admin.jobs", { query: { queue: p.queue, list: p.list ?? "failed", page: p.page ?? 1 } }),
  retryJob: (input) => http.call<{ done: true }>("admin.retryJob", { body: input }),
  removeJob: (input) => http.call<{ done: true }>("admin.removeJob", { body: input }),
  settings: () => http.call<AdminSettings>("admin.settings"),
  updateSettings: (patch) => http.call<AdminSettings>("admin.updateSettings", { body: patch }),
  createAnnouncement: (input) => http.call<AdminSettings>("admin.createAnnouncement", { body: input }),
  updateAnnouncement: (id, input) => http.call<AdminSettings>("admin.updateAnnouncement", { params: { id }, body: input }),
  deleteAnnouncement: (id, reason) => http.call<AdminSettings>("admin.deleteAnnouncement", { params: { id }, body: { reason } }),
  staff: () => http.call<AdminStaffList>("admin.staff"),
  addStaff: (input) => http.call<AdminStaffList>("admin.addStaff", { body: input }),
  setStaffRole: (userId, input) => http.call<AdminStaffList>("admin.setStaffRole", { params: { id: userId }, body: input }),
  disableStaff: (userId, reason) => http.call<AdminStaffList>("admin.disableStaff", { params: { id: userId }, body: { reason } }),
  enableStaff: (userId, reason) => http.call<AdminStaffList>("admin.enableStaff", { params: { id: userId }, body: { reason } }),
  resetStaffTwoFactor: (userId, reason) => http.call<AdminStaffList>("admin.resetStaffTwoFactor", { params: { id: userId }, body: { reason } }),
  createRole: (input: RoleInput) => http.call<AdminStaffList>("admin.createRole", { body: input }),
  updateRole: (id, patch: RolePatch) => http.call<AdminStaffList>("admin.updateRole", { params: { id }, body: patch }),
  deleteRole: (id, reason) => http.call<AdminStaffList>("admin.deleteRole", { params: { id }, body: { reason } }),
  audit: (p: AdminAuditQuery = {}) => http.call<AdminAuditPage>("admin.audit", { query: clean({ staff: p.staff, action: p.action, target: p.target?.trim(), from: p.from, to: p.to, page: Number(p.page ?? 1) }) }),
  devActAs: async () => {
    throw new ApiError("Switching staff members is only in the demo.", "invalid");
  },
};
