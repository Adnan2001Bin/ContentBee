"use client";
/* TanStack Query hooks over the API client. Pages add their own hooks here as chunks are built. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { regionFmt, type RegionFmt } from "@contentbee/shared/rules/region";
import { can, type Action } from "@contentbee/shared/rules/roles";
import { api, type PostFilter } from ".";

export const qk = {
  clock: ["clock"] as const,
  workspace: ["workspace"] as const,
  clients: ["clients"] as const,
  me: ["me"] as const,
  members: ["members"] as const,
  accounts: ["accounts"] as const,
  products: ["products"] as const,
  campaigns: ["campaigns"] as const,
  posts: (filter: PostFilter = {}) => ["posts", filter] as const,
  postCounts: ["posts", "counts"] as const,
  jobs: ["jobs"] as const,
  notifications: ["notifications"] as const,
  audit: ["audit"] as const,
  research: ["research"] as const,
  analytics: ["analytics"] as const,
  campaign: (id: string) => ["campaigns", id] as const,
};

export const useClock = () => useQuery({ queryKey: qk.clock, queryFn: api.clock.now });
export const useWorkspace = () => useQuery({ queryKey: qk.workspace, queryFn: api.workspace.get });
export const useClients = () => useQuery({ queryKey: qk.clients, queryFn: api.clients.list });
export const useMe = () => useQuery({ queryKey: qk.me, queryFn: api.session.me });
/** Can the signed-in member do this? (lib/roles.ts). False while loading. */
export const useCan = (action: Action) => can(useMe().data?.role, action);
export const useMembers = () => useQuery({ queryKey: qk.members, queryFn: api.members.list });
export const useAccounts = () => useQuery({ queryKey: qk.accounts, queryFn: api.accounts.list });
export const useProducts = () => useQuery({ queryKey: qk.products, queryFn: api.products.list });
export const useCampaigns = () => useQuery({ queryKey: qk.campaigns, queryFn: api.campaigns.list });
export const usePosts = (filter: PostFilter = {}) => useQuery({ queryKey: qk.posts(filter), queryFn: () => api.posts.list(filter) });
export const usePostCounts = () => useQuery({ queryKey: qk.postCounts, queryFn: api.posts.counts });
export const useResearch = () => useQuery({ queryKey: qk.research, queryFn: api.research.get });
export const useAnalytics = () => useQuery({ queryKey: qk.analytics, queryFn: api.analytics.get });
export const useCampaign = (id: string) => useQuery({ queryKey: qk.campaign(id), queryFn: () => api.campaigns.get(id), retry: false });
export const useJobs = () => useQuery({ queryKey: qk.jobs, queryFn: api.publishing.jobs });
export const useNotifications = () => useQuery({ queryKey: qk.notifications, queryFn: api.notifications.list });

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.notifications.markAllRead, onSuccess: () => qc.invalidateQueries({ queryKey: qk.notifications }) });
}

export function usePause() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (until: Parameters<typeof api.workspace.pause>[0]) => api.workspace.pause(until),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspace }),
  });
}

export function useResume() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.workspace.resume, onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspace }) });
}

/** Region formatters for the current workspace and demo clock (null until both load). */
export function useRegionFmt(): RegionFmt | null {
  const ws = useWorkspace();
  const clock = useClock();
  const region = ws.data?.region;
  const wall = clock.data?.wall;
  return useMemo(() => (region && wall ? regionFmt(region, wall) : null), [region, wall]);
}

/** Opens another workspace: every cached page refetches for it. */
export function useSwitchWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.clients.switchTo(id),
    onSuccess: () => qc.resetQueries(),
  });
}
