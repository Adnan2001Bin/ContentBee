/* Rows → the shapes the pages use (the same as the mock's), in the workspace's wall time. Never a token. */
import { unconfirmed } from "./publish";
import { publishingRepo, type accountsRepo } from "@contentbee/db";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { accountHealth } from "@contentbee/shared/rules/publishing";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import type { PublishJob, SocialAccount } from "@contentbee/shared/types";

export function toPublishJob(j: publishingRepo.JobWithAttempts, tz: string): PublishJob {
  return {
    id: j.id,
    postId: j.postId,
    platform: j.platform as PlatformId,
    state: j.state as PublishJob["state"],
    step: j.step,
    ...(j.startedAt ? { startedAt: instantToWallTime(j.startedAt, tz) } : {}),
    ...(j.note ? { note: j.note } : {}),
    attempts: j.attempts.map((a) => ({ n: a.n, at: instantToWallTime(a.at, tz), result: a.result })),
    ...(j.externalUrl ? { url: j.externalUrl } : {}),
    ...(j.firstResults ? { firstResults: j.firstResults } : {}),
    ...(unconfirmed(j) ? { needsCheck: true } : {}),
    ...(publishingRepo.isBrowserMissed(j) ? { browserMissed: true } : {}),
  };
}

const DAY = 864e5;

export function toSocialAccount(a: accountsRepo.AccountView, tz: string, now: Date): SocialAccount {
  const ends = a.tokenExpiresAt?.getTime() ?? null;
  return {
    id: a.id,
    platform: a.platform as PlatformId,
    name: a.name,
    handle: a.handle,
    accountType: a.accountType,
    followers: a.followers,
    health: accountHealth(a.status, ends, now.getTime()),
    // A platform that gives no end (a never-expiring token) shows the usual 60 days from now.
    tokenExpiresAt: instantToWallTime(new Date(ends ?? now.getTime() + 60 * DAY), tz),
    lastPostAt: a.lastPostAt ? instantToWallTime(a.lastPostAt, tz) : null,
    link: a.link === "browser" ? "browser" : "oauth",
    avatarUrl: a.avatarUrl ?? null,
  };
}
