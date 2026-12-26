/* Publishing engine for the demo: turns content items into platform posts and runs them through the
   platform adapters from the registry (all mock adapters in the frontend phase). */
import { BRAND } from "@contentbee/shared/brand";
import { registry } from "@contentbee/shared/platforms/registry";
import { platformNames } from "@contentbee/shared/rules/registry-text";
import type { ConnectedAccount, MediaRef, PlatformId, PlatformPost } from "@contentbee/shared/platforms/types";
import { addAudit, addNotification, getDb, nowWall, toInstant } from "./state";
import type { ContentItem, PostStatus, PublishJob, SocialAccount } from "@contentbee/shared/types";

const STEPS_TOTAL = 6;

function mediaFor(item: ContentItem): MediaRef[] {
  switch (item.format) {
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

export function toPlatformPost(item: ContentItem, platform: PlatformId, lang?: string): PlatformPost {
  const db = getDb();
  const l = lang ?? db.workspace.languages.perPlatform?.[platform] ?? db.workspace.languages.default;
  return { id: item.id, platform, format: item.format, caption: item.captions[l] ?? Object.values(item.captions)[0] ?? "", media: mediaFor(item) };
}

export function toConnected(acc: SocialAccount): ConnectedAccount {
  return {
    id: acc.id,
    platform: acc.platform,
    name: acc.name,
    handle: acc.handle,
    accountType: registry.manifest(acc.platform).accountTypes[0],
    followers: acc.followers,
    token: {
      state: acc.health === "needs_reconnect" ? "expired" : acc.health === "expiring" ? "expiring" : "ok",
      expiresAt: acc.tokenExpiresAt,
    },
  };
}

function upsertJob(postId: string, platform: PlatformId): PublishJob {
  const db = getDb();
  const id = `job-${postId}-${platform}`;
  let job = db.jobs.find((j) => j.id === id);
  if (!job) {
    job = { id, postId, platform, state: "queued", step: 0, attempts: [] };
    db.jobs.unshift(job);
  }
  return job;
}

/** Publishes one platform version now. Returns the job's final state. */
export async function publishVersion(item: ContentItem, platform: PlatformId): Promise<PublishJob> {
  const db = getDb();
  const job = upsertJob(item.id, platform);
  const acc = db.accounts.find((a) => a.platform === platform);
  job.startedAt = nowWall();
  const n = job.attempts.length + 1;
  if (!acc || acc.health === "needs_reconnect") {
    job.state = "reconnect";
    job.step = 0;
    job.attempts.push({ n, at: nowWall(), result: `${registry.manifest(platform).name} needs reconnecting. Nothing was posted.` });
    return job;
  }
  const adapter = registry.get(platform);
  const res = await adapter.publish(toPlatformPost(item, platform), toConnected(acc), `${item.id}:${platform}:${n}`);
  if (res.ok) {
    job.state = "published";
    job.step = STEPS_TOTAL;
    job.url = res.url;
    job.note = undefined;
    job.attempts.push({ n, at: nowWall(), result: "Published" });
  } else {
    job.state = "failed";
    job.step = 3;
    job.attempts.push({ n, at: nowWall(), result: res.reason });
  }
  return job;
}

/** Publishes every platform version of a post and sets the post's status from the results. */
export async function publishPostNow(postId: string): Promise<PostStatus> {
  const db = getDb();
  const item = db.posts.find((p) => p.id === postId);
  if (!item) throw new Error(`Unknown post ${postId}`);
  item.status = "publishing";
  const jobs = [];
  for (const platform of item.platforms) jobs.push(await publishVersion(item, platform));
  const failed = jobs.find((j) => j.state === "failed");
  const reconnect = jobs.find((j) => j.state === "reconnect");
  if (failed) {
    item.status = "failed";
    item.failReason = failed.attempts.at(-1)?.result;
    addNotification("publish_failed", `“${item.title}” failed on ${registry.manifest(failed.platform).name}`);
    addAudit(BRAND.ai, "ai", `Publishing “${item.title}” failed on ${registry.manifest(failed.platform).name}`);
  } else if (reconnect) {
    item.status = "reconnect";
    item.failReason = reconnect.attempts.at(-1)?.result;
  } else {
    item.status = "published";
    item.failReason = undefined;
    const names = platformNames(item.platforms);
    addNotification("published", `“${item.title}” published on ${names}`);
    addAudit(BRAND.ai, db.workspace.modes[item.platforms[0]] === "autopilot" ? "autopilot" : "ai", `Published “${item.title}” on ${names}`);
  }
  return item.status;
}

/** Publishes every scheduled or approved post whose time has come. */
export async function publishDuePosts(): Promise<Array<{ id: string; title: string; status: PostStatus }>> {
  const db = getDb();
  const due = db.posts
    .filter((p) => (p.status === "scheduled" || p.status === "approved") && toInstant(p.scheduledAt) <= db.nowMs)
    .sort((a, b) => toInstant(a.scheduledAt) - toInstant(b.scheduledAt));
  const out = [];
  for (const p of due) out.push({ id: p.id, title: p.title, status: await publishPostNow(p.id) });
  return out;
}
