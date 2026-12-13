/* Test helpers for the engine: an engine on a test database with an in-memory queue and event bus, controllable
   clocks, and a fake platform that counts every post it creates (to prove "never twice"). */
import { FakeClock } from "@contentbee/config";
import type { Db } from "@contentbee/db";
import { manifest as mockManifest } from "@contentbee/shared/platforms/mock/manifest";
import { validateAgainstManifest } from "@contentbee/shared/platforms/validate";
import type { PlatformAdapter, PlatformManifest, PublishResult } from "@contentbee/shared/platforms/types";
import { createAdapters, type Adapters } from "./adapters";
import { engine, SimulatedCrash, type Engine, type EngineOptions, type MediaLinks } from "./deps";
import { MemoryEventBus } from "./events";
import { runPublishJob, type RunResult } from "./publish";
import { MemoryJobQueue } from "./queue";

export const TEST_KEYS = [{ id: "t1", key: Buffer.alloc(32, 1) }];

export type TestEngine = {
  e: Engine;
  queue: MemoryJobQueue;
  events: MemoryEventBus;
  clock: FakeClock;
  leaseClock: FakeClock;
  adapters: Adapters;
  /** Crash at this point on the next run (then the hook clears itself). */
  crashNext: (point: string) => void;
  /** Runs every queued publish job (and the ones they queue, up to `max` rounds); returns the results. With
   *  `workspaceId`, jobs of other workspaces (other tests sharing the database) are dropped, not run. */
  runAll: (max?: number, workspaceId?: string) => Promise<RunResult[]>;
};

export function makeTestEngine(db: Db, opts: { now?: string; options?: Partial<EngineOptions>; media?: MediaLinks } = {}): TestEngine {
  const clock = new FakeClock(opts.now ?? "2026-04-06T15:00:00Z");
  const leaseClock = new FakeClock(opts.now ?? "2026-04-06T15:00:00Z");
  const queue = new MemoryJobQueue();
  const events = new MemoryEventBus();
  const adapters = createAdapters({ now: () => clock.now().getTime() });
  let crash: string | null = null;
  const e = engine({
    db,
    clock,
    leaseClock,
    adapters,
    events,
    queue,
    tokenKeys: TEST_KEYS,
    ...(opts.media ? { media: opts.media } : {}),
    options: { workerId: "test-worker", processingPollMs: 0, ...opts.options },
    crashAt: (point) => {
      if (crash && point === crash) {
        crash = null;
        throw new SimulatedCrash(point);
      }
    },
  });
  return {
    e,
    queue,
    events,
    clock,
    leaseClock,
    adapters,
    crashNext: (p) => (crash = p),
    runAll: async (max = 20, workspaceId?: string) => {
      const results: RunResult[] = [];
      for (let i = 0; i < max; i++) {
        const refs = queue.drain().filter((r) => !workspaceId || r.workspaceId === workspaceId);
        if (!refs.length) break;
        for (const r of refs) results.push(await runPublishJob(e, r));
      }
      return results;
    },
  };
}

/** A platform like Facebook: no idempotency key, every publish call makes a new post. It can answer findExisting
 *  (it remembers which job made which post) unless `withFindExisting` is false, and it can fail on demand. */
export function fakePlatform(manifest: PlatformManifest = mockManifest, o: { withFindExisting?: boolean; idempotent?: boolean } = {}) {
  const created: { id: string; jobKey: string }[] = [];
  const failures: Extract<PublishResult, { ok: false }>[] = [];
  let n = 0;
  const adapter: PlatformAdapter = {
    manifest,
    connect: async () => ({ redirectUrl: "https://fake.example/login", state: `fake-${++n}` }),
    handleCallback: async () => [],
    refresh: async () => ({ state: "ok", expiresAt: null }),
    disconnect: async () => {},
    validate: (p) => validateAgainstManifest(manifest, p),
    prepareMedia: async (p) => ({ postId: p.id, items: [] }),
    async publish(_post, _acc, jobKey) {
      const f = failures.shift();
      if (f) return f;
      if (o.idempotent) {
        const prev = created.find((c) => c.jobKey === jobKey);
        if (prev) return { ok: true, publishId: prev.id, url: `https://fake.example/${prev.id}`, idempotent: true };
      }
      const id = `post-${created.length + 1}`;
      created.push({ id, jobKey });
      return { ok: true, publishId: id, url: `https://fake.example/${id}`, idempotent: false };
    },
    status: async () => "published",
    metrics: async () => ({ reach: 1000, likes: 80, comments: 5, shares: 2, saves: 9 }),
  };
  if (o.withFindExisting !== false) {
    adapter.findExisting = async (_p, _a, jobKey) => {
      const c = created.find((x) => x.jobKey === jobKey);
      return c ? { ok: true, publishId: c.id, url: `https://fake.example/${c.id}`, idempotent: true } : null;
    };
  }
  return { adapter, created, failNext: (r: Extract<PublishResult, { ok: false }>) => failures.push(r) };
}
