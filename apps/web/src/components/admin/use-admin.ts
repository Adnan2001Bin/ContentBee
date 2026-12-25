"use client";
/* (AD1) The admin area's queries and changes over api.admin (mock or real, same names). Every change carries the
   reason the staff member typed; after one, everything on screen refreshes, the audit log too. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { AdminAuditQuery, AdminMe, AiQuery, JobsQuery, PageQuery, SubscriptionsQuery } from "@/lib/api/admin-types";
import type { AdminPermission } from "@contentbee/shared/rules/admin-permissions";

export const aqk = {
  all: ["admin"] as const,
  me: ["admin", "me"] as const,
  overview: ["admin", "overview"] as const,
  users: (q: PageQuery) => ["admin", "users", q] as const,
  user: (id: string) => ["admin", "user", id] as const,
  workspaces: (q: PageQuery) => ["admin", "workspaces", q] as const,
  workspace: (id: string) => ["admin", "workspace", id] as const,
  subscriptions: (q: SubscriptionsQuery) => ["admin", "subscriptions", q] as const,
  subscription: (id: string) => ["admin", "subscription", id] as const,
  plans: ["admin", "plans"] as const,
  ai: (q: AiQuery) => ["admin", "ai", q] as const,
  system: ["admin", "system"] as const,
  jobs: (q: JobsQuery) => ["admin", "jobs", q] as const,
  settings: ["admin", "settings"] as const,
  staff: ["admin", "staff"] as const,
  audit: (q: AdminAuditQuery) => ["admin", "audit", q] as const,
};

export const useAdminMe = () => useQuery({ queryKey: aqk.me, queryFn: api.admin.me, retry: false, staleTime: 60_000 });
export const useAdminOverview = () => useQuery({ queryKey: aqk.overview, queryFn: api.admin.overview });
export const useAdminUsers = (q: PageQuery) => useQuery({ queryKey: aqk.users(q), queryFn: () => api.admin.users(q), placeholderData: (prev) => prev });
export const useAdminUser = (id: string) => useQuery({ queryKey: aqk.user(id), queryFn: () => api.admin.user(id) });
export const useAdminWorkspaces = (q: PageQuery) => useQuery({ queryKey: aqk.workspaces(q), queryFn: () => api.admin.workspaces(q), placeholderData: (prev) => prev });
export const useAdminWorkspace = (id: string) => useQuery({ queryKey: aqk.workspace(id), queryFn: () => api.admin.workspace(id) });
// (AD2)
export const useAdminSubscriptions = (q: SubscriptionsQuery) => useQuery({ queryKey: aqk.subscriptions(q), queryFn: () => api.admin.subscriptions(q), placeholderData: (prev) => prev });
export const useAdminSubscription = (id: string) => useQuery({ queryKey: aqk.subscription(id), queryFn: () => api.admin.subscription(id) });
export const useAdminPlans = () => useQuery({ queryKey: aqk.plans, queryFn: api.admin.plans });
export const useAdminAi = (q: AiQuery) => useQuery({ queryKey: aqk.ai(q), queryFn: () => api.admin.ai(q), placeholderData: (prev) => prev, retry: false });
export const useAdminSystem = () => useQuery({ queryKey: aqk.system, queryFn: api.admin.system });
export const useAdminJobs = (q: JobsQuery) => useQuery({ queryKey: aqk.jobs(q), queryFn: () => api.admin.jobs(q), placeholderData: (prev) => prev });
export const useAdminSettings = () => useQuery({ queryKey: aqk.settings, queryFn: api.admin.settings });
export const useAdminStaff = () => useQuery({ queryKey: aqk.staff, queryFn: api.admin.staff });
export const useAdminAudit = (q: AdminAuditQuery) => useQuery({ queryKey: aqk.audit(q), queryFn: () => api.admin.audit(q), placeholderData: (prev) => prev });

/** Does the signed-in staff member's role include this permission? (false while loading; the server checks anyway) */
export function useAllowed(permission: AdminPermission): boolean {
  return !!useAdminMe().data?.permissions.includes(permission);
}

export const allowed = (me: AdminMe | undefined, permission: AdminPermission) => !!me?.permissions.includes(permission);

/** An admin change: runs it, says it worked (or why not), refreshes the data: the admin's, and (AD2) what a change here
 *  moves elsewhere in this browser (prices on the pricing page, the free trial, banners). */
export function useAdminChange<V, R>(fn: (v: V) => Promise<R>, opts: { done?: string | ((r: R, v: V) => string); onDone?: (r: R, v: V) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, v) => {
      void qc.invalidateQueries();
      const msg = typeof opts.done === "function" ? opts.done(r, v) : opts.done;
      if (msg) toast.success(msg);
      opts.onDone?.(r, v);
    },
    onError: (e) => {
      // a two-step check that ran out: the admin frame asks for a code again
      if (e instanceof ApiError && e.fields?.twoFactor) void qc.invalidateQueries({ queryKey: aqk.me });
    },
  });
}

/** The error text of a failed change (shown in its dialog). */
export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
