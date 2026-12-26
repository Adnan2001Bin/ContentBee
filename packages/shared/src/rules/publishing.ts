/* The publishing engine's rules (specs/backend/jobs.md §3–§5), as pure functions the worker, the API and the tests share:
   what the scheduler does with a due post, what happens after a failed try, quiet hours, account health and a post's
   status from its platform jobs. No I/O, no clock: callers pass the times. */
import type { Format, MediaRef, PublishErrorClass, PublishResult } from "../platforms/types";
import type { AccountHealth, PostStatus, PublishJobState } from "../types";
import { BRAND } from "../brand";

/** Waits before the automatic retries of a transient failure: 30 s → 2 min → 10 min (architecture §15). */
export const RETRY_DELAYS_MS: readonly number[] = [30_000, 120_000, 600_000];
/** A post more than this late (the server was down) is not published silently: it fails with "It missed its time". */
export const GRACE_MS = 2 * 60 * 60_000;
/** A worker holds a job this long; it extends the lease while it works. An expired lease means the worker died. */
export const LEASE_MS = 2 * 60_000;
/** The platform's processing step gives up after this long. */
export const PROCESSING_LIMIT_MS = 20 * 60_000;
/** An account whose access ends within this many days shows "Ends in N days" (and the token job refreshes it). */
export const TOKEN_WARN_DAYS = 7;
/** Metric windows after publishing (B10 rolls them up). */
export const METRIC_WINDOWS = [
  { window: "1h", afterMs: 60 * 60_000 },
  { window: "24h", afterMs: 24 * 60 * 60_000 },
  { window: "7d", afterMs: 7 * 24 * 60 * 60_000 },
] as const;

/** What each of the six steps says while it runs (the queue page shows it). */
export const STEP_NOTES = ["Checking the account", "Preparing the media", "Uploading", "Processing", "Publishing", "Confirming"] as const;

/** (B8) The codes an adapter answers when the platform asks us to slow down: for one account, or for the whole app.
 *  The engine waits (no try used) for `retryAfterMs`, else for the default. */
export const RATE_LIMITED = { account: "rate_limited", app: "app_rate_limited", defaultWaitMs: 5 * 60_000 } as const;

export const MISSED_TEXT = `It missed its time while ${BRAND.name} was offline. Nothing was posted.`;
export const STOPPED_TEXT = "Stopped. We will not retry by ourselves.";

type Failure = Extract<PublishResult, { ok: false }>;

/** The class of a failed publish: the adapter's own, else transient when it can be retried. */
export const errorClassOf = (r: Pick<Failure, "errorClass" | "retryable">): PublishErrorClass => r.errorClass ?? (r.retryable ? "transient" : "permanent");

export type AfterFailure =
  | { action: "retry"; delayMs: number } // try again later (a transient failure)
  | { action: "check"; delayMs: number } // we don't know if it posted: look for it before trying again
  | { action: "fail" } // stop; the owner sees why and the fix buttons
  | { action: "hold" }; // the login ended: on hold until reconnected

/** jobs.md §5. `tries` = automatic tries in this cycle, this one included (a manual Retry starts a new cycle). */
export function afterFailure(cls: PublishErrorClass, tries: number, retryAfterMs = 0, delays: readonly number[] = RETRY_DELAYS_MS): AfterFailure {
  if (cls === "auth") return { action: "hold" };
  if (cls === "permanent") return { action: "fail" };
  if (tries > delays.length) return { action: "fail" };
  const delayMs = Math.max(delays[tries - 1] ?? 0, retryAfterMs);
  return cls === "unknown" ? { action: "check", delayMs } : { action: "retry", delayMs };
}

/* ---------- quiet hours ---------- */
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

/** Is a wall time ("…THH:mm" or "HH:mm") inside quiet hours from–to? The window may cross midnight (22:00–07:00). */
export function inQuiet(wall: string, from: string | null | undefined, to: string | null | undefined): boolean {
  if (!from || !to || from === to) return false;
  const t = minutes(wall.length > 5 ? wall.slice(11, 16) : wall);
  const f = minutes(from);
  const e = minutes(to);
  return f < e ? t >= f && t < e : t >= f || t < e;
}

/** Minutes from a wall time to the end of quiet hours (0 when not inside them). */
export function minutesToQuietEnd(wall: string, from: string | null | undefined, to: string | null | undefined): number {
  if (!inQuiet(wall, from, to)) return 0;
  const t = minutes(wall.length > 5 ? wall.slice(11, 16) : wall);
  const e = minutes(to!);
  return (e - t + 24 * 60) % (24 * 60);
}

/* ---------- the scheduler's decision for one due platform version ---------- */
export type DueInput = {
  nowMs: number;
  scheduledMs: number;
  /** Wall times in the workspace (for quiet hours). */
  nowWall: string;
  scheduledWall: string;
  /** Approved by Autopilot (quiet hours apply), not by a person. */
  autopilot: boolean;
  quiet: { from: string | null; to: string | null } | null;
  /** The account can post: connected and its access has not ended. */
  accountOk: boolean;
  /** The account's posts in the last 24 h (published, plus the ones already on their way) and the platform's limit.
   *  Autopilot's own "max a day" is applied when Autopilot approves (B6), not here. */
  usedLast24h: number;
  platformLimit?: number;
};

export type DueAction =
  | { kind: "publish" }
  | { kind: "hold" } // the login ended: on hold, no job
  | { kind: "missed" } // more than the grace window late
  | { kind: "wait"; why: "quiet" | "cap"; minutes?: number }; // stays scheduled; a later tick takes it

/** jobs.md §3.1. Waiting for room under the platform's limit or for quiet hours to end is ContentBee's own choice, so
 *  it never turns a post into "missed": the grace window counts from when the post could first go out (for an
 *  Autopilot post timed inside quiet hours, the end of them). Only lateness we didn't choose (the server was down) does. */
export function dueAction(i: DueInput): DueAction {
  if (!i.accountOk) return { kind: "hold" };
  if (i.platformLimit != null && i.usedLast24h >= i.platformLimit) return { kind: "wait", why: "cap" };
  const quiet = i.autopilot && i.quiet ? i.quiet : null;
  if (quiet && inQuiet(i.nowWall, quiet.from, quiet.to)) return { kind: "wait", why: "quiet", minutes: minutesToQuietEnd(i.nowWall, quiet.from, quiet.to) };
  const couldGoAt = i.scheduledMs + (quiet ? minutesToQuietEnd(i.scheduledWall, quiet.from, quiet.to) * 60_000 : 0);
  if (i.nowMs - couldGoAt > GRACE_MS) return { kind: "missed" };
  return { kind: "publish" };
}

/* ---------- accounts ---------- */
/** Health shown on the accounts page: needs reconnect when the login ended or the platform refused it, expiring inside the warning window. */
export function accountHealth(status: string, tokenExpiresMs: number | null, nowMs: number): AccountHealth {
  if (status === "needs_reconnect") return "needs_reconnect";
  if (tokenExpiresMs == null) return "connected";
  if (tokenExpiresMs <= nowMs) return "needs_reconnect";
  return tokenExpiresMs - nowMs < TOKEN_WARN_DAYS * 864e5 ? "expiring" : "connected";
}

/** Can the account post at a time? (connected and its access still valid then). */
export const accountCanPost = (status: string, tokenExpiresMs: number | null, atMs: number) => status === "connected" && (tokenExpiresMs == null || tokenExpiresMs > atMs);

/* ---------- a post's status from its jobs ---------- */
/** One state per platform of the post (the newest job each). Null = still going (or nothing to decide yet). */
export function postStatusFromJobs(states: PublishJobState[]): Extract<PostStatus, "published" | "failed" | "reconnect"> | null {
  if (!states.length) return null;
  if (states.some((s) => s === "queued" || s === "publishing")) return null;
  if (states.every((s) => s === "published")) return "published";
  if (states.some((s) => s === "reconnect")) return "reconnect";
  return "failed";
}

/** The adapter's job key: the same key never posts twice (the idempotency key stored on the job). */
export const jobKeyFor = (postId: string, platform: string, version: number) => `pub-${postId}-${platform}-v${version}`;

/* ---------- what a platform receives ---------- */
/** Stand-in media for posts whose image or video the AI makes later (Phase 4): the shape the format needs. */
export function standInMedia(format: Format): MediaRef[] {
  switch (format) {
    case "text":
      return [];
    case "image":
      return [{ kind: "image", ratio: "4:5", sizeMB: 1.4, type: "jpeg" }];
    case "carousel":
      return [1, 2, 3].map(() => ({ kind: "image", ratio: "4:5", sizeMB: 1.2, type: "jpeg" }));
    default:
      return [{ kind: "video", ratio: "9:16", sizeMB: 24, type: "mp4", durationSec: 15 }];
  }
}

/** A stored file as the platform sees it. `smaller` = the Retry "Smaller image" copy (longest side 1080 px). */
export function mediaRefOf(f: { mime: string; bytes: number; width: number | null; height: number | null; durationMs: number | null }, smaller = false): MediaRef {
  const video = f.mime.startsWith("video/");
  const sub = f.mime.split("/")[1] ?? "";
  const scale = smaller && !video && f.width && f.height ? Math.min(1, 1080 / Math.max(f.width, f.height)) : 1;
  return {
    kind: video ? "video" : "image",
    ratio: f.width && f.height ? `${f.width}:${f.height}` : video ? "9:16" : "4:5",
    sizeMB: Math.round((f.bytes * scale * scale) / 10_000) / 100,
    type: sub === "jpg" ? "jpeg" : sub,
    ...(f.durationMs != null ? { durationSec: Math.round(f.durationMs / 1000) } : {}),
    ...(!video && f.width && f.height && scale === 1 ? { width: f.width, height: f.height } : {}),
  };
}

/** The caption a platform gets: its language's text (the platform's language, else the default, else any), then hashtags. */
export function captionFor(captions: Record<string, string>, hashtags: string[], lang: string): string {
  const text = captions[lang]?.trim() || Object.values(captions).find((c) => c?.trim())?.trim() || "";
  const tags = hashtags.filter(Boolean).map((t) => (t.startsWith("#") ? t : `#${t}`));
  return tags.length ? `${text}\n\n${tags.join(" ")}`.trim() : text;
}

/** A failed post's jobs (the Queue's failed card): the newest job per platform in `state` (failed or on hold), and of
 *  them the one whose last attempt is newest — the post's reason is that job's, so the card names its platform. Retry
 *  retries every job in `all`. Jobs come newest first per platform. When the post's reason matches exactly one job's
 *  last attempt, that job is the latest; otherwise the newest last attempt wins (a tie keeps the later one listed). */
export function failedJobsOf<J extends { platform: string; state: string; attempts: { n: number; at: string; result: string }[] }>(jobs: J[], state: string = "failed", reason?: string | null): { all: J[]; latest: J | null } {
  const seen = new Set<string>();
  const all: J[] = [];
  for (const j of jobs) {
    if (seen.has(j.platform)) continue;
    seen.add(j.platform);
    if (j.state === state) all.push(j);
  }
  // The post's own reason picks its job when it matches one (the server chose it the same way, to the second).
  const byReason = reason ? all.filter((j) => j.attempts.at(-1)?.result === reason) : [];
  if (byReason.length === 1) return { all, latest: byReason[0] };
  let latest: J | null = null;
  for (const j of all) {
    const at = j.attempts.at(-1)?.at ?? "";
    const best = latest?.attempts.at(-1)?.at ?? "";
    if (!latest || at >= best) latest = j;
  }
  return { all, latest };
}

/** A post that went out on some platforms and failed on others, in words: "Published on Facebook · Instagram failed"
 *  (on hold: "… · Instagram on hold"). Null when nothing went out (a plain failure says it already). Jobs come newest
 *  first per platform; names come from the platform registry through `nameOf`. */
export function platformOutcome<J extends { platform: string; state: string }>(jobs: J[], nameOf: (platform: string) => string, list: (names: string[]) => string = (n) => n.join(", ")): string | null {
  const seen = new Set<string>();
  const live: string[] = [];
  const failed: string[] = [];
  const held: string[] = [];
  for (const j of jobs) {
    if (seen.has(j.platform)) continue;
    seen.add(j.platform);
    if (j.state === "published") live.push(nameOf(j.platform));
    else if (j.state === "failed") failed.push(nameOf(j.platform));
    else if (j.state === "reconnect") held.push(nameOf(j.platform));
  }
  if (!live.length || (!failed.length && !held.length)) return null;
  return [`Published on ${list(live)}`, failed.length ? `${list(failed)} failed` : null, held.length ? `${list(held)} on hold` : null].filter(Boolean).join(" · ");
}
