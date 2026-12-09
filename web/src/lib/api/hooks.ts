"use client";
/* TanStack Query hooks over the API client. Pages add their own hooks here as chunks are built. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type PostFilter } from ".";

export const qk = {
  clock: ["clock"] as const,
  workspace: ["workspace"] as const,
  clients: ["clients"] as const,
  members: ["members"] as const,
  accounts: ["accounts"] as const,
  products: ["products"] as const,
  campaigns: ["campaigns"] as const,
  posts: (filter: PostFilter = {}) => ["posts", filter] as const,
  postCounts: ["posts", "counts"] as const,
  jobs: ["jobs"] as const,
  notifications: ["notifications"] as const,
  audit: ["audit"] as const,
};

export const useClock = () => useQuery({ queryKey: qk.clock, queryFn: api.clock.now });
export const useWorkspace = () => useQuery({ queryKey: qk.workspace, queryFn: api.workspace.get });
export const useClients = () => useQuery({ queryKey: qk.clients, queryFn: api.clients.list });
export const useMembers = () => useQuery({ queryKey: qk.members, queryFn: api.members.list });
export const useAccounts = () => useQuery({ queryKey: qk.accounts, queryFn: api.accounts.list });
export const useProducts = () => useQuery({ queryKey: qk.products, queryFn: api.products.list });
export const useCampaigns = () => useQuery({ queryKey: qk.campaigns, queryFn: api.campaigns.list });
export const usePosts = (filter: PostFilter = {}) => useQuery({ queryKey: qk.posts(filter), queryFn: () => api.posts.list(filter) });
export const usePostCounts = () => useQuery({ queryKey: qk.postCounts, queryFn: api.posts.counts });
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
