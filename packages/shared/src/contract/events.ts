/* Live updates (architecture.md §4, jobs.md §7). The worker and the API publish one of these per change to the
   workspace's channel; `GET /v1/events` streams them as server-sent events, and the web app refetches what changed.
   Events carry ids only, never content: the page reads the data through the normal (role-checked) routes. */

export const EVENTS_PATH = "/v1/events";

export type LiveEvent =
  | { type: "post.updated"; postId: string }
  | { type: "job.updated"; jobId: string; postId: string; state: string; step: number }
  | { type: "account.updated"; accountId: string }
  | { type: "notification.created" }
  /* AI jobs (specs/ai/architecture.md §5): progress 0–100, then done or failed; the page reads the result through
     `ai.job`. */
  | { type: "ai.progress"; jobId: string; pct: number }
  | { type: "ai.done"; jobId: string }
  | { type: "ai.failed"; jobId: string };

export type LiveEventType = LiveEvent["type"];
export const LIVE_EVENT_TYPES: readonly LiveEventType[] = ["post.updated", "job.updated", "account.updated", "notification.created", "ai.progress", "ai.done", "ai.failed"];

/** The Redis channel of a workspace. */
export const workspaceChannel = (workspaceId: string) => `ws:${workspaceId}`;
