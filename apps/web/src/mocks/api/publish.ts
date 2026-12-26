/* Mock accounts + publishing-queue API additions (F10): the "after the token ends" demo switch, coming-soon
   sign-up, starting a live publish, and retries (also with a smaller image). */
import { BRAND } from "@contentbee/shared/brand";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { publishVersion } from "../publishing";
import { addAudit, addNotification, getDb, nowWall, me } from "../state";
import type { ContentItem, PublishJob } from "@contentbee/shared/types";
import { avoidHours } from "@contentbee/shared/rules/learning";
import { nextGoodTime } from "@contentbee/shared/rules/posts";
import { browserTexts } from "@contentbee/shared/rules/browser-texts";
import { bestGrid } from "./planning";
import { ApiError, read, write } from "./core";

const findPost = (id: string) => {
  const p = getDb().posts.find((x) => x.id === id);
  if (!p) throw new ApiError("That post no longer exists.", "not_found");
  return p;
};

/** Upcoming posts that use this platform from `from` on (they need the connection). */
export function postsNeeding(platform: PlatformId, from: string) {
  return getDb().posts.filter((p) => p.platforms.includes(platform) && ["scheduled", "approved", "reconnect"].includes(p.status) && p.scheduledAt >= from);
}

/** A fresh login for a platform puts its on-hold posts back on schedule. */
export function restoreOnHold(platform: PlatformId) {
  const db = getDb();
  const back: string[] = [];
  for (const p of db.posts) if (p.status === "reconnect" && p.platforms.includes(platform)) {
    p.status = "scheduled";
    p.failReason = undefined;
    back.push(p.title);
  }
  for (const j of db.jobs) if (j.platform === platform && j.state === "reconnect") { j.state = "queued"; j.step = 0; }
  return back;
}

export const accountsExtraApi = {
  /** Demo switch: "Today" or after an expiring token has ended. */
  demo: () =>
    read("shell", () => {
      const db = getDb();
      const ids = db.demoExpired ?? [];
      const acc = db.accounts.find((a) => a.health === "expiring" || ids.includes(a.id));
      return { after: ids.length > 0, endsAt: acc?.tokenExpiresAt ?? null };
    }, () => ({ after: false, endsAt: null })),
  setDemo: (after: boolean) =>
    write(() => {
      const db = getDb();
      if (after) {
        const ids = db.accounts.filter((a) => a.health === "expiring").map((a) => a.id);
        for (const a of db.accounts) if (ids.includes(a.id)) a.health = "needs_reconnect";
        db.demoExpired = ids;
      } else {
        for (const a of db.accounts) if (db.demoExpired?.includes(a.id) && a.health === "needs_reconnect") a.health = "expiring";
        db.demoExpired = [];
      }
      return { after };
    }),
  /** "Notify me" for platforms that are coming soon. */
  notifySoon: () =>
    write(() => {
      const db = getDb();
      db.notifySoon = true;
      addAudit(me().name, "web", "Asked to hear when more platforms arrive");
      return true;
    }),
  notifySoonOn: () => read("shell", () => !!getDb().notifySoon, () => false),
};

export const publishExtraApi = {
  /** Publish now: the post goes live and each platform job starts at step 0 (the page runs the steps). */
  start: (postId: string) =>
    write(() => {
      const db = getDb();
      const p = findPost(postId);
      if (!["scheduled", "approved"].includes(p.status)) throw new ApiError("Only scheduled or approved posts can publish now.", "conflict");
      if (db.workspace.pausedUntil) throw new ApiError("Posting is paused. Resume posting first.", "conflict");
      p.status = "publishing";
      for (const platform of p.platforms) {
        const id = `job-${p.id}-${platform}`;
        let j = db.jobs.find((x) => x.id === id);
        if (!j) { j = { id, postId: p.id, platform, state: "queued", step: 0, attempts: [] }; db.jobs.unshift(j); }
        Object.assign(j, { state: "publishing", step: 0, startedAt: nowWall(), note: "Checking the account" } satisfies Partial<PublishJob>);
      }
      addAudit(me().name, "web", `Started publishing “${p.title}” now`);
      return p;
    }),
  /** Try a failed job again (optionally with a smaller image first). */
  retry: (jobId: string, opts: { smallerImage?: boolean; repost?: boolean } = {}) =>
    write(async () => {
      const db = getDb();
      const job = db.jobs.find((j) => j.id === jobId);
      if (!job) throw new ApiError("That publish job no longer exists.", "not_found");
      const post = findPost(job.postId);
      if (post.status === "published") throw new ApiError("It's already published.", "conflict");
      const name = registry.manifest(job.platform).name;
      // (X1 round 9) a post we pressed Publish on but couldn't confirm goes again only when the person chose "Post again"
      if (job.needsCheck && !opts.repost) throw new ApiError(`We pressed Publish on ${name} before and couldn't confirm the post. Check your page, then choose “It's there” or “Post again”.`, "conflict");
      if (job.needsCheck) delete job.needsCheck;
      if (opts.smallerImage) addAudit(BRAND.ai, "ai", `Made the image for “${post.title}” smaller (1080 px) for ${name}`);
      const res = await publishVersion(post, job.platform);
      const all = db.jobs.filter((j) => j.postId === post.id);
      if (all.every((j) => j.state === "published")) {
        post.status = "published";
        post.failReason = undefined;
        addNotification("published", `“${post.title}” published on ${name}`);
      } else if (res.state === "failed") {
        post.status = "failed";
        post.failReason = res.attempts.at(-1)?.result;
      } else if (res.state === "reconnect") {
        post.status = "reconnect";
        post.failReason = res.attempts.at(-1)?.result;
      }
      addAudit(me().name, "web", `Retried “${post.title}” on ${name}: ${res.state}`);
      return res;
    }),
  /** (X1 round 9) "It's there": the person found the unconfirmed post on the page. */
  confirm: (jobId: string, url?: string) =>
    write(() => {
      const db = getDb();
      const job = db.jobs.find((j) => j.id === jobId);
      if (!job) throw new ApiError("That publish job no longer exists.", "not_found");
      if (!job.needsCheck || job.state !== "failed") throw new ApiError("Only a post we couldn't confirm can be marked as there.", "conflict");
      const post = findPost(job.postId);
      const name = registry.manifest(job.platform).name;
      Object.assign(job, { state: "published", step: 6, note: undefined, ...(url ? { url } : {}) } satisfies Partial<PublishJob>);
      delete job.needsCheck;
      job.attempts.push({ n: job.attempts.length + 1, at: nowWall(), result: "Published (confirmed on the page by a person)" });
      const all = db.jobs.filter((j) => j.postId === post.id);
      if (all.every((j) => j.state === "published")) {
        post.status = "published";
        post.failReason = undefined;
      }
      addAudit(me().name, "web", `Confirmed “${post.title}” is on ${name}${url ? `: ${url}` : ""}`);
      return job;
    }),
  /** (R0) A browser post that missed its time (no browser online): post now, move to the next good time, or skip. */
  missed: (postId: string, choice: "post_now" | "next_time" | "skip") =>
    write(async (): Promise<{ post: ContentItem; jobs: PublishJob[] }> => {
      const db = getDb();
      const post = findPost(postId);
      const failed = db.jobs.filter((j) => j.postId === post.id && j.state === "failed");
      const t = browserTexts(db.workspace.languages.default).missed;
      const answer = () => ({ post, jobs: db.jobs.filter((j) => j.postId === post.id) });
      if (post.status !== "failed" || !failed.length || !failed.every((j) => j.browserMissed)) {
        if (db.lastMissed?.postId === post.id && db.lastMissed.choice === choice) return answer();
        throw new ApiError("This post isn't waiting for a choice after a missed time any more.", "conflict");
      }
      if (choice === "post_now") {
        if (db.workspace.pausedUntil) throw new ApiError("Posting is paused. Resume posting first.", "conflict");
        for (const j of failed) {
          delete j.browserMissed;
          await publishVersion(post, j.platform);
        }
        const all = db.jobs.filter((j) => j.postId === post.id);
        if (all.every((j) => j.state === "published")) {
          post.status = "published";
          post.failReason = undefined;
        } else post.failReason = all.find((j) => j.state === "failed")?.attempts.at(-1)?.result;
      } else if (choice === "next_time") {
        const taken = db.posts.filter((p) => p.id !== post.id).map((p) => p.scheduledAt);
        const at = nextGoodTime(bestGrid(), nowWall(), taken, avoidHours(db.analytics.lessons ?? [], db.analytics.insights));
        if (!at) throw new ApiError(t.noTime, "conflict");
        post.scheduledAt = at;
        post.status = "scheduled";
        post.failReason = undefined;
      } else {
        post.status = "draft";
        post.failReason = undefined;
      }
      db.lastMissed = { postId: post.id, choice };
      const label = choice === "post_now" ? t.postNow : choice === "next_time" ? t.nextTime : t.skip;
      addAudit(me().name, "web", `Chose “${label}” for “${post.title}” after it missed its time (no browser was online)`);
      return answer();
    }),
};
