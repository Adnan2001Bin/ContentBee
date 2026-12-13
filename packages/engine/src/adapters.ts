/* The server's platform adapters: the mock for every manifest (B7), with the real ones from
   @contentbee/platforms-server (B8: Facebook and Instagram, when a Meta app is configured) in their place. Nothing
   else changes when a platform becomes real (plugin-contract.md). Without a Meta app (local work, e2e, the demo) the
   mock keeps standing in for Meta. */
import { createMockAdapter } from "@contentbee/shared/platforms/mock/adapter";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformAdapter, PlatformId } from "@contentbee/shared/platforms/types";

export type Adapters = {
  get(platform: string): PlatformAdapter;
  register(adapter: PlatformAdapter): void;
};

/** One adapter per manifest: `real` ones where given, the mock for the rest. `now` is the clock the mock uses for token
 *  ends. */
export function createAdapters(opts: { now?: () => number; real?: PlatformAdapter[] } = {}): Adapters {
  const map = new Map<string, PlatformAdapter>();
  for (const m of registry.all()) map.set(m.id, createMockAdapter(m, { now: opts.now }));
  for (const a of opts.real ?? []) map.set(a.manifest.id, a);
  return {
    get(platform) {
      const a = map.get(platform);
      if (!a) throw new Error(`No adapter for platform "${platform}"`);
      return a;
    },
    register(adapter) {
      map.set(adapter.manifest.id as PlatformId, adapter);
    },
  };
}
