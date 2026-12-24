/* What the engine needs, injected (so tests pass fakes and a controllable clock). */
import type { Clock, TokenKey } from "@contentbee/config";
import { systemClock } from "@contentbee/config";
import { workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { LEASE_MS, RETRY_DELAYS_MS } from "@contentbee/shared/rules/publishing";
import type { WallTime } from "@contentbee/shared/types";
import type { Adapters } from "./adapters";
import type { BrowserDeps } from "./browser";
import type { EventBus } from "./events";
import type { JobQueue } from "./queue";
import { MemoryRateGate, type RateGate } from "./rate";

/** Public links to stored files for platforms that pull media (B8). The API and the worker build it from the media
 *  store; tests leave it out (the mock platform needs no files). */
export type MediaLinks = {
  /** A short-lived public URL for one file, as the platform should get it (its manifest's ratio and type; `smaller`
   *  = the Retry "Smaller image" copy). */
  url(workspaceId: string, mediaId: string, platform: string, opts: { smaller: boolean }): Promise<string>;
};

/** What people are told outside the app (B9: Telegram). The engine hands a notice over after its change is committed;
 *  the notifier decides who gets it (role, alert preferences, quiet hours) and never throws into the engine. */
export type Notice =
  | { kind: "approval_waiting"; postId: string }
  | { kind: "published"; postId: string }
  | { kind: "publish_failed"; postId: string }
  /** The first automatic retry of a platform's publish: it goes out later than planned. */
  | { kind: "publish_delayed"; postId: string; platform: string; retryAt: Date; reason: string }
  /** New idea posts were added to the plan (week planner, a campaign, filled slots). `by` = who or what made them;
   *  `exceptMemberId` = the person who pressed the button (they are looking at it already). */
  | { kind: "posts_planned"; count: number; what: string; by: string; link: string; exceptMemberId?: string | null }
  /** An account needs a new login: `daysLeft` > 0 = it ends soon, absent = it has ended (or was removed). */
  | { kind: "reconnect"; platform: string; daysLeft?: number }
  /** (A1) The workspace's AI budget passed 80% or 100% of a cap (sent once per period by the AI meter). */
  | { kind: "ai_budget"; scope: "day" | "month" | "global"; level: 80 | 100; text: string }
  /** (A4 fix) Autopilot couldn't write an idea post ahead of time (out of stock, a giveaway without details…): the
   *  post stays an idea; people who can edit it hear why, with a link to it. */
  | { kind: "autopilot_failed"; postId: string; reason: string; who?: string }
  /** (R0) About 1 hour before a browser post's time no browser that can post it is online: open the browser (or log in
   *  to the account there). Sent once per post and time. `platforms` = the platforms that can't go out; `account` = the
   *  account's name for `account_not_in_browser`. */
  | { kind: "browser_reminder"; postId: string; code: "browser_offline" | "account_not_in_browser"; platforms: string[]; account: string }
  /** (A8) A video asked for on Telegram ("New video") is ready, or couldn't be made: sent to that person's chat. */
  | { kind: "video_ready"; postId: string; memberId: string; ok: boolean; reason?: string }
  /** (AWP) ContentBee planned next week by itself (after the weekly research): a summary with the post count per
   *  platform and a link to that week on the calendar, to the approvers who keep "New posts were planned" on. */
  | { kind: "week_planned"; week: string; postIds: string[] }
  /** (R1) Trend reading stopped on a platform (a checkpoint, warning, login page or block): check the account in the
   *  browser, then resume in Settings → Trend reading. Sent once per stop. */
  | { kind: "trends_stopped"; platform: string; code: string; /** (R2) the read that stopped was the own insights; (R4) the comments */ what?: "insights" | "comments" }
  /** (R4) A new comment on an own post waits with a suggested reply (or a flag for a person): Approve / Edit / Skip. */
  | { kind: "comment_new"; commentId: string }
  /** (R4) An approved reply went out (`ok`) or didn't. */
  | { kind: "comment_reply"; commentId: string; ok: boolean }
  /** (R4) The posting rhythm dropped (once a week): the facts and a way out. */
  | { kind: "rhythm_drop"; text: string }
  /** (I1) A planned post needs the owner's photo or video before it can go out: an ask with a link to add it in the app
   *  (and "Approve as text post" when it waits for approval and a platform takes text). Sent once per post and time. */
  | { kind: "media_needed"; postId: string }
  /** (B11a) Billing: trial reminders, a failed or fixed payment, plan usage at 80% / 100%, read-only. To people who
   *  manage billing (alert key "billing"), with a link to the Billing page. */
  | { kind: "billing"; text: string; link?: string; label?: string };

export interface Notifier {
  notify(workspaceId: string, notice: Notice): Promise<void>;
}

export type Log = { info: (o: object, msg?: string) => void; warn: (o: object, msg?: string) => void; error: (o: object, msg?: string) => void };
const quiet: Log = { info: () => {}, warn: () => {}, error: () => {} };

export type EngineOptions = {
  /** Waits before automatic retries (30 s, 2 min, 10 min). */
  retryDelaysMs: readonly number[];
  /** How long a claim lasts without being extended. */
  leaseMs: number;
  /** How long a job waits when the platform's own posting allowance (quota) is used up, and how long a read quota is
   *  trusted (jobs.md §3.1: 10 minutes). */
  quotaWaitMs: number;
  quotaCacheMs: number;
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
  quotaWaitMs: 30 * 60_000,
  quotaCacheMs: 10 * 60_000,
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
  /** The platform rate gate (default: in memory; the worker passes the Redis one). */
  rate?: RateGate;
  /** Public media links for platforms that pull files (default: none, refs go to the adapter without a URL). */
  media?: MediaLinks;
  /** Messages outside the app (Telegram, B9). Default: none. */
  notifier?: Notifier;
  /** (X1) The browser route (the ContentBee extension). Missing: every workspace publishes through the API adapters. */
  browser?: BrowserDeps;
  log?: Log;
  options?: Partial<EngineOptions>;
  /** Test hook: called at named points of a publish run; throwing here simulates a crash (no clean-up runs). */
  crashAt?: (point: string) => void;
};

export type Engine = Required<Omit<EngineDeps, "options" | "crashAt" | "log" | "media" | "notifier" | "browser">> & {
  log: Log;
  browser: BrowserDeps | null;
  notifier: Notifier | null;
  o: EngineOptions;
  crashAt: (point: string) => void;
  media: MediaLinks | null;
  /** Live quotas read from platforms, per account, for `quotaCacheMs`. */
  quotas: Map<string, { at: number; used: number; limit: number }>;
};

export function engine(d: EngineDeps): Engine {
  return {
    ...d,
    systemDb: d.systemDb ?? d.db,
    leaseClock: d.leaseClock ?? systemClock,
    log: d.log ?? quiet,
    rate: d.rate ?? new MemoryRateGate(() => (d.leaseClock ?? systemClock).now().getTime()),
    media: d.media ?? null,
    notifier: d.notifier ?? null,
    browser: d.browser ?? null,
    quotas: new Map(),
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
