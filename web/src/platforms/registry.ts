import { manifest as facebook } from "./facebook/manifest";
import { manifest as instagram } from "./instagram/manifest";
import { manifest as linkedin } from "./linkedin/manifest";
import { createMockAdapter } from "./mock/adapter";
import { manifest as mock } from "./mock/manifest";
import { manifest as pinterest } from "./pinterest/manifest";
import { manifest as threads } from "./threads/manifest";
import { manifest as tiktok } from "./tiktok/manifest";
import type { PlatformAdapter, PlatformId, PlatformManifest, PlatformStatus } from "./types";
import { manifest as x } from "./x/manifest";
import { manifest as youtube } from "./youtube/manifest";

/* Adding a platform = add its folder and one line here. Nothing else in the app names a platform. */
const ALL: PlatformManifest[] = [facebook, instagram, tiktok, youtube, linkedin, threads, pinterest, x, mock].sort((a, b) => a.order - b.order);

/** Per-workspace feature switches: false hides a platform; true shows a beta platform to that workspace. */
export type FeatureSwitches = Partial<Record<PlatformId, boolean>>;

export type ListOptions = {
  /** Only these statuses (default: everything except "off"). */
  statuses?: PlatformStatus[];
  /** Include the dev/test-only mock platform (default false). */
  includeMock?: boolean;
  switches?: FeatureSwitches;
};

const adapters = new Map<PlatformId, PlatformAdapter>();

export const registry = {
  /** Manifests in display order, filtered by status and the workspace's feature switches. */
  list(opts: ListOptions = {}): PlatformManifest[] {
    const { statuses, includeMock = false, switches = {} } = opts;
    return ALL.filter((m) => {
      if (m.id === "mock" && !includeMock) return false;
      if (switches[m.id] === false) return false;
      if (m.status === "off") return statuses?.includes("off") ?? false;
      if (m.status === "beta" && switches[m.id] !== true) return false;
      return statuses ? statuses.includes(m.status) : true;
    });
  },
  /** Platforms the owner can use now: enabled, plus beta ones switched on for this workspace. */
  enabled(opts: Omit<ListOptions, "statuses"> = {}): PlatformManifest[] {
    return registry.list({ ...opts, statuses: ["enabled", "beta"] });
  },
  comingSoon(opts: Omit<ListOptions, "statuses"> = {}): PlatformManifest[] {
    return registry.list({ ...opts, statuses: ["coming_soon"] });
  },
  has(id: string): id is PlatformId {
    return ALL.some((m) => m.id === id);
  },
  manifest(id: PlatformId): PlatformManifest {
    const m = ALL.find((p) => p.id === id);
    if (!m) throw new Error(`Unknown platform: ${id}`);
    return m;
  },
  /** The adapter for a platform. In the frontend phase every platform uses the mock adapter. */
  get(id: PlatformId): PlatformAdapter {
    let a = adapters.get(id);
    if (!a) {
      a = createMockAdapter(registry.manifest(id));
      adapters.set(id, a);
    }
    return a;
  },
  /** Replace an adapter (the mock API wires fixture accounts into OAuth; tests swap adapters). */
  register(adapter: PlatformAdapter): void {
    adapters.set(adapter.manifest.id, adapter);
  },
  /** Drops cached adapters (demo reset, tests): publish results and open logins start fresh. */
  resetAdapters(): void {
    adapters.clear();
  },
  /** Every manifest, including mock and "off" ones (for the contract tests). */
  all(): PlatformManifest[] {
    return [...ALL];
  },
};

export type { PlatformAdapter, PlatformId, PlatformManifest };
