/* What the engine needs, injected (so tests pass fakes and a controllable clock). */
import type { Clock, TokenKey } from "@contentbee/config";
import { systemClock } from "@contentbee/config";
import { workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { LEASE_MS, RETRY_DELAYS_MS } from "@contentbee/shared/rules/publishing";
import type { WallTime } from "@contentbee/shared/types";
import type { Adapters } from "./adapters";
import type { EventBus } from "./events";
import type { JobQueue } from "./queue";

export type Log = { info: (o: object, msg?: string) => void; warn: (o: object, msg?: string) => void; error: (o: object, msg?: string) => void };
const quiet: Log = { info: () => {}, warn: () => {}, error: () => {} };

export type EngineOptions = {
  /** Waits before automatic retries (30 s, 2 min, 10 min). */
  retryDelaysMs: readonly number[];
  /** How long a claim lasts without being extended. */
  leaseMs: number;
  /** A pause between the six steps so people can watch them (demo and e2e; 0 in production). */
  stepDelayMs: number;
  /** How often to ask the platform while it processes, and when to give up. */
  processingPollMs: number;
  processingLimitMs: number;
  /** When the account is busy with another job: try again after this long (no attempt used). */
  busyDelayMs: number;
  /** This worker's name in `claimed_by`. */
  workerId: string;
};

export const DEFAULT_OPTIONS: EngineOptions = {
  retryDelaysMs: RETRY_DELAYS_MS,
  leaseMs: LEASE_MS,
  stepDelayMs: 0,
  processingPollMs: 5_000,
  processingLimitMs: 20 * 60_000,
  busyDelayMs: 15_000,
  workerId: `worker-${process.pid}`,
};

export type EngineDeps = {
  /** The app login: every workspace's work runs in withWorkspace (cb_app, row-level security). */
  db: Db;
  /** The cb_system login for the few named cross-workspace queries (the tick, the reaper, token health). Default: db. */
  systemDb?: Db;
  /** The product clock: post times, attempts, notifications (pinned in e2e and the demo). */
  clock: Clock;
  /** Real time for leases (a pinned product clock must not stop leases from expiring). Default: the system clock. */
  leaseClock?: Clock;
  adapters: Adapters;
  events: EventBus;
  queue: JobQueue;
  tokenKeys: TokenKey[];
  log?: Log;
  options?: Partial<EngineOptions>;
  /** Test hook: called at named points of a publish run; throwing here simulates a crash (no clean-up runs). */
  crashAt?: (point: string) => void;
};

export type Engine = Required<Omit<EngineDeps, "options" | "crashAt" | "log">> & { log: Log; o: EngineOptions; crashAt: (point: string) => void };

export function engine(d: EngineDeps): Engine {
  return {
    ...d,
    systemDb: d.systemDb ?? d.db,
    leaseClock: d.leaseClock ?? systemClock,
    log: d.log ?? quiet,
    o: { ...DEFAULT_OPTIONS, ...(d.options ?? {}) },
    crashAt: d.crashAt ?? (() => {}),
  };
}

/** Thrown by the crashAt hook in tests: the run stops dead, like a killed process. */
export class SimulatedCrash extends Error {
  constructor(point: string) {
    super(`simulated crash at ${point}`);
    this.name = "SimulatedCrash";
  }
}

/** The workspace's time zone and "now" for one unit of work. */
export type Here = { s: ScopedTx; tz: string; now: Date; nowWall: WallTime; languages: { default: string; perPlatform: Record<string, string> } };

export async function here(s: ScopedTx, e: Pick<Engine, "clock">): Promise<Here> {
  const w = await workspacesRepo.getCurrent(s);
  const tz = w?.timezone || "UTC";
  const now = e.clock.now();
  return {
    s,
    tz,
    now,
    nowWall: instantToWallTime(now, tz),
    languages: { default: w?.defaultLanguage || w?.captionLanguages?.[0] || "en", perPlatform: (w?.languagePerPlatform as Record<string, string>) ?? {} },
  };
}

export const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());
