/* B7: connected accounts (the official login through the server's adapters; mock platform until B8) and the publishing
   queue (jobs, publish now, retry). The engine does the work; this maps it to the routes, writes the audit and sends
   the live events and queue hand-offs once the transaction has committed. */
import { accountsRepo, analyticsRepo, auditRepo, learningRepo, publishingRepo, postsRepo, schema, withWorkspace } from "@contentbee/db";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { MEDIA_ASK_ACTION } from "@contentbee/shared/rules/own-photo";
import { avoidHours } from "@contentbee/shared/rules/learning";
import { browserTexts, fill } from "@contentbee/shared/rules/browser-texts";
import { nextGoodTime, nextStatus } from "@contentbee/shared/rules/posts";
import type { PostStatus } from "@contentbee/shared/types";
import {
  addAccount,
  completeConnectIn,
  disconnectAccount,
  EngineError,
  flush,
  here as engineHere,
  outbox,
  refreshAccount,
  retryJob,
  confirmJob,
  unconfirmed,
  startConnect,
  startPost,
  toPublishJob,
  toSocialAccount,
  REMINDER_ACTION,
  type Engine,
  type Outbox,
} from "@contentbee/engine";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import type { ContentItem, PublishJob, SocialAccount } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";
import * as posts from "./posts";

function eng(d: ServiceDeps): Engine {
  if (!d.engine) throw new Error("The publishing engine is not configured (CoreDeps.engine).");
  return d.engine;
}

/** Runs work in the workspace, then sends what it queued (events, jobs) after the commit. Engine errors become API errors. */
async function inWorkspace<T>(d: ServiceDeps, ctx: WorkspaceCtx, fn: (s: Parameters<Parameters<typeof withWorkspace>[2]>[0], out: Outbox) => Promise<T>): Promise<T> {
  const e = eng(d);
  const out = outbox();
  try {
    const res = await withWorkspace(d.db, ctx.workspaceId, (s) => fn(s, out));
    await flush(e, ctx.workspaceId, out);
    return res;
  } catch (err) {
    if (err instanceof EngineError) throw new HttpError(err.code, err.message);
    throw err;
  }
}

const name = (p: string) => registry.manifest(p as PlatformId).name;

/* ---------- accounts ---------- */

export function listAccounts(d: ServiceDeps, ctx: WorkspaceCtx): Promise<SocialAccount[]> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const h = await engineHere(s, eng(d));
    return (await accountsRepo.list(s)).map((a) => toSocialAccount(a, h.tz, h.now));
  });
}

export function connect(d: ServiceDeps, ctx: WorkspaceCtx, platform: PlatformId) {
  return inWorkspace(d, ctx, async (s) => startConnect(eng(d), await engineHere(s, eng(d)), platform, ctx.member.id));
}

export async function complete(d: ServiceDeps, ctx: WorkspaceCtx, platform: PlatformId, state: string, code: string) {
  try {
    return await completeConnectIn(eng(d), ctx.workspaceId, platform, state, code);
  } catch (err) {
    if (err instanceof EngineError) throw new HttpError(err.code, err.message);
    throw err;
  }
}

export function add(d: ServiceDeps, ctx: WorkspaceCtx, input: { platform: PlatformId; pendingId: string; externalId: string }): Promise<SocialAccount & { back: string[] }> {
  return inWorkspace(d, ctx, async (s, out) => {
    const h = await engineHere(s, eng(d));
    const { account, back } = await addAccount(eng(d), h, input, ctx.member.id, out);
    await audit(s, ctx, "account.connect", `Connected ${name(input.platform)}: ${account.name}`, { type: "account", id: account.id });
    return { ...toSocialAccount(account, h.tz, h.now), back };
  });
}

export function disconnect(d: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<{ id: string }> {
  return inWorkspace(d, ctx, async (s, out) => {
    const acc = await disconnectAccount(eng(d), await engineHere(s, eng(d)), id, out);
    await audit(s, ctx, "account.disconnect", `Disconnected ${name(acc.platform)}`, { type: "account", id });
    return { id };
  });
}

export function reconnect(d: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<SocialAccount> {
  return inWorkspace(d, ctx, async (s, out) => {
    const h = await engineHere(s, eng(d));
    const { account } = await refreshAccount(eng(d), h, id, out);
    await audit(s, ctx, "account.refresh", `Reconnected ${name(account.platform)}`, { type: "account", id });
    return toSocialAccount(account, h.tz, h.now);
  });
}

/* ---------- publishing ---------- */

export function jobs(d: ServiceDeps, ctx: WorkspaceCtx): Promise<PublishJob[]> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const h = await engineHere(s, eng(d));
    return (await publishingRepo.list(s)).map((j) => toPublishJob(j, h.tz));
  });
}

/** Publish now: one job per platform version, queued at once (api.md §2.7). With an Idempotency-Key, a repeat of a
 *  publish that already started answers with the same post and jobs instead of a conflict. */
export function publishNow(d: ServiceDeps, ctx: WorkspaceCtx, postId: string, key?: string): Promise<{ post: ContentItem; jobs: PublishJob[] }> {
  return inWorkspace(d, ctx, async (s, out) => {
    const ph = await posts.here(s, d);
    const row = await postsRepo.get(s, postId);
    if (!row) throw new HttpError("not_found", "That post no longer exists.");
    const answer = async () => {
      const fresh = (await postsRepo.get(s, postId))!;
      const js = await publishingRepo.forPostWithAttempts(s, postId);
      return { post: await posts.one(ph, fresh), jobs: js.map((j) => toPublishJob(j, ph.tz)) };
    };
    if (key && row.status === "publishing") return answer();
    if (ph.ws.pausedUntil) throw new HttpError("conflict", "Posting is paused. Resume posting first.");
    if (!["scheduled", "approved"].includes(row.status)) throw new HttpError("conflict", "Only scheduled or approved posts can publish now.");
    const h = await engineHere(s, eng(d));
    await startPost(eng(d), h, row, { manual: true }, out);
    await audit(s, ctx, "post.publish_now", `Started publishing “${row.title}” now`, { type: "post", id: row.id });
    return answer();
  });
}

/** (X1 round 9) "It's there": the person found the unconfirmed post on the page (its link when they have it). */
export function confirm(d: ServiceDeps, ctx: WorkspaceCtx, jobId: string, url: string | null): Promise<PublishJob> {
  return inWorkspace(d, ctx, async (s, out) => {
    const h = await engineHere(s, eng(d));
    const job = await publishingRepo.get(s, jobId);
    if (!job) throw new HttpError("not_found", "That publish job no longer exists.");
    const post = await postsRepo.get(s, job.postId);
    if (!post) throw new HttpError("not_found", "That post no longer exists.");
    if (!unconfirmed(job)) throw new HttpError("conflict", "Only a post we couldn't confirm can be marked as there.");
    await confirmJob(eng(d), h, job, url, out);
    await audit(s, ctx, "post.confirmed", `Confirmed “${post.title}” is on ${name(job.platform)}${url ? `: ${url}` : ""}`, { type: "post", id: post.id });
    return toPublishJob((await publishingRepo.getWithAttempts(s, jobId))!, h.tz);
  });
}

export function retry(d: ServiceDeps, ctx: WorkspaceCtx, jobId: string, smallerImage: boolean, repost = false): Promise<PublishJob> {
  return inWorkspace(d, ctx, async (s, out) => {
    const h = await engineHere(s, eng(d));
    const job = await publishingRepo.get(s, jobId);
    if (!job) throw new HttpError("not_found", "That publish job no longer exists.");
    const post = await postsRepo.get(s, job.postId);
    if (!post) throw new HttpError("not_found", "That post no longer exists.");
    if (post.status === "published" || job.state === "published") throw new HttpError("conflict", "It's already published.");
    if (job.state !== "failed") throw new HttpError("conflict", job.state === "reconnect" ? `Reconnect ${name(job.platform)} first.` : "It's already being published.");
    const again = unconfirmed(job);
    if (again && !repost) throw new HttpError("conflict", `We pressed Publish on ${name(job.platform)} before and couldn't confirm the post. Check your page, then choose “It's there” or “Post again”.`);
    await retryJob(eng(d), h, job, smallerImage, out, again ? { repostBy: ctx.member.id } : {});
    // (X1 round 9) a person's "Post again" is recorded: it is the only way a second post for one job is made
    if (again) await audit(s, ctx, "post.repost", `Chose “Post again” for “${post.title}” on ${name(job.platform)} after an unconfirmed post`, { type: "post", id: post.id });
    if (smallerImage) await audit(s, ctx, "post.smaller_image", `Made the image for “${post.title}” smaller (1080 px) for ${name(job.platform)}`, { type: "post", id: post.id }, "ai");
    await audit(s, ctx, "post.retry", `Retried “${post.title}” on ${name(job.platform)}`, { type: "post", id: post.id });
    return toPublishJob((await publishingRepo.getWithAttempts(s, jobId))!, h.tz);
  });
}

/* ---------- (R0) a browser post that missed its time ---------- */

export type MissedChoice = "post_now" | "next_time" | "skip";
const MISSED_ACTION = "post.missed_choice";

/** The newest audit row about a post (the repeat check of a missed choice). (I1) A message about the post (the ask for
 *  its photo, the reminder to open the browser) is not a change to it, so it doesn't count. */
async function lastAudit(s: Parameters<Parameters<typeof withWorkspace>[2]>[0], postId: string) {
  const [row] = await s.tx
    .select({ action: schema.auditEvents.action, detail: schema.auditEvents.detail })
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.workspaceId, s.workspaceId), eq(schema.auditEvents.targetId, postId), notInArray(schema.auditEvents.action, [MEDIA_ASK_ACTION, REMINDER_ACTION])))
    .orderBy(desc(schema.auditEvents.at), desc(schema.auditEvents.id))
    .limit(1);
  return row ?? null;
}

/** (R0, owner decision 2026-12-22) One tap after a miss: a browser post whose grace window ended with no browser online
 *  (every failed platform missed that way; never one pressed but unconfirmed) can
 *  - "post_now": go to the queue again now (it waits for a browser with a fresh grace window),
 *  - "next_time": move to the next good time (the planning grid's best free hour at least 1 h ahead, never an hour the
 *    learning says to avoid) and go back on the schedule,
 *  - "skip": leave the schedule (it stays as a draft).
 *  Each choice is audited. A repeat of the choice just made answers with the post as it is; any other call on a post
 *  that isn't in that state is a 409. */
export function missed(d: ServiceDeps, ctx: WorkspaceCtx, postId: string, choice: MissedChoice, via: "web" | "telegram" = "web"): Promise<{ post: ContentItem; jobs: PublishJob[] }> {
  return inWorkspace(d, ctx, async (s, out) => {
    const ph = await posts.here(s, d);
    await postsRepo.lock(s, postId);
    const row = await postsRepo.get(s, postId);
    if (!row) throw new HttpError("not_found", "That post no longer exists.");
    const answer = async () => {
      const fresh = (await postsRepo.get(s, postId))!;
      const js = await publishingRepo.forPostWithAttempts(s, postId);
      return { post: await posts.one(ph, fresh), jobs: js.map((j) => toPublishJob(j, ph.tz)) };
    };
    const latest = await publishingRepo.latestPerPlatform(s, postId);
    const jobs = row.status === "failed" ? publishingRepo.missedJobs(latest.values()) : null;
    if (!jobs) {
      const last = await lastAudit(s, postId);
      if (last?.action === MISSED_ACTION && (last.detail as { choice?: string }).choice === choice) return answer();
      throw new HttpError("conflict", "This post isn't waiting for a choice after a missed time any more.");
    }
    const t = browserTexts(ph.ws.languages.default).missed;
    const where = names(jobs.map((j) => j.platform));
    if (choice === "post_now") {
      if (ph.ws.pausedUntil) throw new HttpError("conflict", "Posting is paused. Resume posting first.");
      const h = await engineHere(s, eng(d));
      for (const j of jobs) await retryJob(eng(d), h, j, false, out);
      await auditChoice(s, ctx, postId, choice, `Chose “${t.postNow}” for “${row.title}” on ${where} after it missed its time (no browser was online)`, via);
      return answer();
    }
    if (choice === "next_time") {
      const taken = (await postsRepo.list(s)).filter((p) => p.id !== postId && p.scheduledAt).map((p) => posts.toWall(ph, p.scheduledAt!));
      const lessons = await learningRepo.listLessons(s);
      const insights = await analyticsRepo.listInsights(s);
      const avoid = avoidHours(
        lessons.map((l) => ({ undone: l.undone, effect: (l.effect ?? null) as { kind: "avoid_hour"; hour: number } | null })),
        insights.map((i) => ({ undone: i.undone, key: (i.source as { key?: string } | null)?.key })),
      );
      const at = nextGoodTime(await posts.planningGrid(s), ph.nowWall, taken, avoid);
      if (!at) throw new HttpError("conflict", t.noTime);
      const to = nextStatus(row.status as PostStatus, "release");
      if (!to) throw new HttpError("conflict", "This post can't do that right now.");
      await postsRepo.update(s, postId, { scheduledAt: posts.toInstant(ph, at), status: to, failReason: null });
      out.events.push({ type: "post.updated", postId });
      await auditChoice(s, ctx, postId, choice, `Chose “${t.nextTime}” for “${row.title}” after it missed its time (no browser was online): moved to ${at.replace("T", " ")}`, via);
      return answer();
    }
    const to = nextStatus(row.status as PostStatus, "skip");
    if (!to) throw new HttpError("conflict", "This post can't do that right now.");
    await postsRepo.update(s, postId, { status: to, failReason: null });
    out.events.push({ type: "post.updated", postId });
    await auditChoice(s, ctx, postId, choice, `Chose “${t.skip}” for “${row.title}” after it missed its time (no browser was online); it's a draft now`, via);
    return answer();
  });
}

const names = (ids: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(ids.map(name));
/** The audit row of a choice; its detail carries the choice (a repeat of the same choice is answered, not refused). */
function auditChoice(s: Parameters<Parameters<typeof withWorkspace>[2]>[0], ctx: WorkspaceCtx, postId: string, choice: MissedChoice, what: string, via: "web" | "telegram") {
  return auditRepo.append(s, { actorMemberId: ctx.member.id, actorLabel: ctx.member.label, via, action: MISSED_ACTION, targetType: "post", targetId: postId, detail: { what, choice } });
}
/** The words the app and Telegram say after a choice. */
export function missedDone(lang: string, choice: MissedChoice, title: string, when: string): string {
  const t = browserTexts(lang).missed;
  return fill(choice === "post_now" ? t.postNowDone : choice === "next_time" ? t.movedDone : t.skippedDone, { title, time: when });
}
