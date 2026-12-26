/* The publish job (jobs.md §4–§5): one job per platform version, six steps with the state saved after each, a lease
   the worker keeps extending, a checkpoint written and committed just before the call that creates the public post, and
   the four error classes. Nothing here can post twice: a live job per (post, platform) is unique in the database, the
   adapter gets the job's idempotency key, and after a crash between "publish called" and "result saved" the next run
   asks the platform (`findExisting`) before it publishes again. */
import { imageEngineOn } from "@contentbee/config";
import { BRAND } from "@contentbee/shared/brand";
import { isVideoFormat } from "@contentbee/shared/rules/own-video";
import { accountsRepo, auditRepo, mediaRepo, notificationsRepo, postsRepo, publishingRepo, schema, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { renderFor, type PostImage } from "@contentbee/shared/rules/images";
import { defaultRatio } from "@contentbee/shared/rules/studio";
import type { LiveEvent } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import type { ConnectedAccount, PlatformId, PlatformPost, PreparedMedia, PublishErrorClass, PublishResult, UploadRef } from "@contentbee/shared/platforms/types";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { nextStatus } from "@contentbee/shared/rules/posts";
import {
  accountCanPost,
  RATE_LIMITED,
  afterFailure,
  captionFor,
  dueAction,
  errorClassOf,
  jobKeyFor,
  mediaRefOf,
  METRIC_WINDOWS,
  MISSED_TEXT,
  postStatusFromJobs,
  standInMedia,
  STEP_NOTES,
} from "@contentbee/shared/rules/publishing";
import type { PostStatus } from "@contentbee/shared/types";
import { and, desc, eq, inArray } from "drizzle-orm";
import { connectedWithSecret } from "./connected";
import { here, sleep, SimulatedCrash, type Engine, type Here, type Notice, type Notifier } from "./deps";
import type { PublishRef } from "./queue";
import { rateKeys } from "./rate";
import { browserAdapter, dispatchKey, NEEDS_CHECK, needsCheckText, routeFor } from "./browser";
import { EngineError } from "./accounts";
import { BROWSER_METRIC_WINDOWS, BROWSER_WAIT_POLL_MS, CAP_CODE, isWaitCode } from "@contentbee/shared/rules/browser-route";

type JobRow = publishingRepo.JobRow;
type Checkpoint = publishingRepo.Checkpoint;
type Post = postsRepo.PostWithVersions;

const nameOf = (platform: string) => (registry.has(platform) ? registry.manifest(platform).name : platform);
const names = (ids: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(ids.map(nameOf));
const cp = (j: Pick<JobRow, "checkpoint">) => (j.checkpoint ?? {}) as Checkpoint;
export const holdText = (platform: string) => `${nameOf(platform)} needs reconnecting. Nothing was posted.`;

/** Events and queue hand-offs collected inside a transaction, sent only after it commits. */
export type Outbox = { events: LiveEvent[]; publish: { ref: PublishRef; delayMs: number }[]; notices: Notice[] };
export const outbox = (): Outbox => ({ events: [], publish: [], notices: [] });

/** After the transaction committed: queue the jobs, publish the live events, hand the notices to the notifier. */
export async function flush(e: Pick<Engine, "events" | "queue" | "log"> & { notifier?: Notifier | null }, workspaceId: string, out: Outbox) {
  for (const p of out.publish) await e.queue.publish(p.ref, p.delayMs);
  for (const ev of out.events) await e.events.emit(workspaceId, ev).catch((err) => e.log.warn({ err }, "live event not sent"));
  const notices = out.notices.splice(0);
  if (e.notifier) for (const n of notices) await e.notifier.notify(workspaceId, n).catch((err) => e.log.warn({ err, notice: n.kind }, "notice not sent"));
  out.events.length = 0;
  out.publish.length = 0;
}

function audit(s: ScopedTx, what: string, target: { type: string; id: string }, via: "system" | "autopilot" = "system") {
  return auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via, action: "publishing", targetType: target.type, targetId: target.id, detail: { what } });
}

/* =====================================================================================
   Starting a post (the tick, publish now) and retrying a job
   ===================================================================================== */

type StartMode = { manual: true } | { manual: false; autopilot: boolean; quiet: { from: string | null; to: string | null } | null };

export type StartResult = { started: number; held: number; missed: number; waiting: boolean };

/** Hands a post's platform versions to the queue (or puts them on hold, or fails them when they missed their time).
 *  Platforms already published are left alone; a failed or on-hold job is reused (a post never gets a second job for a
 *  platform). The tick leaves the whole post for later when any platform must wait (quiet hours, a cap). */
export async function startPost(e: Engine, h: Here, post: Post, mode: StartMode, out: Outbox): Promise<StartResult> {
  const s = h.s;
  const latest = await publishingRepo.latestPerPlatform(s, post.id);
  type Plan = { platform: string; job: JobRow | undefined; accountId: string | null; action: "publish" | "hold" | "missed" };
  const plans: Plan[] = [];
  for (const v of post.versions) {
    const job = latest.get(v.platform);
    if (job && ["published", "queued", "publishing"].includes(job.state)) continue;
    const account = await accountsRepo.forPlatform(s, v.platform);
    const ok = !!account && accountCanPost(account.status, account.tokenExpiresAt?.getTime() ?? null, h.now.getTime());
    let action: Plan["action"];
    if (mode.manual) action = ok ? "publish" : "hold";
    else {
      const manifest = registry.has(v.platform) ? registry.manifest(v.platform) : null;
      const d = dueAction({
        nowMs: h.now.getTime(),
        scheduledMs: post.scheduledAt?.getTime() ?? h.now.getTime(),
        nowWall: h.nowWall,
        scheduledWall: post.scheduledAt ? instantToWallTime(post.scheduledAt, h.tz) : h.nowWall,
        autopilot: mode.autopilot,
        quiet: mode.quiet,
        accountOk: ok,
        usedLast24h: account ? await publishingRepo.usedSince(s, account.id, new Date(h.now.getTime() - 864e5)) : 0,
        platformLimit: manifest?.limits.postsPer24h,
      });
      if (d.kind === "wait") return { started: 0, held: 0, missed: 0, waiting: true };
      action = d.kind;
    }
    plans.push({ platform: v.platform, job, accountId: account?.id ?? null, action });
  }

  const res: StartResult = { started: 0, held: 0, missed: 0, waiting: false };
  for (const p of plans) {
    const state = p.action === "publish" ? "queued" : p.action === "hold" ? "reconnect" : "failed";
    const note = p.action === "hold" ? holdText(p.platform) : p.action === "missed" ? MISSED_TEXT : null;
    let row: JobRow | null;
    if (p.job) {
      const c = cp(p.job);
      row = await publishingRepo.update(
        s,
        p.job.id,
        { state, step: 0, socialAccountId: p.accountId, runAt: h.now, note, outcomeUnknown: false, claimedBy: null, claimExpiresAt: null, finishedAt: state === "failed" ? h.now : null, checkpoint: { seq: (c.seq ?? 1) + 1, tries: 0 } },
        ["failed", "reconnect"],
      );
    } else {
      row = await publishingRepo.insert(s, { postId: post.id, platform: p.platform, socialAccountId: p.accountId, idempotencyKey: jobKeyFor(post.id, p.platform, post.version), postVersionHash: String(post.version), runAt: h.now });
      if (row && state !== "queued") row = await publishingRepo.update(s, row.id, { state, note, finishedAt: state === "failed" ? h.now : null });
    }
    if (!row) continue; // another writer got there first (the database refused a second live job)
    if (p.action === "missed") await publishingRepo.addAttempt(s, row.id, { at: h.now, step: 0, result: MISSED_TEXT, errorClass: "permanent", errorCode: "missed" });
    if (p.action === "publish") {
      res.started++;
      out.publish.push({ ref: { workspaceId: s.workspaceId, jobId: row.id, seq: cp(row).seq ?? 1 }, delayMs: 0 });
    } else if (p.action === "hold") res.held++;
    else res.missed++;
    out.events.push({ type: "job.updated", jobId: row.id, postId: post.id, state: row.state, step: row.step });
  }

  if (res.started) await setPostStatus(s, post, "publishStart", null, out);
  else if (res.held) {
    const platform = plans.find((p) => p.action === "hold")!.platform;
    if (await setPostStatus(s, post, "hold", holdText(platform), out)) await audit(s, `Holding “${post.title}”: ${holdText(platform)}`, { type: "post", id: post.id });
  } else if (res.missed) {
    await setPostStatus(s, post, "publishStart", null, out);
    if (await setPostStatus(s, { ...post, status: "publishing" }, "publishFail", MISSED_TEXT, out)) {
      const missed = plans.filter((p) => p.action === "missed").map((p) => p.platform);
      await notificationsRepo.add(s, { kind: "publish_failed", text: `“${post.title}” missed its time on ${names(missed)}`, link: "/app/queue?tab=failed", at: h.now });
      await audit(s, `“${post.title}” missed its time on ${names(missed)}`, { type: "post", id: post.id });
      out.events.push({ type: "notification.created" });
      out.notices.push({ kind: "publish_failed", postId: post.id });
    }
  }
  return res;
}

/** A new attempt on a failed job (publishing.retry): the same job, a new cycle of automatic tries. */
export async function retryJob(e: Engine, h: Here, job: JobRow, smallerImage: boolean, out: Outbox, opts: { repostBy?: string } = {}): Promise<JobRow> {
  const c = cp(job);
  // (X1 round 9) A browser post that may already be on the page is only posted again when a person chose "Post again".
  const maybeLive = unconfirmed(job);
  if (maybeLive && !opts.repostBy) throw new EngineError("conflict", "We pressed Publish before and couldn't confirm the post. Check your page, then choose “It's there” or “Post again”.");
  const row = await publishingRepo.update(
    h.s,
    job.id,
    {
      state: "queued",
      step: 0,
      runAt: h.now,
      note: smallerImage ? "Retrying with a smaller image" : maybeLive ? "Posting again (you asked)" : "Retrying",
      outcomeUnknown: false,
      claimedBy: null,
      claimExpiresAt: null,
      finishedAt: null,
      // the browser dispatch count stays (each dispatch is its own browser job); "Post again" allows exactly one more
      checkpoint: { seq: (c.seq ?? 1) + 1, tries: 0, smallerImage, ...(c.dispatches ? { dispatches: c.dispatches } : {}), ...(maybeLive ? { repostBy: opts.repostBy } : {}) },
    },
    ["failed"],
  );
  if (!row) throw new Error("retryJob: the job is not failed");
  const post = await postsRepo.get(h.s, job.postId);
  if (post) await setPostStatus(h.s, post, "publishStart", null, out);
  out.publish.push({ ref: { workspaceId: h.s.workspaceId, jobId: row.id, seq: cp(row).seq ?? 1 }, delayMs: 0 });
  out.events.push({ type: "job.updated", jobId: row.id, postId: row.postId, state: row.state, step: 0 });
  return row;
}

async function setPostStatus(s: ScopedTx, post: Pick<postsRepo.PostRow, "id" | "status">, event: "publishStart" | "publishOk" | "publishFail" | "hold", failReason: string | null, out: Outbox) {
  const to = nextStatus(post.status as PostStatus, event);
  if (!to || to === post.status) return false;
  await postsRepo.update(s, post.id, { status: to, failReason: event === "publishOk" || event === "publishStart" ? null : failReason });
  out.events.push({ type: "post.updated", postId: post.id });
  return true;
}

/** Sets a publishing post's status from its jobs once none is live: published (all), on hold (a login ended) or failed. */
export async function settlePost(e: Engine, h: Here, postId: string, out: Outbox) {
  const s = h.s;
  // One settle at a time per post: the second of two jobs finishing together waits here, then sees the first's result.
  await postsRepo.lock(s, postId);
  const post = await postsRepo.get(s, postId);
  if (!post || post.status !== "publishing") return;
  const latest = await publishingRepo.latestPerPlatform(s, post.id);
  const platforms = post.versions.map((v) => v.platform);
  const result = postStatusFromJobs(platforms.map((p) => (latest.get(p)?.state ?? "queued") as Parameters<typeof postStatusFromJobs>[0][number]));
  if (!result) return;
  const via = (await approvedBy(s, post.id)) === "autopilot" ? "autopilot" : "system";

  if (result === "published") {
    if (!(await setPostStatus(s, post, "publishOk", null, out))) return;
    await notificationsRepo.add(s, { kind: "published", text: `“${post.title}” published on ${names(platforms)}`, link: "/app/queue?tab=published", at: h.now });
    await audit(s, `Published “${post.title}” on ${names(platforms)}`, { type: "post", id: post.id }, via);
    out.events.push({ type: "notification.created" });
    out.notices.push({ kind: "published", postId: post.id });
    return;
  }
  const failedOn = platforms.filter((p) => latest.get(p)?.state === (result === "reconnect" ? "reconnect" : "failed"));
  // The post's reason is the newest failure's (its last attempt is the latest), so its words name that platform.
  let job = latest.get(failedOn[0]);
  let last: publishingRepo.AttemptRow | undefined;
  for (const p of failedOn) {
    const j = latest.get(p);
    const a = j ? (await publishingRepo.getWithAttempts(s, j.id))?.attempts.at(-1) : undefined;
    if (a && (!last || a.at.getTime() > last.at.getTime() || (a.at.getTime() === last.at.getTime() && a.id > last.id))) {
      last = a;
      job = j;
    }
  }
  const reason = result === "reconnect" ? holdText(job?.platform ?? failedOn[0]) : last?.result ?? job?.note ?? "It didn't publish.";
  if (!(await setPostStatus(s, post, result === "reconnect" ? "hold" : "publishFail", reason, out))) return;
  if (result === "failed") {
    await notificationsRepo.add(s, { kind: "publish_failed", text: `“${post.title}” failed on ${names(failedOn)}`, link: "/app/queue?tab=failed", at: h.now });
    await audit(s, `Publishing “${post.title}” failed on ${names(failedOn)}: ${reason}`, { type: "post", id: post.id }, via);
    out.events.push({ type: "notification.created" });
    out.notices.push({ kind: "publish_failed", postId: post.id });
  } else {
    await audit(s, `Holding “${post.title}”: ${reason}`, { type: "post", id: post.id }, via);
  }
}

/** Who approved a post last: "autopilot", "web", "telegram" (null = never approved). */
export async function approvedBy(s: ScopedTx, postId: string): Promise<string | null> {
  const [row] = await s.tx
    .select({ via: schema.approvals.via })
    .from(schema.approvals)
    .where(and(eq(schema.approvals.workspaceId, s.workspaceId), eq(schema.approvals.postId, postId), inArray(schema.approvals.action, ["approve", "auto_approve"])))
    .orderBy(desc(schema.approvals.at))
    .limit(1);
  return row?.via ?? null;
}

/* =====================================================================================
   Running one job
   ===================================================================================== */

export type RunResult = "published" | "failed" | "retry" | "held" | "busy" | "waiting" | "skipped";

class LostLease extends Error {}
const isUniqueViolation = (err: unknown) => {
  const x = err as { code?: string; cause?: { code?: string } };
  return x?.code === "23505" || x?.cause?.code === "23505";
};

/** The platform version as the adapter gets it. */
export async function platformPost(h: Here, post: Post, platform: string, smaller: boolean): Promise<PlatformPost> {
  const v = post.versions.find((x) => x.platform === platform) ?? post.versions[0];
  const lang = h.languages.perPlatform[platform] ?? h.languages.default;
  let files = ((await postsRepo.media(h.s, [post.id])).get(post.id) ?? []).filter((m) => m.status === "ready");
  // (I1) the image engine off (the default): only the owner's own files, sent exactly as uploaded ("Smaller image"
  // doesn't exist); a photo post without a photo sends nothing, so the platform's check stops it ("This post has no
  // photo yet…") and nothing empty or made-up is posted. A text post (approved without media) sends no file.
  const own = !imageEngineOn();
  if (own) smaller = false;
  if (own && post.format === "text") files = [];
  // (A7) No photo picked by a person: the engine's image, in the render closest to this version's ratio.
  if (!own && !files.length && post.image && post.format !== "text") {
    const m = registry.manifest(platform as PlatformId);
    const render = renderFor(post.image as PostImage, v?.ratio || defaultRatio(m));
    const row = render ? await mediaRepo.get(h.s, render.mediaId) : null;
    if (row && row.status === "ready") files = [row];
  }
  // (V1) A Reel or video post sends the owner's own video, never a photo or a stand-in: without a video its media is
  // empty and the platform's check refuses it ("This format needs a photo or video"), so nothing empty is posted.
  const needsVideo = isVideoFormat(post.format);
  if (needsVideo) files = files.filter((f) => f.kind === "video");
  return {
    id: post.id,
    platform: platform as PlatformId,
    format: post.format as PlatformPost["format"],
    caption: captionFor((v?.captions ?? {}) as Record<string, string>, v?.hashtags ?? [], lang),
    media: files.length ? files.map((f) => ({ ...mediaRefOf(f, smaller), mediaId: f.id })) : needsVideo || own ? [] : standInMedia(post.format as PlatformPost["format"]),
  };
}

/** (AD1) The note of a job that met a suspended workspace. */
export const SUSPENDED_NOTE = `Not published: ${BRAND.support} suspended this workspace.`;

/** Runs one publish job to its end (published, failed, on hold) or to its next retry. Called by the BullMQ worker. */
export async function runPublishJob(e: Engine, ref: PublishRef): Promise<RunResult> {
  const leaseUntil = () => new Date(e.leaseClock.now().getTime() + e.o.leaseMs);
  const out = outbox();
  const ws = ref.workspaceId;

  /* --- claim (§4.1) --- */
  let start: { job: JobRow; post: Post; account: accountsRepo.AccountView; tz: string; languages: Here["languages"]; route: "api" | "browser" } | "skip" | "held";
  try {
    start = await withWorkspace(e.db, ws, async (s) => {
      const h = await here(s, e);
      const job = await publishingRepo.get(s, ref.jobId);
      if (!job || job.state !== "queued") return "skip" as const;
      const post = await postsRepo.get(s, job.postId);
      if (!post) {
        await publishingRepo.update(s, job.id, { state: "failed", note: "The post was deleted, so it wasn't published.", finishedAt: h.now }, ["queued"]);
        return "skip" as const;
      }
      // (AD1) a workspace suspended by ContentBee staff publishes nothing (a job queued before the suspension fails, plainly)
      if ((await workspacesRepo.getCurrent(s))?.suspendedAt) {
        await publishingRepo.update(s, job.id, { state: "failed", note: SUSPENDED_NOTE, finishedAt: h.now }, ["queued"]);
        await settlePost(e, h, post.id, out);
        out.events.push({ type: "job.updated", jobId: job.id, postId: job.postId, state: "failed", step: 0 });
        return "skip" as const;
      }
      const account = await accountsRepo.forPlatform(s, job.platform);
      if (!account) {
        await publishingRepo.update(s, job.id, { state: "reconnect", step: 0, note: holdText(job.platform) }, ["queued"]);
        await settlePost(e, h, post.id, out);
        out.events.push({ type: "job.updated", jobId: job.id, postId: job.postId, state: "reconnect", step: 0 });
        return "held" as const;
      }
      const row = await publishingRepo.claim(s, job.id, e.o.workerId, leaseUntil(), h.now, account.id);
      if (!row) return "skip" as const;
      await publishingRepo.update(s, job.id, { note: STEP_NOTES[0] });
      out.events.push({ type: "job.updated", jobId: job.id, postId: job.postId, state: "publishing", step: 0 });
      return { job: { ...row, note: STEP_NOTES[0] }, post, account, tz: h.tz, languages: h.languages, route: await routeFor(e, s, job.platform) };
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // The account is busy with another job (one publishing job per account): later, without using a try.
    const next = await withWorkspace(e.db, ws, async (s) => {
      const job = await publishingRepo.get(s, ref.jobId);
      if (!job || job.state !== "queued") return null;
      const seq = (cp(job).seq ?? 1) + 1;
      await publishingRepo.update(s, job.id, { checkpoint: { ...cp(job), seq } }, ["queued"]);
      return seq;
    });
    if (next) await e.queue.publish({ ...ref, seq: next }, e.o.busyDelayMs);
    return "busy";
  }
  await flush(e, ws, out);
  if (start === "skip") return "skipped";
  if (start === "held") return "held";

  const { post, account, route } = start;
  let job = start.job;
  const c: Checkpoint = { ...cp(job), route };
  // (X1) The browser route sends the post to the customer's own browser (the ContentBee extension) instead of the API.
  const adapter = route === "browser" ? browserAdapter(e, ws, job.platform, account.id) : e.adapters.get(job.platform);
  const key = job.idempotencyKey;

  // The lease is kept alive while a step waits on the platform.
  const beat = setInterval(() => {
    void withWorkspace(e.db, ws, (s) => publishingRepo.extendLease(s, job.id, e.o.workerId, leaseUntil())).catch(() => {});
  }, Math.max(1_000, Math.floor(e.o.leaseMs / 4)));

  /** Saves a finished step (and the lease); stops the run if the job is no longer ours. */
  const progress = async (step: number, patch: publishingRepo.JobPatch = {}) => {
    await sleep(e.o.stepDelayMs);
    const note = step < STEP_NOTES.length ? STEP_NOTES[step] : null;
    const row = await withWorkspace(e.db, ws, async (s) => {
      const r = await publishingRepo.update(s, job.id, { step, note, claimExpiresAt: leaseUntil(), checkpoint: c, ...patch }, ["publishing"]);
      return r && r.claimedBy === e.o.workerId ? r : null;
    });
    if (!row) throw new LostLease();
    job = row;
    await e.events.emit(ws, { type: "job.updated", jobId: job.id, postId: job.postId, state: "publishing", step }).catch(() => {});
    e.crashAt(`step${step}`);
  };

  try {
    e.crashAt("claimed");
    const now = () => e.clock.now();

    /* 1 · Check account (the login, the platform's rate gate and its own posting allowance) */
    if (!accountCanPost(account.status, account.tokenExpiresAt?.getTime() ?? null, now().getTime())) return await failRun(e, job, c, "auth", holdText(job.platform), "token_expired", 0);
    const acct = await withWorkspace(e.db, ws, (s) => connectedWithSecret(e, s, account, now()));
    const gate = Math.max(...(await Promise.all(rateKeys(job.platform, account.id).map((k) => e.rate.waitMs(k)))));
    if (gate > 0) return await waitRun(e, job, c, gate, `Waiting for ${nameOf(job.platform)}'s rate limit`);
    const quota = await quotaOf(e, adapter, account.id, acct);
    if (quota && quota.used >= quota.limit) return await waitRun(e, job, c, e.o.quotaWaitMs, `${nameOf(job.platform)}'s daily posting limit is used up. Waiting for room`);
    await progress(1);

    /* 2 · Prepare: check against the manifest, then hand the files over as short-lived public links */
    const h = { s: null as unknown as ScopedTx, tz: start.tz, now: now(), nowWall: "", languages: start.languages };
    const pp = await withWorkspace(e.db, ws, (s) => platformPost({ ...h, s }, post, job.platform, !!c.smallerImage));
    const v = adapter.validate(pp);
    if (!v.ok) {
      const first = v.issues.find((i) => i.severity === "error");
      return await failRun(e, job, c, "permanent", v.issues.filter((i) => i.severity === "error").map((i) => i.message).join(" "), first?.code ?? "invalid", 1);
    }
    let prepared: PreparedMedia;
    try {
      if (e.media) for (const m of pp.media) if (m.mediaId) m.url = await e.media.url(ws, m.mediaId, job.platform, { smaller: !!c.smallerImage });
      prepared = await adapter.prepareMedia(pp);
    } catch (err) {
      return await failRun(e, job, c, "transient", `${nameOf(job.platform)} couldn't take the media yet. Nothing was posted.`, "prepare_failed", 1, 0, err);
    }
    await progress(2);

    /* 3 · Upload: platforms that take the media first (a container, unpublished photos) get it now; what they return is
       saved at once, so a run after a crash reuses it instead of uploading again. One-call platforms skip this. */
    if (adapter.upload && !c.upload && !c.publishCalledAt) {
      const up = await adapter.upload(pp, prepared, acct, key).catch((err: unknown) => ({ ok: false as const, err }));
      if (!up.ok) {
        if ("err" in up) return await failRun(e, job, c, "transient", `${nameOf(job.platform)} didn't take the media. Nothing was posted.`, "upload_failed", 2, 0, up.err);
        return await failRun(e, job, c, errorClassOf(up), up.reason, up.code ?? null, 2, up.retryAfterMs ?? 0);
      }
      c.upload = up.upload;
    }
    await progress(3);

    /* 4 · Processing: wait until the platform says the upload is ready (a reel can take minutes). */
    if (adapter.uploadStatus && c.upload && !c.publishCalledAt) {
      const since = e.leaseClock.now().getTime();
      for (;;) {
        const st = await adapter.uploadStatus(c.upload, acct).catch(() => ({ state: "processing" as const }));
        if (st.state === "ready") break;
        if (st.state === "failed" || st.state === "expired") {
          delete c.upload; // the next try uploads again
          const cls = st.state === "expired" ? "transient" : "permanent";
          return await failRun(e, job, c, cls, st.reason, st.code ?? (st.state === "expired" ? "upload_expired" : "upload_failed"), 3);
        }
        if (e.leaseClock.now().getTime() - since > e.o.processingLimitMs) return await failRun(e, job, c, "transient", `${nameOf(job.platform)} is taking too long to process the media. Nothing was posted.`, "processing_timeout", 3);
        await sleep(e.o.processingPollMs);
      }
    }
    await progress(4);

    /* 5 · Publish */
    const ctx = { prepared, ...(c.upload ? { upload: c.upload as UploadRef } : {}) };
    let result: PublishResult | null = null;
    let fromCheck = false;
    if (job.externalId) {
      result = { ok: true, publishId: job.externalId, url: job.externalUrl ?? "", idempotent: true };
    } else if (c.publishCalledAt && adapter.findExisting) {
      // We called publish before and don't know what happened: look first (jobs.md §4.3).
      result = await adapter.findExisting(pp, acct, key, { ...ctx, calledAt: c.publishCalledAt });
      fromCheck = !!result && !result.ok;
    }
    // (X1 round 9, live double posts) On the browser route a post button that was pressed is never pressed again by
    // itself: when the look finds nothing (the page's check is not reliable enough), the job waits for a person
    // ("It's there" / "Post again"), with no automatic retry.
    const browser = route === "browser";
    if (!result && browser && c.publishCalledAt && !c.repostBy) return await holdForCheck(e, job, c, 4);
    let repostBy: string | undefined;
    if (!result) {
      const personRepost = browser && !!c.repostBy;
      if (browser) {
        c.dispatches = (c.dispatches ?? 0) + 1;
        repostBy = c.repostBy;
        delete c.repostBy;
      }
      c.publishCalledAt = now().toISOString();
      await withWorkspace(e.db, ws, (s) => publishingRepo.update(s, job.id, { checkpoint: c }, ["publishing"]));
      e.crashAt("beforePublish");
      try {
        result = browser ? await adapter.publish(pp, acct, dispatchKey(key, c.dispatches!), { ...ctx, ...(personRepost ? { personRepost: true } : {}) }) : await adapter.publish(pp, acct, key, ctx);
      } catch (err) {
        return await failRun(e, job, c, "unknown", `${nameOf(job.platform)} didn't answer, so we don't know yet if it posted. We'll check before trying again.`, "no_answer", 4, 0, err);
      }
      e.crashAt("afterPublishCall");
    }
    // (X1 round 9) The browser route refused a second post for this job: held for a person, nothing sent.
    if (!result.ok && result.code === NEEDS_CHECK) return await holdForCheck(e, job, c, 4);
    // (X1) No browser can take it now (offline, paused, switched off) or the account's daily cap: wait without a try.
    if (!result.ok && (isWaitCode(result.code) || result.code === CAP_CODE)) {
      if (!fromCheck) delete c.publishCalledAt; // nothing went to a browser (a pending check keeps its mark)
      if (repostBy) c.repostBy = repostBy; // the person's "Post again" still stands: nothing was sent
      return await browserWait(e, job, c, result.code!, result.reason);
    }
    if (!result.ok) {
      // A check that couldn't finish keeps the mark: the next try looks again before it ever posts.
      // the platform said no: nothing was posted. An unknown outcome (the browser stopped after pressing Post) keeps
      // the mark so the next try looks before it posts.
      if (!fromCheck && errorClassOf(result) !== "unknown") {
        delete c.publishCalledAt;
        if (repostBy) c.repostBy = repostBy; // stopped before the post button: the person's "Post again" still stands
      }
      if (result.code === "upload_expired") delete c.upload;
      return await failRun(e, job, c, errorClassOf(result), result.reason, result.code ?? null, 4, result.retryAfterMs ?? 0);
    }
    c.publishId = result.publishId;
    await progress(5, { externalId: result.publishId, externalUrl: result.url || null, outcomeUnknown: false });

    /* 6 · Confirm: the response said it posted; wait while the platform still processes it. */
    const since = now().getTime();
    for (;;) {
      const st = await adapter.status(result.publishId, acct).catch(() => "published" as const);
      if (st !== "processing") break;
      if (e.leaseClock.now().getTime() - since > e.o.processingLimitMs) return await failRun(e, job, c, "transient", `${nameOf(job.platform)} is taking too long to finish the post.`, "processing_timeout", 5);
      await sleep(e.o.processingPollMs);
    }
    return await finish(e, job, c);
  } catch (err) {
    if (err instanceof LostLease) return "skipped";
    if (err instanceof SimulatedCrash) throw err;
    throw err; // a bug or the database: the lease runs out and the reaper picks the job up (§4.4)
  } finally {
    clearInterval(beat);
  }
}

async function finish(e: Engine, job: JobRow, c: Checkpoint): Promise<RunResult> {
  const ws = job.workspaceId;
  const out = outbox();
  const ok = await withWorkspace(e.db, ws, async (s) => {
    const h = await here(s, e);
    const row = await publishingRepo.update(s, job.id, { state: "published", step: 6, note: null, finishedAt: h.now, claimedBy: null, claimExpiresAt: null, checkpoint: c }, ["publishing"]);
    if (!row) return false;
    await publishingRepo.addAttempt(s, job.id, { at: h.now, step: 6, result: "Published" });
    if (row.socialAccountId) await accountsRepo.touchLastPost(s, row.socialAccountId, h.now);
    out.events.push({ type: "job.updated", jobId: job.id, postId: job.postId, state: "published", step: 6 });
    await settlePost(e, h, job.postId, out);
    return true;
  });
  await flush(e, ws, out);
  if (!ok) return "skipped";
  // (X1) A browser post's page is read once a day for a week; the API route keeps its 1 h / 24 h / 7 d windows.
  for (const w of c.route === "browser" ? BROWSER_METRIC_WINDOWS : METRIC_WINDOWS) await e.queue.metrics({ workspaceId: ws, jobId: job.id, window: w.window }, w.afterMs);
  e.log.info({ jobId: job.id, platform: job.platform }, "published");
  return "published";
}

/** jobs.md §5: what a failed step does to the job, the post and the account. */
/** (X1 round 9) Publish was pressed in the browser but the post isn't confirmed: the job ends failed with
 *  `needs_check` and no automatic retry; the card asks the person ("It's there" / "Post again"). */
async function holdForCheck(e: Engine, job: JobRow, c: Checkpoint, step: number): Promise<RunResult> {
  const ws = job.workspaceId;
  const out = outbox();
  const reason = needsCheckText(nameOf(job.platform));
  const result = await withWorkspace(e.db, ws, async (s): Promise<RunResult> => {
    const h = await here(s, e);
    const cur = await publishingRepo.get(s, job.id);
    if (!cur || cur.state !== "publishing" || cur.claimedBy !== e.o.workerId) return "skipped";
    await publishingRepo.addAttempt(s, job.id, { at: h.now, step, result: reason, errorClass: "unknown", errorCode: NEEDS_CHECK, errorDetail: null });
    await publishingRepo.update(s, job.id, { claimedBy: null, claimExpiresAt: null, state: "failed", step, note: reason, outcomeUnknown: true, finishedAt: h.now, checkpoint: { ...c, needsCheck: true } });
    out.events.push({ type: "job.updated", jobId: job.id, postId: job.postId, state: "failed", step });
    await settlePost(e, h, job.postId, out);
    return "failed";
  });
  await flush(e, ws, out);
  return result;
}

/** (X1 round 9) A browser post that was pressed but not confirmed: the person may say where it is or post again. */
export const unconfirmed = (j: Pick<JobRow, "state" | "checkpoint">) => {
  const c = (j.checkpoint ?? {}) as Checkpoint;
  return j.state === "failed" && c.route === "browser" && (!!c.needsCheck || !!c.publishCalledAt);
};

/** (X1 round 9) "It's there": a person confirms the unconfirmed post is on the page (with its link when they have it). */
export async function confirmJob(e: Engine, h: Here, job: JobRow, url: string | null, out: Outbox): Promise<JobRow> {
  if (!unconfirmed(job)) throw new EngineError("conflict", "Only a post we couldn't confirm can be marked as there.");
  const c = cp(job);
  const row = await publishingRepo.update(h.s, job.id, { state: "published", step: 6, note: null, outcomeUnknown: false, externalUrl: url, externalId: url ?? job.externalId ?? `confirmed:${job.id}`, finishedAt: h.now, checkpoint: { ...c, needsCheck: false } }, ["failed"]);
  if (!row) throw new EngineError("conflict", "That job changed. Refresh and try again.");
  await publishingRepo.addAttempt(h.s, job.id, { at: h.now, step: 6, result: "Published (confirmed on the page by a person)" });
  if (row.socialAccountId) await accountsRepo.touchLastPost(h.s, row.socialAccountId, h.now);
  const post = await postsRepo.get(h.s, job.postId);
  if (post) await setPostStatus(h.s, post, "publishStart", null, out);
  out.events.push({ type: "job.updated", jobId: row.id, postId: row.postId, state: "published", step: 6 });
  await settlePost(e, h, job.postId, out);
  return row;
}

async function failRun(e: Engine, job: JobRow, c: Checkpoint, cls: PublishErrorClass, reason: string, code: string | null, step: number, retryAfterMs = 0, err?: unknown): Promise<RunResult> {
  const ws = job.workspaceId;
  const out = outbox();
  if (err) e.log.warn({ err, jobId: job.id, platform: job.platform, cls }, "publish step failed");
  if (code === RATE_LIMITED.account || code === RATE_LIMITED.app) {
    // The platform asked us to slow down: close the gate (this account, or the whole app) and wait without using a try.
    const ms = retryAfterMs > 0 ? retryAfterMs : RATE_LIMITED.defaultWaitMs;
    const [acctKey, appKey] = rateKeys(job.platform, job.socialAccountId ?? "none");
    await e.rate.close(code === RATE_LIMITED.app ? appKey : acctKey, ms);
    return waitRun(e, job, c, ms, `Waiting for ${nameOf(job.platform)}'s rate limit`);
  }
  const result = await withWorkspace(e.db, ws, async (s): Promise<RunResult> => {
    const h = await here(s, e);
    const cur = await publishingRepo.get(s, job.id);
    if (!cur || cur.state !== "publishing" || cur.claimedBy !== e.o.workerId) return "skipped";
    const base = { claimedBy: null, claimExpiresAt: null };

    if (cls === "auth") {
      // On hold: no try used; the account needs a new login (§5).
      await publishingRepo.update(s, job.id, { ...base, state: "reconnect", step: 0, note: reason, checkpoint: { ...c, tries: 0 } });
      if (cur.socialAccountId) {
        const acc = await accountsRepo.get(s, cur.socialAccountId);
        if (acc && acc.status !== "needs_reconnect") {
          await accountsRepo.setStatus(s, acc.id, "needs_reconnect", h.now);
          await notificationsRepo.add(s, { kind: "token_expiring", text: `${nameOf(acc.platform)} needs reconnecting. Posts for it are on hold.`, link: "/app/accounts", at: h.now });
          out.events.push({ type: "account.updated", accountId: acc.id }, { type: "notification.created" });
          out.notices.push({ kind: "reconnect", platform: acc.platform });
        }
      }
      out.events.push({ type: "job.updated", jobId: job.id, postId: job.postId, state: "reconnect", step: 0 });
      await settlePost(e, h, job.postId, out);
      return "held";
    }

    const tries = (c.tries ?? 0) + 1;
    const plan = afterFailure(cls, tries, retryAfterMs, e.o.retryDelaysMs);
    await publishingRepo.addAttempt(s, job.id, { at: h.now, step, result: reason, errorClass: cls, errorCode: code, errorDetail: err instanceof Error ? err.message.slice(0, 500) : null });

    if (plan.action === "retry" || plan.action === "check") {
      const seq = (c.seq ?? 1) + 1;
      const secs = Math.round(plan.delayMs / 1000);
      await publishingRepo.update(s, job.id, {
        ...base,
        state: "queued",
        step: 0,
        runAt: new Date(h.now.getTime() + plan.delayMs),
        outcomeUnknown: plan.action === "check",
        note: `Trying again in ${secs < 60 ? `${secs} s` : `${Math.round(secs / 60)} min`}`,
        checkpoint: { ...c, tries, seq },
      });
      out.publish.push({ ref: { workspaceId: ws, jobId: job.id, seq }, delayMs: plan.delayMs });
      out.events.push({ type: "job.updated", jobId: job.id, postId: job.postId, state: "queued", step: 0 });
      // Told once per job (its first automatic retry), not on every try.
      if (tries === 1 && plan.action === "retry") out.notices.push({ kind: "publish_delayed", postId: job.postId, platform: job.platform, retryAt: new Date(h.now.getTime() + plan.delayMs), reason });
      return "retry";
    }
    await publishingRepo.update(s, job.id, { ...base, state: "failed", step, note: reason, finishedAt: h.now, checkpoint: { ...c, tries } });
    out.events.push({ type: "job.updated", jobId: job.id, postId: job.postId, state: "failed", step });
    await settlePost(e, h, job.postId, out);
    return "failed";
  });
  await flush(e, ws, out);
  return result;
}

/** (X1) A browser-route job no browser can take now: it waits (no try used) and looks again every minute (a browser
 *  coming online wakes it at once). Past the grace window it fails with the code's sentence (and the usual failed
 *  notice, so Telegram tells the owner). The daily cap waits for room and never fails. */
async function browserWait(e: Engine, job: JobRow, c: Checkpoint, code: string, reason: string): Promise<RunResult> {
  const now = e.clock.now();
  const since = c.browserWaitSince ? new Date(c.browserWaitSince) : now;
  const grace = e.browser?.config.graceMs ?? 2 * 3600_000;
  if (code !== CAP_CODE && now.getTime() - since.getTime() >= grace) {
    delete c.browserWaitSince;
    // (R0) nothing went to a browser: the person picks "Post now", "Move to the next good time" or "Skip"
    if (!c.publishCalledAt) c.browserMissed = true;
    return failRun(e, job, c, "permanent", reason, code, 4);
  }
  const next: Checkpoint = { ...c, browserWaitSince: since.toISOString() };
  const note = code === CAP_CODE ? reason : `${reason.split(".")[0]}. Waiting for your browser`;
  return waitRun(e, job, next, code === CAP_CODE ? 30 * 60_000 : BROWSER_WAIT_POLL_MS, note);
}

/** Puts a claimed job back in the queue for later without using a try (rate gate, the platform's own allowance). */
async function waitRun(e: Engine, job: JobRow, c: Checkpoint, delayMs: number, note: string): Promise<RunResult> {
  const ws = job.workspaceId;
  const out = outbox();
  const r = await withWorkspace(e.db, ws, async (s): Promise<RunResult> => {
    const h = await here(s, e);
    const cur = await publishingRepo.get(s, job.id);
    if (!cur || cur.state !== "publishing" || cur.claimedBy !== e.o.workerId) return "skipped";
    const seq = (c.seq ?? 1) + 1;
    const row = await publishingRepo.update(
      s,
      job.id,
      { state: "queued", step: 0, claimedBy: null, claimExpiresAt: null, runAt: new Date(h.now.getTime() + delayMs), note, checkpoint: { ...c, seq } },
      ["publishing"],
    );
    if (!row) return "skipped";
    out.publish.push({ ref: { workspaceId: ws, jobId: job.id, seq }, delayMs });
    out.events.push({ type: "job.updated", jobId: job.id, postId: job.postId, state: "queued", step: 0 });
    return "waiting";
  });
  await flush(e, ws, out);
  return r;
}

/** The platform's live allowance for an account, read at most every `quotaCacheMs` (jobs.md §3.1). A failed read
 *  never blocks posting: the platform still refuses past its limit, and that error retries. */
async function quotaOf(e: Engine, adapter: { quota?: (a: ConnectedAccount) => Promise<{ used: number; limit: number } | null> }, accountId: string, acct: ConnectedAccount) {
  if (!adapter.quota) return null;
  const at = e.leaseClock.now().getTime();
  const hit = e.quotas.get(accountId);
  if (hit && at - hit.at < e.o.quotaCacheMs) return hit;
  const q = await adapter.quota(acct).catch(() => null);
  if (!q) return null;
  const v = { at, used: q.used, limit: q.limit };
  e.quotas.set(accountId, v);
  return v;
}

/* =====================================================================================
   Holding and releasing (logins)
   ===================================================================================== */

/** A new login for a platform: its on-hold posts go back on the schedule (their jobs restart when they are due).
 *  Returns their titles (the connect dialog lists them). */
export async function releaseOnHold(h: Here, platform: string, out: Outbox): Promise<string[]> {
  const held = await accountsRepo.upcomingOn(h.s, platform, ["reconnect"]);
  const back: string[] = [];
  for (const p of held) {
    const to = nextStatus(p.status as PostStatus, "release");
    if (!to) continue;
    await postsRepo.update(h.s, p.id, { status: to, failReason: null });
    out.events.push({ type: "post.updated", postId: p.id });
    back.push(p.title);
  }
  return back;
}

/** A login ended or was removed: jobs that haven't started for that platform wait on hold. */
export async function holdQueued(e: Engine, h: Here, platform: string, out: Outbox): Promise<number> {
  let n = 0;
  const jobs = await h.s.tx
    .select()
    .from(schema.publishJobs)
    .where(and(eq(schema.publishJobs.workspaceId, h.s.workspaceId), eq(schema.publishJobs.platform, platform), eq(schema.publishJobs.state, "queued")));
  for (const j of jobs) {
    const row = await publishingRepo.update(h.s, j.id, { state: "reconnect", step: 0, note: holdText(platform) }, ["queued"]);
    if (!row) continue;
    n++;
    out.events.push({ type: "job.updated", jobId: j.id, postId: j.postId, state: "reconnect", step: 0 });
    await settlePost(e, h, j.postId, out);
  }
  return n;
}
