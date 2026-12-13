/* The server's platform adapters. B7: every platform in the registry publishes through the mock adapter (so the whole
   engine is proven before real platforms). B8 registers the real Facebook and Instagram adapters from
   @contentbee/platforms-server in their place; nothing else changes (plugin-contract.md). */
import { createMockAdapter } from "@contentbee/shared/platforms/mock/adapter";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformAdapter, PlatformId } from "@contentbee/shared/platforms/types";

export type Adapters = {
  get(platform: string): PlatformAdapter;
  register(adapter: PlatformAdapter): void;
};

/** One adapter per manifest (mock for all of them until real ones are registered). `now` is the clock the mock uses for
 *  token ends. */
export function createAdapters(opts: { now?: () => number } = {}): Adapters {
  const map = new Map<string, PlatformAdapter>();
  for (const m of registry.all()) map.set(m.id, createMockAdapter(m, { now: opts.now }));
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
