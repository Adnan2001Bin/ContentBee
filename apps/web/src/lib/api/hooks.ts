"use client";
/* TanStack Query hooks over the API client. Pages add their own hooks here as chunks are built. */
import type { Gate } from "@contentbee/shared/rules/billing";
import { ADMIN_TEXT } from "@contentbee/shared/rules/admin-permissions";
import { STOPPED_TEXT, stoppedOf, type Stopped } from "@contentbee/shared/rules/workspace-state";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { LiveEvent } from "@contentbee/shared/contract";
import { registry, type FeatureSwitches } from "@contentbee/shared/platforms/registry";
import type { PlatformId, PlatformManifest } from "@contentbee/shared/platforms/types";
import { platformsInUse } from "@contentbee/shared/rules/workspace-platforms";
import { regionFmt, type RegionFmt } from "@contentbee/shared/rules/region";
import { can, type Action } from "@contentbee/shared/rules/roles";
import { viewAs } from "@/lib/view-as";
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
  announcements: ["system", "announcements"] as const,
  browser: ["browser"] as const,
};

export const useClock = () => useQuery({ queryKey: qk.clock, queryFn: api.clock.now });
export const useWorkspace = () => useQuery({ queryKey: qk.workspace, queryFn: api.workspace.get });
/** (B11a) Is a plan feature on here (Growth's, or Agency's client workspaces)? Unknown yet: on (the server checks). */
export const useGate = (gate: Gate) => {
  const access = useWorkspace().data?.access;
  return !access || access.gates.includes(gate);
};
/** Why nothing goes out of this workspace now: its plan ended, no card yet, or suspended by ContentBee staff (AD1).
 *  Null when it works as usual, and while loading. */
export const useStopped = (): Stopped | null => stoppedOf(useWorkspace().data);
/** (AD1) Is ContentBee staff looking at this screen as the customer? */
export const useViewingAs = (): boolean => useSyncExternalStore(viewAs.subscribe, viewAs.get, () => null) !== null;
/** (B11a fix 2) The one signal for "changes are off here": why they are refused now, in words for the screen (read-only,
 *  no card yet, suspended, or staff viewing as the customer). Null when they aren't, and while loading (the server still
 *  checks every write). Buttons use it through components/billing/write-guard.tsx. */
export const useWriteBlock = (): string | null => {
  const stopped = useStopped();
  const viewing = useViewingAs();
  if (viewing) return ADMIN_TEXT.viewAsOff;
  return stopped && STOPPED_TEXT[stopped];
};
export const useClients = () => useQuery({ queryKey: qk.clients, queryFn: api.clients.list });
export const useMe = () => useQuery({ queryKey: qk.me, queryFn: api.session.me });
/** Can the signed-in member do this? (lib/roles.ts). False while loading. */
export const useCan = (action: Action) => can(useMe().data?.role, action);
export const useMembers = () => useQuery({ queryKey: qk.members, queryFn: api.members.list });
export const useAccounts = () => useQuery({ queryKey: qk.accounts, queryFn: api.accounts.list });
/** (LI1) The platforms this workspace works with, in display order (rules/workspace-platforms.ts): every standard one, and
 *  an opt-in one once it has an account there. `seen`: platforms the screen's own data has, so a filter stays for posts
 *  made before an account was disconnected. `switches`: the workspace's feature switches. While the accounts load, the
 *  standard ones. Screens that offer a platform to connect (Accounts, onboarding) list `registry.enabled()` instead. */
export function useWorkPlatforms(o: { seen?: readonly string[]; switches?: FeatureSwitches } = {}): PlatformManifest[] {
  const { data } = useAccounts();
  const ids = platformsInUse((data ?? []).map((a) => a.platform), o.seen ?? [], registry.enabled({ switches: o.switches })).join(" ");
  return useMemo(() => ids.split(" ").filter(Boolean).map((id) => registry.manifest(id as PlatformId)), [ids]);
}
export const useProducts = () => useQuery({ queryKey: qk.products, queryFn: api.products.list });
export const useCampaigns = () => useQuery({ queryKey: qk.campaigns, queryFn: api.campaigns.list });
export const usePosts = (filter: PostFilter = {}) => useQuery({ queryKey: qk.posts(filter), queryFn: () => api.posts.list(filter) });
export const usePostCounts = () => useQuery({ queryKey: qk.postCounts, queryFn: api.posts.counts });
export const useResearch = () => useQuery({ queryKey: qk.research, queryFn: api.research.get });
export const useAnalytics = () => useQuery({ queryKey: qk.analytics, queryFn: api.analytics.get });
export const useCampaign = (id: string) => useQuery({ queryKey: qk.campaign(id), queryFn: () => api.campaigns.get(id), retry: false });
export const useJobs = () => useQuery({ queryKey: qk.jobs, queryFn: api.publishing.jobs });
/** (AD2) Messages from ContentBee staff for this workspace now; looked at again every few minutes while the app is open. */
export const useAnnouncements = () => useQuery({ queryKey: qk.announcements, queryFn: api.system.announcements, staleTime: 60_000, refetchInterval: 5 * 60_000 });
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
      // (LI1) also told when a comment came in or an approved reply went out (or didn't): the open Comments list follows
      "notification.created": ["notifications", "comments"],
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
