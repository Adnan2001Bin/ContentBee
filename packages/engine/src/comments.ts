/* (R4, owner decision 2026-12-22 "comment helper") The comment helper on the server side.
   - Reading: which own recent posts are due a comment read (shared/rules/comments.ts decides, at trend reading's pace,
     inside its page budget, one-job-at-a-time and stops), the read-only `readComments` job, and the answer: comments
     cleaned again and stored once (the account's own and already-answered ones left out), old ones pruned.
   - Replying: ONLY after a person approved it, a `postReply` job types the approved text under that one comment. A
     failure after the button (or a timeout) is followed by a `check` job before anything is typed again; a check that
     finds nothing allows one more try (at most REPLY_MAX_POSTS); `ui_changed` before the button stops with the error.
     Never an automatic reply, never on Autopilot's say-so: the only way to `approved` is a person's Approve.
   Every reply step is audited (rules/comments.ts COMMENT_AUDIT). */
import { accountsRepo, auditRepo, browserRepo, commentsRepo, notificationsRepo, systemRepo, withSystem, withWorkspace, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { parseResult, type BrowserPlatform, type JobBody } from "@contentbee/shared/rules/browser-protocol";
import { cleanComment, COMMENT_AUDIT, COMMENT_DEFAULTS, commentKey, commentsPlatforms, postUrlKey, commentsRefreshMs, commentTexts, fillText, isOwn, planNextComments, replyOutcome, type CommentsPlan, type CommentsTarget } from "@contentbee/shared/rules/comments";
import type { TrendPace } from "@contentbee/shared/rules/trends";
import { BROWSER_TIMEOUT_MS, scannedAssetId } from "./browser";
import type { Engine } from "./deps";
import { flush, outbox } from "./publish";

/** How long an approved reply waits for a browser that can post it (then it fails: approve again). */
export const REPLY_PICKUP_MS = 24 * 3600_000;
/** At most this many typed tries per comment (a check comes before the second). */
export const REPLY_MAX_POSTS = 2;
/** The `error` prefix of a reply that may be on the page: the next try looks first. */
export const REPLY_NEEDS_CHECK = "needs_check:";

const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);

export type CommentsOnline = { id: string; accounts: { platform: string; id: string }[] };
export type CommentsState = { on: boolean; plan: CommentsPlan; targets: CommentsTarget[]; open: number };

/** The own accounts whose recent posts can be read, when each platform was last read, and the planner's answer.
 *  `online`: the workspace's browsers that are online and know `readComments`. */
export async function commentsState(
  e: Engine,
  s: ScopedTx,
  base: { now: Date; hour: number; on: boolean; stopped: string[]; pagesToday: Record<string, number>; pace: TrendPace; nextAt: Date | null; openJob: boolean; publishSoon: boolean; online: CommentsOnline[] },
): Promise<CommentsState> {
  const fast = !!e.browser?.config.trends?.fast;
  const tried = await commentsRepo.lastReads(s);
  const targets: CommentsTarget[] = [];
  if (base.on)
    for (const p of commentsPlatforms()) {
      const a = await accountsRepo.forPlatform(s, p);
      if (!a || !/^[\w.:-]+$/.test(a.externalId) || a.externalId.length > 100) continue;
      const posts = await commentsRepo.recentOwnPosts(s, p, new Date(base.now.getTime() - COMMENT_DEFAULTS.recentDays * 864e5), COMMENT_DEFAULTS.postsPerJob);
      const inBrowser = base.online.some((d) => d.accounts.some((x) => x.platform === p && x.id === a.externalId));
      targets.push({ platform: p, accountId: a.id, externalId: a.externalId, posts: posts.map((x) => ({ postId: x.postId, url: x.url })), lastAttemptAt: tried[p] ?? null, inBrowser });
    }
  const plan = planNextComments({
    now: base.now.getTime(),
    hour: base.hour,
    on: base.on,
    targets,
    stopped: base.stopped,
    pagesToday: base.pagesToday,
    pace: base.pace,
    refreshMs: commentsRefreshMs(fast),
    nextAt: base.nextAt?.getTime() ?? null,
    openJob: base.openJob,
    publishSoon: base.publishSoon,
    browserOnline: base.online.length > 0,
  });
  return { on: base.on, plan, targets, open: await commentsRepo.countOpen(s) };
}

async function accountRef(s: ScopedTx, platform: string, withAsset = false): Promise<{ id: string; name: string; handle: string; assetId?: string } | null> {
  const a = await accountsRepo.forPlatform(s, platform);
  if (!a || !/^[\w.:-]+$/.test(a.externalId) || a.externalId.length > 100) return null;
  // (R4 fix 1) a reply needs the account's second id where its tools use one (Facebook: the Page's Business Suite asset
  // id, from a browser's last account scan): Business Suite replies as the Page
  const assetId = withAsset ? await scannedAssetId(s, platform, a.externalId, null) : undefined;
  return { id: a.externalId, name: a.name.slice(0, 200), handle: (a.handle ?? "").slice(0, 100), ...(assetId && /^[\w.:-]+$/.test(assetId) ? { assetId } : {}) };
}

/** The read job's body for one platform's own posts. */
export async function commentsJob(s: ScopedTx, read: CommentsTarget, o: { maxPages: number; pace: TrendPace; resumedAt?: string; day: string }): Promise<JobBody | null> {
  const account = await accountRef(s, read.platform);
  if (!account || account.id !== read.externalId) return null;
  return {
    kind: "readComments",
    platform: read.platform as BrowserPlatform,
    account,
    posts: read.posts.slice(0, o.maxPages),
    maxPages: o.maxPages,
    pauseMs: { min: o.pace.pauseMinMs, max: o.pace.pauseMaxMs },
    dailyPages: o.pace.dailyPages,
    day: o.day,
    ...(o.resumedAt ? { resumedAt: o.resumedAt } : {}),
  };
}

/** A finished comment read: cleaned again; the account's own comments and ones it already answered left out; stored
 *  once; comments older than the keep time pruned. Returns the new comments' ids (they get a suggestion next). */
export async function storeComments(s: ScopedTx, job: browserRepo.JobRow, now: Date): Promise<string[]> {
  const body = job.body as Extract<JobBody, { kind: "readComments" }>;
  const data = parseResult("readComments", job.result);
  await commentsRepo.prune(s, new Date(now.getTime() - COMMENT_DEFAULTS.keepDays * 864e5));
  if (!data) return [];
  const byUrl = new Map(body.posts.map((p) => [postUrlKey(p.url), p]));
  const own = body.account;
  const rows: commentsRepo.NewComment[] = [];
  for (const post of data.posts) {
    // only the posts the job asked for (our own): anything else the page showed is dropped; the link kept is the
    // job's own (the post's stored link), never the page's
    const asked = byUrl.get(postUrlKey(post.url));
    if (!asked) continue;
    const postId = asked.postId;
    const base = asked.url;
    for (const raw of post.comments) {
      const c = cleanComment(raw);
      if (c.replied || !c.text || isOwn(c.author, own)) continue;
      rows.push({ postId, platform: body.platform, postUrl: base, key: commentKey(body.platform, base, c.id), externalId: c.id, author: c.author, text: c.text, commentedAt: c.at ? new Date(c.at) : null, readAt: now });
    }
  }
  const added = await commentsRepo.addNew(s, rows);
  if (added.length)
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: COMMENT_AUDIT.read, targetType: "browser_job", targetId: job.id, detail: { what: `Read ${added.length} new ${added.length === 1 ? "comment" : "comments"} on your ${pname(body.platform)} posts` } });
  return added.map((r) => r.id);
}

/* ---------- replies (after a person's approval only) ---------- */

/** The postReply job for an approved comment: a `check` first when an earlier try may have gone out, else `post`. The
 *  comment goes to `posting`. A browser that knows `postReply` (COMMENTS_MIN_VERSION+) takes it; until then it waits. */
export async function queueReply(e: Engine, s: ScopedTx, row: commentsRepo.CommentRow, _now: Date): Promise<{ jobId: string | null; error?: string }> {
  if (row.status !== "approved" || !row.reply) return { jobId: null, error: "not_approved" };
  const account = await accountRef(s, row.platform, true);
  if (!account) {
    await commentsRepo.update(s, row.id, { status: "failed", error: `No ${pname(row.platform)} account is connected.` }, ["approved"]);
    return { jobId: null, error: "no_account" };
  }
  const check = !!row.error?.startsWith(REPLY_NEEDS_CHECK);
  const n = row.attempts + (check ? 0 : 1);
  const base = `reply:${row.id}:${check ? `c${row.attempts}` : `p${n}`}`;
  const body: JobBody = { kind: "postReply", platform: row.platform as BrowserPlatform, account, url: row.postUrl, comment: { id: row.externalId, author: row.author.slice(0, 60) || "-", start: row.text.slice(0, 120) }, reply: row.reply, mode: check ? "check" : "post" };
  // (R4 fix 1) a key whose job already ended (a person set the comment back to approved, or approved it again) gets a
  // fresh suffix, so the approval always makes a live job; a live job under the key is reused (never two at once)
  let key = base;
  let job: browserRepo.JobRow | null = null;
  for (let k = 0; k < 6 && !job; k++) {
    key = k ? `${base}:r${k}` : base;
    const made = await browserRepo.createJob(s, { kind: "postReply", key, platform: row.platform, socialAccountId: null, deviceId: null, body, expiresAt: new Date(e.leaseClock.now().getTime() + REPLY_PICKUP_MS) });
    if (made.fresh || made.row.state === "pending" || made.row.state === "sent") job = made.row;
  }
  if (!job) return { jobId: null, error: "no_key" };
  await commentsRepo.update(s, row.id, { status: "posting", jobKey: key, attempts: n }, ["approved"]);
  return { jobId: job.id };
}

/** Approved replies waiting for a job (a browser connecting, the tick). */
export async function dispatchReplies(e: Engine, workspaceId: string): Promise<number> {
  const n = await withWorkspace(e.db, workspaceId, async (s) => {
    let made = 0;
    for (const r of await commentsRepo.approvedWaiting(s)) if ((await queueReply(e, s, r, e.clock.now())).jobId) made++;
    return made;
  });
  if (n) e.browser?.wake?.(workspaceId);
  return n;
}

export type ReplyOutcome = "replied" | "failed" | "check" | "retry" | "ignored";

/** A browser answered (or housekeeping ended) a postReply job. */
export async function replyAnswer(e: Engine, job: browserRepo.JobRow): Promise<ReplyOutcome> {
  if (job.kind !== "postReply") return "ignored";
  const body = job.body as Extract<JobBody, { kind: "postReply" }>;
  const out = outbox();
  let wake = false;
  const res = await withWorkspace(e.db, job.workspaceId, async (s): Promise<ReplyOutcome> => {
    const row = await commentsRepo.byJobKey(s, job.key);
    if (!row || row.status !== "posting") return "ignored";
    const now = e.clock.now();
    const t = commentTexts();
    const vars = { author: row.author, platform: pname(row.platform) };
    const audit = (action: string, what: string) => auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action, targetType: "comment", targetId: row.id, detail: { what } });
    const fail = async (error: string, what: string) => {
      await commentsRepo.update(s, row.id, { status: "failed", error }, ["posting"]);
      await audit(COMMENT_AUDIT.failed, what);
      await notificationsRepo.add(s, { kind: "comment_new", text: fillText(t.failed, { ...vars, reason: error.replace(REPLY_NEEDS_CHECK, "") }).slice(0, 600), link: "/app/approvals?tab=comments", at: now });
      out.events.push({ type: "notification.created" });
      out.notices.push({ kind: "comment_reply", commentId: row.id, ok: false });
      return "failed" as const;
    };
    const again = async (what: string) => {
      // look first / one more try: back to approved, and the next job is made now
      const cur = await commentsRepo.update(s, row.id, { status: "approved", error: what }, ["posting"]);
      if (cur) await queueReply(e, s, cur, now);
      wake = true;
    };
    if (job.state === "done") {
      const d = parseResult("postReply", job.result);
      if (d?.found) {
        await commentsRepo.update(s, row.id, { status: "replied", repliedAt: now, error: null }, ["posting"]);
        await audit(COMMENT_AUDIT.replied, `Replied to ${row.author} on ${pname(row.platform)}${d.repeated ? " (it was there already)" : ""}`);
        out.events.push({ type: "notification.created" });
        out.notices.push({ kind: "comment_reply", commentId: row.id, ok: true });
        return "replied";
      }
      // a check that found nothing: the reply isn't there, so one more try is safe (within the limit)
      if (body.mode === "check" && row.attempts < REPLY_MAX_POSTS) {
        await audit(COMMENT_AUDIT.failed, `The reply to ${row.author} on ${pname(row.platform)} wasn't on the page: trying once more`);
        await again("");
        return "retry";
      }
      return fail("The reply didn't show under the comment. Approve it again to try once more.", `The reply to ${row.author} on ${pname(row.platform)} didn't go out`);
    }
    // failed, timed out or cancelled
    const code = job.errorCode ?? "internal";
    const stage = (job.errorStage === "after_submit" ? "after_submit" : "before_submit") as "after_submit" | "before_submit";
    if (body.mode === "check") return fail(`${REPLY_NEEDS_CHECK}${fillText(t.notConfirmed, vars)}`, `${BRAND.name} couldn't check the reply to ${row.author} on ${pname(row.platform)} (${code})`);
    const next = replyOutcome({ code, stage });
    if (next === "check_first") {
      await audit(COMMENT_AUDIT.failed, `The browser stopped after typing the reply to ${row.author} on ${pname(row.platform)} (${code}): looking before any second try`);
      await again(REPLY_NEEDS_CHECK);
      return "check";
    }
    return fail((job.errorMessage || code).slice(0, 300), `The reply to ${row.author} on ${pname(row.platform)} didn't go out (${code})`);
  });
  await flush(e, job.workspaceId, out);
  if (wake) e.browser?.wake?.(job.workspaceId);
  return res;
}

/** The gateway's loop: approved replies no browser took in time fail (approve again), and replies a browser took but
 *  never answered end as a timeout after the button (a check before any second try). */
export async function commentsHousekeeping(e: Engine): Promise<{ expired: number; timeouts: number }> {
  const now = e.leaseClock.now();
  const { expired, timeouts } = await withSystem(e.systemDb, async (s) => ({
    expired: await browserRepo.expireReplies(s, now),
    timeouts: await browserRepo.timeoutReplies(s, new Date(now.getTime() - BROWSER_TIMEOUT_MS.postReply - 60_000), now),
  }));
  for (const j of timeouts) await replyAnswer(e, j).catch((err) => e.log.error({ err, jobId: j.id }, "reply timeout not handled"));
  // (R4 fix 1) approved replies with no live job (set back to approved by hand, or a crash between steps) get one now
  const waiting = await withSystem(e.systemDb, (s) => systemRepo.workspacesWithApprovedComments(s));
  for (const ws of waiting) await dispatchReplies(e, ws).catch((err) => e.log.error({ err, workspaceId: ws }, "approved replies not queued"));
  for (const j of expired)
    await withWorkspace(e.db, j.workspaceId, async (s) => {
      const row = await commentsRepo.byJobKey(s, j.key);
      if (row?.status === "posting") await commentsRepo.update(s, row.id, { status: "failed", error: commentTexts().waitingBrowser.replace(/^Approved: /, "No browser took it in time: ") }, ["posting"]);
    }).catch(() => {});
  return { expired: expired.length, timeouts: timeouts.length };
}
