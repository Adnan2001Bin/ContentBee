/* The schedules (jobs.md §3): the tick that finds due posts, the reaper that takes back jobs from a dead worker, the
   daily token health check and the metric windows. Cross-workspace queries run as cb_system and return ids only; the
   work itself runs inside each workspace (cb_app). */
import { rebuildIn } from "./analytics";
import { accountsRepo, automationRepo, notificationsRepo, postsRepo, publishingRepo, systemRepo, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { registry } from "@contentbee/shared/platforms/registry";
import { accountCanPost, TOKEN_WARN_DAYS } from "@contentbee/shared/rules/publishing";
import { connectedWithSecret } from "./connected";
import { browserAdapter } from "./browser";
import { browserTexts } from "@contentbee/shared/rules/browser-texts";
import { here, type Engine } from "./deps";
import { approvedBy, flush, holdQueued, outbox, releaseOnHold, startPost, type StartResult } from "./publish";
import type { MetricsRef } from "./queue";

export type TickResult = { due: number; started: number; held: number; missed: number; waiting: number; requeued: number };

/** Finds due posts and starts them (§3.1), then hands queued jobs to the queue again in case Redis lost them (§1.1). */
export async function tick(e: Engine): Promise<TickResult> {
  const now = e.clock.now();
  const due = await withSystem(e.systemDb, (s) => systemRepo.duePosts(s, now));
  const r: TickResult = { due: due.length, started: 0, held: 0, missed: 0, waiting: 0, requeued: 0 };
  for (const d of due) {
    const out = outbox();
    try {
      const res = await withWorkspace(e.db, d.workspaceId, async (s): Promise<StartResult | null> => {
        const h = await here(s, e);
        const post = await postsRepo.get(s, d.postId);
        if (!post || !["approved", "scheduled"].includes(post.status)) return null;
        const rules = await automationRepo.rules(s);
        const autopilot = (await approvedBy(s, post.id)) === "autopilot";
        return startPost(e, h, post, { manual: false, autopilot, quiet: rules ? { from: rules.quietFrom, to: rules.quietTo } : null }, out);
      });
      await flush(e, d.workspaceId, out);
      if (!res) continue;
      r.started += res.started;
      r.held += res.held;
      r.missed += res.missed;
      if (res.waiting) r.waiting++;
    } catch (err) {
      e.log.error({ err, postId: d.postId }, "tick: could not start a post");
    }
  }
  r.requeued = await requeue(e);
  if (r.due) e.log.info({ ...r }, "tick");
  return r;
}

/** Every queued job goes to the queue with its current id (a no-op while it is already waiting there). */
export async function requeue(e: Engine): Promise<number> {
  const now = e.clock.now().getTime();
  const queued = await withSystem(e.systemDb, (s) => systemRepo.queuedJobs(s));
  for (const j of queued) await e.queue.publish({ workspaceId: j.workspaceId, jobId: j.jobId, seq: j.seq }, Math.max(0, (j.runAt?.getTime() ?? now) - now));
  return queued.length;
}

/** §4.4: a job whose lease ran out goes back to the queue. If the publish call may have happened, the job is marked
 *  outcome-unknown and its next run looks for the post first (it never just publishes again). */
export async function reap(e: Engine): Promise<number> {
  const leaseNow = e.leaseClock.now();
  const expired = await withSystem(e.systemDb, (s) => systemRepo.expiredLeases(s, leaseNow));
  let n = 0;
  for (const x of expired) {
    const seq = await withWorkspace(e.db, x.workspaceId, async (s) => {
      const job = await publishingRepo.get(s, x.jobId);
      if (!job || job.state !== "publishing" || !job.claimExpiresAt || job.claimExpiresAt >= leaseNow) return null;
      const c = (job.checkpoint ?? {}) as publishingRepo.Checkpoint;
      const unknown = !!c.publishCalledAt && !job.externalId;
      const next = (c.seq ?? 1) + 1;
      await publishingRepo.update(
        s,
        job.id,
        { state: "queued", step: 0, claimedBy: null, claimExpiresAt: null, outcomeUnknown: unknown || job.outcomeUnknown, note: "Picking up where it stopped", checkpoint: { ...c, seq: next } },
        ["publishing"],
      );
      return next;
    });
    if (seq == null) continue;
    n++;
    await e.queue.publish({ workspaceId: x.workspaceId, jobId: x.jobId, seq }, 0);
    e.log.warn({ jobId: x.jobId }, "reaper: took back a job from a stopped worker");
  }
  return n;
}

/** jobs.md §6 tokens: accounts whose access ends inside the warning window are refreshed; one that can't be refreshed
 *  and has ended is marked "needs reconnect" (notified once, not daily) and its queued jobs go on hold. */
export async function tokenHealth(e: Engine): Promise<{ refreshed: number; ended: number }> {
  const now = e.clock.now();
  const soon = await withSystem(e.systemDb, (s) => systemRepo.accountsEndingBefore(s, new Date(now.getTime() + TOKEN_WARN_DAYS * 864e5)));
  const r = { refreshed: 0, ended: 0 };
  for (const a of soon) {
    const out = outbox();
    try {
      await withWorkspace(e.db, a.workspaceId, async (s) => {
        const h = await here(s, e);
        const acc = await accountsRepo.get(s, a.accountId);
        if (!acc) return;
        const adapter = e.adapters.get(acc.platform);
        const ends = acc.tokenExpiresAt?.getTime() ?? null;
        const t = await adapter
          .refresh({ ...(await connectedWithSecret(e, s, acc, h.now)), token: { state: "expiring", expiresAt: acc.tokenExpiresAt?.toISOString() ?? null } })
          .catch(() => null);
        if (t && t.state === "ok") {
          await accountsRepo.refreshed(s, acc.id, t.expiresAt ? new Date(t.expiresAt) : null, h.now);
          await releaseOnHold(h, acc.platform, out);
          out.events.push({ type: "account.updated", accountId: acc.id });
          r.refreshed++;
          return;
        }
        if (accountCanPost(acc.status, ends, h.now.getTime())) {
          // Not ended yet: the page shows "Ends in N days"; Telegram is told a week before and on the last day (the
          // check runs once a day, so each happens once).
          const daysLeft = ends === null ? null : Math.ceil((ends - h.now.getTime()) / 864e5);
          if (daysLeft === TOKEN_WARN_DAYS || daysLeft === 1) out.notices.push({ kind: "reconnect", platform: acc.platform, daysLeft });
          return;
        }
        await accountsRepo.setStatus(s, acc.id, "needs_reconnect", h.now);
        await notificationsRepo.add(s, { kind: "token_expiring", text: `${registry.has(acc.platform) ? registry.manifest(acc.platform).name : acc.platform} access has ended. Reconnect it so posts can go out.`, link: "/app/accounts", at: h.now });
        await holdQueued(e, h, acc.platform, out);
        out.events.push({ type: "account.updated", accountId: acc.id }, { type: "notification.created" });
        out.notices.push({ kind: "reconnect", platform: acc.platform });
        r.ended++;
      });
      await flush(e, a.workspaceId, out);
    } catch (err) {
      e.log.error({ err, accountId: a.accountId }, "token health failed for an account");
    }
  }
  return r;
}

/** One metric window of a published job, then the analytics rebuild (B10). The 24-hour window also fills the queue
 *  page's "first results" line. */
export async function collectMetrics(e: Engine, ref: MetricsRef): Promise<boolean> {
  // (X1) The numbers are read outside the write transaction: a browser read can take a few minutes.
  const got = await withWorkspace(e.db, ref.workspaceId, async (s) => {
    const h = await here(s, e);
    const job = await publishingRepo.get(s, ref.jobId);
    if (!job || job.state !== "published" || !job.externalId) return null;
    const acc = job.socialAccountId ? await accountsRepo.get(s, job.socialAccountId) : null;
    return { job, conn: acc ? await connectedWithSecret(e, s, acc, h.now) : undefined };
  });
  if (!got) return false;
  const { job } = got;
  // (X1) A post made through the browser is read from its page in the browser (source "browser"): fewer numbers than
  // the platform's insights, stored as shown.
  const browser = (job.checkpoint as publishingRepo.Checkpoint | null)?.route === "browser" && !!e.browser;
  const adapter = browser ? browserAdapter(e, ref.workspaceId, job.platform, job.socialAccountId) : e.adapters.get(job.platform);
  const m = await adapter.metrics(job.externalId!, got.conn);
  return withWorkspace(e.db, ref.workspaceId, async (s) => {
    const h = await here(s, e);
    const added = await publishingRepo.addMetrics(s, { jobId: job.id, window: ref.window, takenAt: h.now, reach: m.reach, likes: m.likes, comments: m.comments, saves: m.saves, shares: m.shares, clicks: 0, raw: m, source: browser ? "browser" : "api" });
    if (added && ref.window === "24h") {
      const w = await workspacesRepo.getCurrent(s);
      const n = new Intl.NumberFormat(w?.locale || "en");
      await publishingRepo.update(s, job.id, { firstResults: `${n.format(m.reach)} reach · ${n.format(m.likes)} likes${browser ? ` (${browserTexts(w?.defaultLanguage).fromPage})` : ""}` });
    }
    // (B10) Rollups, best time and insights follow every new number (cheap at this size; jobs.md §6).
    if (added) await rebuildIn(s, h.now);
    if (added) await e.events.emit(ref.workspaceId, { type: "job.updated", jobId: job.id, postId: job.postId, state: job.state, step: job.step }).catch(() => {});
    return added;
  });
}
