/* (X1, owner decision 2026-12-21) The browser route on the server side: a PlatformAdapter for any plug-in whose
   manifest lists the `browser` route. Instead of calling the platform's API it writes a browser job (browser_jobs),
   wakes the API's socket gateway, and waits for the extension's answer in the database. The engine's publish job is
   unchanged around it: the six steps, the lease, the checkpoint before the post button, `findExisting` (the extension's
   "check" mode) after an unknown outcome, the four error classes, retries and the audit.

   Picking a browser: an online device linked to the workspace whose last account scan holds the account (else one
   that hasn't scanned yet). None online, the workspace paused, or the kill switch off → a WAIT code: the job waits
   without using a try and fails after the grace window with a clear sentence (engine `browserWait`).

   (LI1) A platform whose only route is the browser goes this way whatever the workspace chose for the others, and on a
   server without the browser route it waits as switched off: never a stand-in's made-up post. */
import { createHash } from "node:crypto";
import type { BrowserRouteConfig } from "@contentbee/config";
import { browserRepo, publishingRepo, withSystem, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { formatOn } from "@contentbee/shared/platforms/formats";
import { registry } from "@contentbee/shared/platforms/registry";
import type { ConnectedAccount, PlatformAdapter, PlatformId, PlatformPost, PostMetrics, PublishResult, PublishRoute } from "@contentbee/shared/platforms/types";
import { extensionKnows, parseResult, type BrowserPlatform, type ErrorCode, type JobBody, type PublishData } from "@contentbee/shared/rules/browser-protocol";
import { deviceOnline, errorOutcome, metricsFromPage, noticeAccepted, platformRoute, routeOf, waitText, type WaitCode } from "@contentbee/shared/rules/browser-route";
import type { Engine } from "./deps";

export type BrowserDeps = {
  config: BrowserRouteConfig;
  /** Tells the API's socket gateway that a job is waiting (Redis pub/sub between processes; a direct call in one). */
  wake?: (workspaceId: string) => void;
  /** How often a waiting step reads its job's answer (default 500 ms). */
  pollMs?: number;
  /** Tests: shorter pickup and answer limits (real milliseconds). */
  pickupMs?: number;
  timeoutMs?: Partial<Record<JobBody["kind"], number>>;
};

/** How long each kind may take once a browser has it (the extension's own limits are shorter). */
export const BROWSER_TIMEOUT_MS = { publish: 10 * 60_000, readMetrics: 3 * 60_000, listAccounts: 4 * 60_000, ping: 30_000, readTrends: 20 * 60_000, readInsights: 20 * 60_000, readComments: 20 * 60_000, postReply: 3 * 60_000 } as const;
/** How long a job waits for a browser to take it before it counts as "no browser online". */
export const BROWSER_PICKUP_MS = 90_000;

/** (X1 round 9) The code of a browser post that was pressed but not confirmed: held for a person. */
export const NEEDS_CHECK = "needs_check";
export const needsCheckText = (platform: string) => `We pressed Publish on ${platform} but couldn't confirm the post. Check your page, then choose “It's there” or “Post again”.`;
/** The browser job key of a publish job's n-th dispatch (the first keeps the job's own key). */
export const dispatchKey = (key: string, n: number) => (n <= 1 ? key : `${key}:d${n}`);

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Thrown by metrics when no browser can read the page now (the metrics job retries; the daily sweep re-adds it). */
export class BrowserUnavailable extends Error {
  constructor(readonly code: string) {
    super(`browser unavailable: ${code}`);
    this.name = "BrowserUnavailable";
  }
}

/** The workspace's route (its setting, else the server default) for one platform; (LI1) the platform's only route when
 *  it has one. */
export async function routeFor(e: Pick<Engine, "browser">, s: ScopedTx, platform: string): Promise<PublishRoute> {
  if (!e.browser) return platformRoute(platform, "api");
  const w = await workspacesRepo.getCurrent(s);
  return platformRoute(platform, routeOf(w?.publishRoute, e.browser.config.defaultRoute));
}

/** The adapter a workspace uses for a platform: the browser adapter on the browser route, else the plug-in's own. */
export async function adapterFor(e: Engine, s: ScopedTx, platform: string, accountId?: string | null): Promise<{ adapter: PlatformAdapter; route: PublishRoute }> {
  const route = await routeFor(e, s, platform);
  if (route === "browser") return { adapter: browserAdapter(e, s.workspaceId, platform, accountId ?? null), route };
  return { adapter: e.adapters.get(platform), route };
}

type Online = Awaited<ReturnType<typeof browserRepo.devices>>[number];

/** Why no browser can take a job right now, or the device to send it to (null = any online one). */
export async function pickDevice(e: Engine, s: ScopedTx, platform: string, externalId: string | null): Promise<{ wait: WaitCode } | { deviceId: string | null }> {
  if (!e.browser?.config.enabled) return { wait: "browser_off" };
  const w = await workspacesRepo.getCurrent(s);
  if (w?.browserPaused) return { wait: "browser_paused" };
  const now = e.leaseClock.now().getTime();
  const connected = (await browserRepo.devices(s)).filter((d) => deviceOnline(d, now));
  if (!connected.length) return { wait: "browser_offline" };
  // (LI1) a browser paired for a platform with its own notice isn't one for the others: the notice that covers this one
  // comes first, so nothing is opened (and no account of it is in the browser's list)
  if (!noticeAccepted(platform, w)) return { wait: "account_not_in_browser" };
  // (LI1) an older extension doesn't know every platform: it can't have this account
  const online = connected.filter((d) => extensionKnows(platform, d.extVersion));
  if (!online.length) return { wait: "account_not_in_browser" };
  if (!externalId) return { deviceId: online[0].id };
  const has = (d: Online) => (d.accounts as { platform: string; id: string }[]).some((a) => a.platform === platform && a.id === externalId);
  const withIt = online.find(has);
  if (withIt) return { deviceId: withIt.id };
  const unscanned = online.find((d) => !d.accountsAt);
  if (unscanned) return { deviceId: unscanned.id };
  return { wait: "account_not_in_browser" };
}

/** The account's second id (Facebook: the Page's asset id) from the browsers' last scans, the picked browser's first.
 *  Undefined when no scan holds one (an account found by an older extension: the driver asks to look again). */
export async function scannedAssetId(s: ScopedTx, platform: string, externalId: string, deviceId: string | null): Promise<string | undefined> {
  const rows = await browserRepo.devices(s);
  const ordered = [...rows.filter((d) => d.id === deviceId), ...rows.filter((d) => d.id !== deviceId)];
  for (const d of ordered) {
    const a = (d.accounts as browserRepo.DeviceAccount[]).find((x) => x.platform === platform && x.id === externalId && x.assetId);
    if (a?.assetId) return a.assetId;
  }
  return undefined;
}

type Answer = { state: "done"; data: unknown } | { state: "failed"; code: ErrorCode | string; stage: "before_submit" | "after_submit"; message: string } | { state: "nobody" } | { state: "slow" };

/** Puts a job in front of the browsers (or reuses the row for its key) and waits for its answer. */
export async function runBrowserJob(
  e: Engine,
  ws: string,
  j: { kind: JobBody["kind"]; key: string; platform?: string | null; socialAccountId?: string | null; deviceId: string | null; body: JobBody },
  opts: { reopen?: (row: browserRepo.JobRow) => boolean } = {},
): Promise<Answer> {
  const timeout = e.browser?.timeoutMs?.[j.kind] ?? BROWSER_TIMEOUT_MS[j.kind];
  const pickup = e.browser?.pickupMs ?? BROWSER_PICKUP_MS;
  // Deadlines stored on the job follow the lease clock (the gateway compares with it); the wait itself is real time.
  const now = () => e.leaseClock.now().getTime();
  const row = await withWorkspace(e.db, ws, async (s) => {
    const { row, fresh } = await browserRepo.createJob(s, { kind: j.kind, key: j.key, platform: j.platform ?? null, socialAccountId: j.socialAccountId ?? null, deviceId: j.deviceId, body: j.body, expiresAt: new Date(now() + pickup) });
    if (fresh) return row;
    if (row.state === "pending" || row.state === "sent" || (row.state === "done" && !(opts.reopen?.(row) ?? false))) return row;
    if (row.state === "failed" && row.errorStage === "after_submit" && !(opts.reopen?.(row) ?? false)) return row;
    return (await browserRepo.reopenJob(s, row.id, { body: j.body, deviceId: j.deviceId, expiresAt: new Date(now() + pickup) })) ?? row;
  });
  e.browser?.wake?.(ws);
  const started = Date.now();
  const poll = e.browser?.pollMs ?? 500;
  for (;;) {
    const cur = await withWorkspace(e.db, ws, (s) => browserRepo.getJob(s, row.id));
    if (!cur) return { state: "nobody" };
    if (cur.state === "done") return { state: "done", data: cur.result };
    if (cur.state === "failed") return { state: "failed", code: cur.errorCode ?? "internal", stage: cur.errorStage === "after_submit" ? "after_submit" : "before_submit", message: cur.errorMessage ?? "" };
    if (cur.state === "expired" || cur.state === "cancelled") return { state: "nobody" };
    if (cur.state === "pending" && Date.now() - started > pickup) {
      // Nobody took it: it ends expired (unless a browser took it just now).
      const gone = await withWorkspace(e.db, ws, (s) => browserRepo.expireJob(s, row.id, e.clock.now()));
      if (gone) return { state: "nobody" };
      continue;
    }
    if (Date.now() - started > timeout + pickup) return { state: "slow" };
    await new Promise((r) => setTimeout(r, poll));
  }
}

const tokenOf = (url: string | undefined) => (url ?? "").split("?")[0].split("/").pop() ?? "";

/** The browser adapter for one workspace and account. */
export function browserAdapter(e: Engine, ws: string, platform: string, accountId: string | null): PlatformAdapter {
  const base = e.adapters.get(platform);
  const manifest = registry.manifest(platform as PlatformId);
  const lang = "en";
  const wait = (code: WaitCode, account: string): PublishResult => ({ ok: false, publishId: "", reason: waitText(code, { platform, account, lang }), retryable: true, errorClass: "transient", code });
  const failed = (code: string, stage: "before_submit" | "after_submit", account: string): PublishResult => {
    const o = errorOutcome(code, stage, { platform, account, lang });
    return { ok: false, publishId: "", reason: o.reason, retryable: o.cls !== "permanent", errorClass: o.cls, code: o.code };
  };
  const ok = (d: PublishData): PublishResult => {
    const id = d.url ?? d.postId ?? "";
    return { ok: true, publishId: id, url: d.url ?? "", idempotent: !!d.repeated };
  };

  async function send(post: PlatformPost, account: ConnectedAccount, key: string, mode: "post" | "check", since?: string, personRepost = false): Promise<PublishResult | null> {
    // (X1 round 9, live double posts) Never a second post for one publish job unless a person chose "Post again":
    // any earlier dispatch that a browser took, posted, or stopped after the post button blocks a new one.
    if (mode === "post" && !personRepost) {
      const earlier = await withWorkspace(e.db, ws, (s) => browserRepo.maybePosted(s, key.replace(/:d\d+$/, "")));
      if (earlier.some((r) => r.key !== key)) return { ok: false, publishId: "", reason: needsCheckText(manifest.name), retryable: false, errorClass: "permanent", code: NEEDS_CHECK };
    }
    const pick = await withWorkspace(e.db, ws, async (s) => {
      const p = await pickDevice(e, s, platform, account.id);
      if ("wait" in p) return p;
      const withAsset = { ...p, assetId: await scannedAssetId(s, platform, account.id, p.deviceId) };
      if (mode === "check" || !accountId) return withAsset;
      // The daily cap per account: browser posts made (or on their way) in the last 24 hours, this key's own row excepted.
      const used = await browserRepo.postsSince(s, accountId, new Date(e.clock.now().getTime() - 864e5));
      const own = await browserRepo.jobByKey(s, "publish", key);
      const counted = own && ["pending", "sent", "done"].includes(own.state) ? used - 1 : used;
      if (counted >= e.browser!.config.dailyCap) return { wait: "cap" as const };
      return withAsset;
    });
    if ("wait" in pick) {
      if (pick.wait === "cap") return { ok: false, publishId: "", reason: errorOutcome("daily_cap", "before_submit", { platform, account: account.name, lang }).reason, retryable: true, errorClass: "transient", code: "daily_cap" };
      return wait(pick.wait, account.name);
    }
    const body: JobBody = {
      kind: "publish",
      platform: platform as BrowserPlatform,
      account: { id: account.id, name: account.name, handle: account.handle ?? "", ...(pick.assetId ? { assetId: pick.assetId } : {}) },
      // (LI1) the platform's own name for it (a Reel is an ordinary video where there are no Reels)
      format: formatOn(manifest, post.format) ?? post.format,
      caption: post.caption,
      media: post.media.filter((m) => m.url).map((m) => ({ token: tokenOf(m.url), kind: m.kind === "video" ? "video" : "image", mime: `${m.kind === "video" ? "video" : "image"}/${m.type || (m.kind === "video" ? "mp4" : "jpeg")}`, name: `${m.kind}-${(m.mediaId ?? "file").slice(-8)}`, bytes: Math.round(m.sizeMB * 1_000_000) })),
      mode,
      ...(since ? { since } : {}),
    };
    const a = await runBrowserJob(e, ws, { kind: "publish", key, platform, socialAccountId: accountId, deviceId: pick.deviceId, body }, {
      // A stored "posted" answer for this key is reused (never a second post) and a post stopped after the post button
      // is never sent again (round 9); a stored "not found" check is asked again.
      reopen: () => mode === "check",
    });
    if (a.state === "nobody") return wait("browser_offline", account.name);
    if (a.state === "slow") return failed("timeout", "after_submit", account.name);
    if (a.state === "failed") {
      if (a.code === "paused") return wait("paused", account.name);
      if (a.code === "daily_cap") return failed("daily_cap", "before_submit", account.name);
      return failed(a.code, a.stage, account.name);
    }
    const data = parseResult("publish", a.data) as PublishData | null;
    if (!data) return failed("internal", mode === "post" ? "after_submit" : "before_submit", account.name);
    if (mode === "check") return data.found ? ok(data) : null;
    if (!data.found) return failed("ui_changed", "after_submit", account.name);
    return ok(data);
  }

  return {
    manifest,
    connect: async () => {
      throw new Error("On the browser route accounts are linked from the extension (Settings → Accounts → Connect your browser).");
    },
    handleCallback: async () => {
      throw new Error("On the browser route accounts are linked from the extension.");
    },
    refresh: async () => ({ state: "ok", expiresAt: null }),
    disconnect: async () => {},
    validate: (post) => {
      const v = base.validate(post);
      const formats = manifest.browser?.formats ?? [];
      if (!formats.includes(formatOn(manifest, post.format) ?? post.format)) {
        const issue = { code: "unsupported_format", message: errorOutcome("unsupported_format", "before_submit", { platform, account: "", lang }).reason, severity: "error" as const };
        return { ok: false, issues: [...v.issues, issue] };
      }
      return v;
    },
    prepareMedia: async (post) => ({ postId: post.id, items: post.media.filter((m) => m.url).map((m) => ({ ...m, url: m.url! })) }),
    publish: (post, account, jobKey, ctx) => send(post, account, jobKey, "post", undefined, !!ctx?.personRepost).then((r) => r ?? failed("ui_changed", "after_submit", account.name)),
    findExisting: (post, account, jobKey, ctx) => send(post, account, `${jobKey}:check:${ctx?.calledAt ?? "x"}`, "check", ctx?.calledAt),
    status: async () => "published",
    metrics: async (postRef: string, account?: ConnectedAccount): Promise<PostMetrics> => {
      if (!account) throw new BrowserUnavailable("no_account");
      const pick = await withWorkspace(e.db, ws, (s) => pickDevice(e, s, platform, account.id));
      if ("wait" in pick) throw new BrowserUnavailable(pick.wait);
      const day = new Date(e.clock.now().getTime()).toISOString().slice(0, 10);
      const a = await runBrowserJob(e, ws, {
        kind: "readMetrics",
        key: `metrics:${sha256(postRef).slice(0, 24)}:${day}`,
        platform,
        socialAccountId: accountId,
        deviceId: pick.deviceId,
        body: { kind: "readMetrics", platform: platform as BrowserPlatform, account: { id: account.id, name: account.name, handle: account.handle ?? "" }, postId: postRef.slice(0, 200), url: postRef },
      }, { reopen: (row) => row.state !== "done" });
      if (a.state !== "done") throw new BrowserUnavailable(a.state === "failed" ? String(a.code) : a.state);
      const d = parseResult("readMetrics", a.data);
      if (!d) throw new BrowserUnavailable("invalid");
      return { ...metricsFromPage(d), ...({ fromPage: d } as object) } as PostMetrics;
    },
  };
}

/** A browser came online (or a workspace resumed): publish jobs waiting for a browser run again now, not at their
 *  next poll. Returns how many were handed to the queue. */
export async function wakeBrowserWaiting(e: Engine, workspaceId: string): Promise<number> {
  const jobs = await withWorkspace(e.db, workspaceId, async (s) => {
    const queued = await publishingRepo.queuedWaitingForBrowser(s);
    const out: { jobId: string; seq: number }[] = [];
    for (const j of queued) {
      const c = (j.checkpoint ?? {}) as publishingRepo.Checkpoint;
      const seq = (c.seq ?? 1) + 1;
      const row = await publishingRepo.update(s, j.id, { runAt: e.clock.now(), checkpoint: { ...c, seq } }, ["queued"]);
      if (row) out.push({ jobId: j.id, seq });
    }
    return out;
  });
  for (const j of jobs) await e.queue.publish({ workspaceId, jobId: j.jobId, seq: j.seq }, 0);
  return jobs.length;
}

/** Housekeeping for the gateway's loop: pending jobs past their pickup time expire; devices left "connected" by a
 *  stopped API go offline; (R1) trend reads (and R2 insights reads) never answered end as a timeout. */
export async function browserHousekeeping(e: Pick<Engine, "systemDb" | "leaseClock">): Promise<{ expired: number; stale: number; trendTimeouts: number }> {
  const now = e.leaseClock.now();
  return withSystem(e.systemDb, async (s) => ({
    expired: await browserRepo.expireJobs(s, now),
    stale: await browserRepo.markStale(s, new Date(now.getTime() - 2 * 60_000)),
    // (R4) comment reads too (the same timeout as trend reads)
    trendTimeouts: await browserRepo.timeoutTrendReads(s, new Date(now.getTime() - BROWSER_TIMEOUT_MS.readTrends - 60_000), now),
  }));
}
