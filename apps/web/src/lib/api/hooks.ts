"use client";
/* TanStack Query hooks over the API client. Pages add their own hooks here as chunks are built. */
import { CHECKOUT_TEXT, READ_ONLY_TEXT, type Gate } from "@contentbee/shared/rules/billing";
import { ADMIN_TEXT } from "@contentbee/shared/rules/admin-permissions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import type { LiveEvent } from "@contentbee/shared/contract";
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
/** (B11a) Is a plan feature on here (Growth's, or Agency's client workspaces)? Unknown yet: on (the server checks). */
export const useGate = (gate: Gate) => {
  const access = useWorkspace().data?.access;
  return !access || access.gates.includes(gate);
};
/** (B11a fix 2) Why changes are refused here now, in the server's own words: read-only (the plan ended) or no card yet.
 *  Null when they aren't, and while loading (the server still checks every write). */
export const useWriteBlock = (): string | null => {
  const ws = useWorkspace().data;
  // (AD1) suspended by ContentBee staff: nothing changes until they restore it
  if (ws?.suspended) return ADMIN_TEXT.suspendedWorkspace;
  const access = ws?.access;
  if (!access?.readOnly) return null;
  return access.state === "checkout" ? CHECKOUT_TEXT : READ_ONLY_TEXT;
};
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

/** Live updates (real API): the workspace's event stream refreshes what changed. Events carry ids only, so the
 *  pages refetch through the normal calls (a burst of events makes one refetch). The mock has no stream. */
export function useLiveUpdates() {
  const qc = useQueryClient();
  const ws = useWorkspace().data?.id;
  useEffect(() => {
    if (!api.publishing.serverRuns || !ws) return;
    const due = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const KEYS: Record<LiveEvent["type"], string[]> = {
      "post.updated": ["posts", "jobs"],
      "job.updated": ["jobs", "posts"],
      "account.updated": ["accounts", "posts", "jobs"],
      "notification.created": ["notifications"],
      // AI jobs are followed by the page that started them (useAiJob); usage moves after each one. (A8) A video's
      // render is a job too: the studio's project (its progress, then the video) refreshes with it.
      "ai.progress": ["aiJob", "video"],
      "ai.done": ["aiJob", "aiUsage", "video"],
      "ai.failed": ["aiJob", "aiUsage", "video"],
    };
    const stop = api.publishing.live((e) => {
      for (const k of KEYS[e.type] ?? []) due.add(k);
      timer ??= setTimeout(() => {
        timer = undefined;
        for (const k of due) void qc.invalidateQueries({ queryKey: [k] });
        due.clear();
      }, 150);
    });
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, [qc, ws]);
}
