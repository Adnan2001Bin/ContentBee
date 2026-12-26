/* The schedules (jobs.md §3): the tick that finds due posts, the reaper that takes back jobs from a dead worker, the
   daily token health check and the metric windows. Cross-workspace queries run as cb_system and return ids only; the
   work itself runs inside each workspace (cb_app). */
import { rebuildIn } from "./analytics";
import { accountsRepo, auditRepo, automationRepo, membersRepo, notificationsRepo, postsRepo, prefsRepo, publishingRepo, schema, systemRepo, withSystem, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { imageEngineOn } from "@contentbee/config";
import { BRAND } from "@contentbee/shared/brand";
import { askText, MEDIA_ASK_ACTION, MEDIA_ASK_HOURS, MEDIA_ASK_IDEA_HOURS, postMediaNeed, textPostNote, textPostPlan } from "@contentbee/shared/rules/own-photo";
import { mergeNotify } from "@contentbee/shared/rules/notify";
import { can } from "@contentbee/shared/rules/roles";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import type { Role } from "@contentbee/shared/types";
import { and, eq, sql } from "drizzle-orm";
import { markets } from "@contentbee/shared/markets/registry";
import { BROWSER_REMIND_BEFORE_MS, isRemindCode, reminderText, type RemindCode } from "@contentbee/shared/rules/browser-route";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { regionFmt } from "@contentbee/shared/rules/region";
import { regionOfStored } from "@contentbee/shared/rules/region-guess";
import { registry } from "@contentbee/shared/platforms/registry";
import { accountCanPost, TOKEN_WARN_DAYS } from "@contentbee/shared/rules/publishing";
import { connectedWithSecret } from "./connected";
import { browserAdapter, pickDevice, routeFor } from "./browser";
import { browserTexts } from "@contentbee/shared/rules/browser-texts";
import { here, type Engine } from "./deps";
import { trendTick } from "./trends";
import { approvedBy, flush, holdQueued, outbox, releaseOnHold, startPost, type StartResult } from "./publish";
import type { MetricsRef } from "./queue";

export type TickResult = { due: number; started: number; held: number; missed: number; waiting: number; requeued: number; reminded?: number; trendJobs?: number; asked?: number };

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
  // (R0) about 1 hour before a browser post: is a browser that can post it online? (told once per post and time)
  r.reminded = await browserReminders(e).catch((err: unknown) => (e.log.error({ err }, "tick: browser reminders failed"), 0));
  // (I1) a planned post that needs the owner's photo or video asks for it in good time (once per post and time)
  r.asked = await mediaAsks(e).catch((err: unknown) => (e.log.error({ err }, "tick: media asks failed"), 0));
  // (R1) trend reading: the next paced read per workspace (one at a time, spread over hours)
  const trends = await trendTick(e).catch((err: unknown) => (e.log.error({ err }, "tick: trend planner failed"), []));
  r.trendJobs = trends.filter((t) => t.jobId).length;
  if (r.due) e.log.info({ ...r }, "tick");
  return r;
}

/** (R0) The audit action of a sent before-post reminder; its `detail.at` is the post time it was for. */
export const REMINDER_ACTION = "post.browser_reminder";

async function remindedFor(s: ScopedTx, postId: string, at: string): Promise<boolean> {
  const [row] = await s.tx
    .select({ id: schema.auditEvents.id })
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.workspaceId, s.workspaceId), eq(schema.auditEvents.targetId, postId), eq(schema.auditEvents.action, REMINDER_ACTION), sql`${schema.auditEvents.detail}->>'at' = ${at}`))
    .limit(1);
  return !!row;
}

/** (R0, owner decision 2026-12-22) Remind before, not after: an approved or scheduled post due within the hour whose
 *  platform goes by the browser route, while no browser of the workspace that can post to the account is online (the
 *  same pick the publish step makes), gets ONE notice in the app and on Telegram (`browser_reminder`): open the browser,
 *  or log in to the account there. Never twice for the same post and time (an audit row with the time), never for the
 *  API route, a paused workspace (the query), paused browser posting or the switched-off route (opening a browser
 *  wouldn't help). Returns how many posts were reminded. */
export async function browserReminders(e: Engine): Promise<number> {
  if (!e.browser?.config.enabled) return 0;
  const now = e.clock.now();
  const soon = await withSystem(e.systemDb, (s) => systemRepo.soonPosts(s, now, new Date(now.getTime() + BROWSER_REMIND_BEFORE_MS)));
  let sent = 0;
  for (const d of soon) {
    const out = outbox();
    try {
      const did = await withWorkspace(e.db, d.workspaceId, async (s) => {
        const w = await workspacesRepo.getCurrent(s);
        if (!w || w.browserPaused) return false;
        const post = await postsRepo.get(s, d.postId);
        if (!post?.scheduledAt || !["approved", "scheduled"].includes(post.status)) return false;
        const at = post.scheduledAt.toISOString();
        if (await remindedFor(s, post.id, at)) return false;
        const missing: { platform: string; code: RemindCode; account: string }[] = [];
        for (const v of post.versions) {
          if ((await routeFor(e, s, v.platform)) !== "browser") continue;
          const account = await accountsRepo.forPlatform(s, v.platform);
          if (!account) continue; // no account: the post is held for a login, a browser wouldn't help
          const pick = await pickDevice(e, s, v.platform, account.externalId);
          if ("wait" in pick && isRemindCode(pick.wait)) missing.push({ platform: v.platform, code: pick.wait, account: account.name });
        }
        if (!missing.length) return false;
        // the computer being off is the first thing to fix; otherwise the account the online browser lacks
        const code: RemindCode = missing.some((m) => m.code === "browser_offline") ? "browser_offline" : "account_not_in_browser";
        const these = missing.filter((m) => m.code === code);
        const region = regionOfStored(w, markets.regions());
        const fmt = regionFmt(region, instantToWallTime(now, region.timezone));
        const lang = w.defaultLanguage || "en";
        const list = (names: string[]) => new Intl.ListFormat(w.locale || lang, { type: "conjunction" }).format(names);
        const text = reminderText({ code, platforms: these.map((m) => m.platform), account: these[0].account, time: fmt.time(instantToWallTime(post.scheduledAt!, region.timezone)), lang, list });
        await notificationsRepo.add(s, { kind: "browser_reminder", text, link: "/app/accounts", at: now });
        await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: REMINDER_ACTION, targetType: "post", targetId: post.id, detail: { what: `Reminded the team to open the browser for “${post.title}”: ${text}`, at } });
        out.events.push({ type: "notification.created" });
        out.notices.push({ kind: "browser_reminder", postId: post.id, code, platforms: these.map((m) => m.platform), account: these[0].account });
        return true;
      });
      await flush(e, d.workspaceId, out);
      if (did) sent++;
    } catch (err) {
      e.log.error({ err, postId: d.postId }, "browser reminder failed for a post");
    }
  }
  return sent;
}

async function askedFor(s: ScopedTx, postId: string, at: string): Promise<boolean> {
  const [row] = await s.tx
    .select({ id: schema.auditEvents.id })
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.workspaceId, s.workspaceId), eq(schema.auditEvents.targetId, postId), eq(schema.auditEvents.action, MEDIA_ASK_ACTION), sql`${schema.auditEvents.detail}->>'at' = ${at}`))
    .limit(1);
  return !!row;
}

/** (I1, owner decision 2026-12-24) Ask for media in good time: a planned post due within MEDIA_ASK_HOURS (an idea post:
 *  MEDIA_ASK_IDEA_HOURS) that needs the owner's photo, more photos or their video (shared/rules/own-photo.ts) gets ONE
 *  ask: a notice in the app's bell for the people who approve (their "A post needs a photo or video from me" alert)
 *  linking to the post, and the same on Telegram (`media_needed`: a link to add it, and "Approve as text post" when it
 *  waits for approval and a platform takes text). Never twice for the same post and time (an audit row with the time;
 *  the approval request on Telegram writes the same row when it carries the ask). Returns how many posts asked. */
export async function mediaAsks(e: Engine): Promise<number> {
  // the asks belong to own-images mode (the default); with IMAGE_ENGINE_ENABLED the A7/V1 behaviour stays as it was
  if (imageEngineOn()) return 0;
  const now = e.clock.now();
  const soon = await withSystem(e.systemDb, (s) => systemRepo.mediaAskPosts(s, now, new Date(now.getTime() + MEDIA_ASK_HOURS * 3_600_000)));
  const ideaUntil = now.getTime() + MEDIA_ASK_IDEA_HOURS * 3_600_000;
  let asked = 0;
  for (const d of soon) {
    const out = outbox();
    try {
      const did = await withWorkspace(e.db, d.workspaceId, async (s) => {
        const post = await postsRepo.get(s, d.postId);
        if (!post?.scheduledAt || (post.status === "idea" && post.scheduledAt.getTime() > ideaUntil)) return false;
        const media = ((await postsRepo.media(s, [post.id])).get(post.id) ?? []).filter((m) => m.status === "ready");
        const platforms = post.versions.map((v) => v.platform as PlatformId).filter((id) => registry.has(id));
        const need = postMediaNeed({ status: post.status, format: post.format as Format, platforms, media: media.map((m) => ({ kind: m.kind === "video" ? "video" : "image" })), video: post.hasVideo && media.some((m) => m.kind === "video") ? true : null }, imageEngineOn(), (id) => registry.manifest(id));
        if (!need) return false;
        const at = post.scheduledAt.toISOString();
        if (await askedFor(s, post.id, at)) return false;
        const w = await workspacesRepo.getCurrent(s);
        if (!w) return false;
        const region = regionOfStored(w, markets.regions());
        const fmt = regionFmt(region, instantToWallTime(now, region.timezone));
        const plan = textPostPlan(platforms, (id) => registry.manifest(id));
        const textOk = need.kind !== "video" && plan.keep.length > 0;
        const text = askText({ title: post.title, need, when: fmt.when(instantToWallTime(post.scheduledAt, region.timezone)), note: textOk ? textPostNote(plan, (id) => registry.manifest(id).name) : null });
        for (const m of await membersRepo.list(s)) {
          if (m.status !== "active" || !can(m.role as Role, "approve")) continue;
          const prefs = await prefsRepo.get(s, m.id);
          if (!mergeNotify(prefs?.notify as Parameters<typeof mergeNotify>[0]).media_needed?.inapp) continue;
          await notificationsRepo.add(s, { kind: "media_needed", memberId: m.id, text, link: `/app/studio/${post.id}`, at: now });
        }
        await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: MEDIA_ASK_ACTION, targetType: "post", targetId: post.id, detail: { what: `Asked for ${need.kind === "video" ? "a video" : need.count > 1 ? "photos" : "a photo"} for “${post.title}”`, at } });
        out.events.push({ type: "notification.created" });
        out.notices.push({ kind: "media_needed", postId: post.id });
        return true;
      });
      await flush(e, d.workspaceId, out);
      if (did) asked++;
    } catch (err) {
      e.log.error({ err, postId: d.postId }, "media ask failed for a post");
    }
  }
  return asked;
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
  const browser = (job.checkpoint as publishingRepo.Checkpoint | null)?.route === "browser";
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
