/* (AD2) The admin's System health page: the background job queues in plain words, when a job counts as stuck, and what a
   failed job may show. Pure: the API reads the queues (apps/api admin/queues.ts), the mock and the page share the names. */

/** Every job queue, in the page's order (the API's test checks that none is missing). */
export const SYSTEM_QUEUES = [
  { name: "publish", label: "Publishing", what: "Sends posts to the platforms." },
  { name: "metrics", label: "Reading results", what: "Reads likes, comments and reach after a post went out." },
  { name: "scheduler", label: "Scheduler", what: "Hands over due posts every 30 seconds and frees jobs that hang." },
  { name: "tokens", label: "Login checks", what: "Checks connected accounts once a day." },
  { name: "maintenance", label: "Hourly work", what: "Clean-up, billing, weekly research and plans." },
  { name: "notify", label: "Telegram reports", what: "Sends daily and weekly reports." },
  { name: "ai", label: "AI work", what: "Writes posts, researches, plans." },
  { name: "telegram", label: "Telegram messages", what: "Answers what people send to the bot." },
] as const;
export type SystemQueue = (typeof SYSTEM_QUEUES)[number]["name"];
export const queueLabel = (name: string): string => SYSTEM_QUEUES.find((q) => q.name === name)?.label ?? name;

/** Ready to run for this long and still not started: nobody works on the queue. */
export const STUCK_WAITING_MS = 10 * 60_000;
/** Running for this long: the worker hangs (the longest normal job, a video, takes about 10 minutes). */
export const STUCK_RUNNING_MS = 30 * 60_000;

export type QueueJobTimes = {
  state: "waiting" | "delayed" | "active";
  /** When it was added (epoch ms), the wait it was given (from then on, or from its last try), when its last try started. */
  addedAt: number;
  delayMs: number;
  startedAt: number | null;
};

/** Since when a job could have been running (or has been running). In the future: its time hasn't come. */
export const jobSince = (j: QueueJobTimes): number => (j.startedAt ?? j.addedAt) + (j.state === "active" ? 0 : j.delayMs);

/** Is this job stuck? A job set for later counts once its time has passed (with no worker running, nothing starts it).
 *  A try after a failure counts from when the last try started, so it gets the longer limit. */
export function jobStuck(j: QueueJobTimes, now: number): boolean {
  const limit = j.state === "active" || j.startedAt !== null ? STUCK_RUNNING_MS : STUCK_WAITING_MS;
  return now - jobSince(j) > limit;
}

/* ---------- what a job shows ---------- */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
export const HIDDEN = "[hidden]";
export const JOB_REASON_MAX = 300;

/** The first line of an error, safe to show to staff: no tokens, keys, passwords, codes or email addresses. */
export function jobReason(text: string | null | undefined): string {
  const line = (text ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!line) return "No reason was kept.";
  const safe = line
    // user:password in a connection address
    .replace(/(\w+:\/\/)[^\s/@]+@/g, `$1${HIDDEN}@`)
    .replace(/\b(bearer|basic)\s+[^\s"',;]+/gi, `$1 ${HIDDEN}`)
    .replace(/\b((?:access|refresh|id|bot)?[_-]?token|secret|client[_-]?secret|password|passwd|api[_-]?key|authorization|signature)(["']?\s*[:=]\s*["']?)(?!\s)[^\s"'&,;)}]+/gi, `$1$2${HIDDEN}`)
    // a one-time code in an address (an error's own code, "code: 190", stays: it says what went wrong)
    .replace(/([?&](?:code|state)=)[^\s"'&,;)}]+/gi, `$1${HIDDEN}`)
    .replace(/[^\s@"'<>(/\]]+@[^\s@"'<>),;/]+\.[^\s@"'<>),;/]+/g, "[email]")
    // any other long random run (ids that are UUIDs stay readable)
    .replace(/[A-Za-z0-9_:-]{24,}/g, (run) => {
      const rest = run.replace(UUID, "");
      return rest.length >= 20 && /\d/.test(rest) && /[A-Za-z]/.test(rest) ? HIDDEN : run;
    });
  return safe.length > JOB_REASON_MAX ? `${safe.slice(0, JOB_REASON_MAX - 1).trimEnd()}…` : safe;
}

/** The ids a job may show (never its other data). */
const REF_KEYS = ["workspaceId", "jobId", "runId", "updateId", "window"] as const;
export const JOB_REF_LABELS: Record<string, string> = { workspaceId: "Workspace", jobId: "Publish job", runId: "AI job", updateId: "Telegram update", window: "Results after" };
export function jobRefs(data: unknown): Record<string, string> {
  const d = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const k of REF_KEYS) {
    const v = d[k];
    if ((typeof v === "string" || typeof v === "number") && /^[\w.:-]{1,64}$/.test(String(v))) out[k] = String(v);
  }
  return out;
}
