/* Readiness checks: is Postgres, Redis and object storage reachable? (specs/backend/architecture.md §6)
   Checks are plain async functions so tests can pass fakes. They throw when the dependency is down. */
import { Redis } from "ioredis";
import pg from "pg";
import type { Config } from "@contentbee/config";

export type Check = () => Promise<void>;
export type Checks = Record<string, Check>;

export type RealChecks = { checks: Checks; close: () => Promise<void> };

export function createChecks(config: Config): RealChecks {
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 2, connectionTimeoutMillis: 2000 });
  // The pool emits "error" for idle clients; without a listener that would crash the process.
  pool.on("error", () => {});

  const redis = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 2000, enableOfflineQueue: false });
  redis.on("error", () => {});

  return {
    checks: {
      postgres: async () => {
        await pool.query("select 1");
      },
      redis: async () => {
        if (redis.status === "wait" || redis.status === "end") await redis.connect().catch(() => {});
        const pong = await redis.ping();
        if (pong !== "PONG") throw new Error("redis did not answer PONG");
      },
      storage: async () => {
        // Any HTTP answer means the endpoint is reachable (credentials are checked by the media code in B5).
        await fetch(config.storage.endpoint, { method: "HEAD", signal: AbortSignal.timeout(2000) });
      },
    },
    close: async () => {
      await Promise.allSettled([pool.end(), redis.quit()]);
    },
  };
}

export type CheckResult = { ok: boolean; ms: number };

/** Runs every check in parallel with a timeout. Never exposes error text (it can contain hostnames or credentials). */
export async function runChecks(checks: Checks, timeoutMs = 2500): Promise<Record<string, CheckResult>> {
  const entries = await Promise.all(
    Object.entries(checks).map(async ([name, check]): Promise<[string, CheckResult]> => {
      const start = performance.now();
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          check(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
          }),
        ]);
        return [name, { ok: true, ms: Math.round(performance.now() - start) }];
      } catch {
        return [name, { ok: false, ms: Math.round(performance.now() - start) }];
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return Object.fromEntries(entries);
}
