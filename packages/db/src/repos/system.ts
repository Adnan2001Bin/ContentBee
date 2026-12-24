/* Named cross-workspace queries (cb_system, BYPASSRLS; specs/backend/data-model.md §2.4). Each returns ids or small
   facts; the caller then works inside withWorkspace(). Keep this list short and reviewed: nothing here may return
   another workspace's content. */
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { aiRuns, brainSignals, postComments, campaigns, insights, platformDataRequests, researchReports, mediaAssets, mediaLinks, members, plans, posts, postVersions, publishJobs, socialAccounts, telegramLinkCodes, telegramLinks, telegramMessages, telegramUpdates, workspacePlatformModes, workspaces } from "../schema";
import type { SystemTx } from "../scope";
import { COMMENT_DEFAULTS } from "@contentbee/shared/rules/comments";


/** (AD1) A workspace the schedules work for: active and not suspended by staff. */
const liveWorkspace = () => and(eq(workspaces.status, "active"), isNull(workspaces.suspendedAt))!;

export type Membership = { workspaceId: string; name: string; status: string; role: string; memberId: string; managedBy: string | null };

/** The workspaces a user is an active member of (the session and the agency switcher), oldest membership first. */
export function membershipsForUser(s: SystemTx, userId: string): Promise<Membership[]> {
  return s.tx
    .select({ workspaceId: workspaces.id, name: workspaces.name, status: workspaces.status, role: members.role, memberId: members.id, managedBy: workspaces.managedByWorkspaceId })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(and(eq(members.userId, userId), eq(members.status, "active"), ne(workspaces.status, "deletion_pending")))
    .orderBy(asc(members.createdAt), asc(workspaces.id));
}

export type InviteHit = { workspaceId: string; memberId: string; email: string; expiresAt: Date | null; workspaceName: string };

/** An open invite by the hash of its token (the token itself is never stored). */
export async function inviteByTokenHash(s: SystemTx, tokenHash: string): Promise<InviteHit | null> {
  const [row] = await s.tx
    .select({ workspaceId: members.workspaceId, memberId: members.id, email: members.email, expiresAt: members.inviteExpiresAt, workspaceName: workspaces.name })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(and(eq(members.inviteTokenHash, tokenHash), eq(members.status, "invited"), ne(workspaces.status, "deletion_pending")));
  return row ?? null;
}

export type PlanRow = typeof plans.$inferSelect;

/** The plan catalogue (global, public): the pricing page. */
export function planCatalogue(s: SystemTx): Promise<PlanRow[]> {
  return s.tx.select().from(plans).orderBy(asc(plans.position), asc(plans.id));
}

/* ---------- media (B5) ---------- */

export type LinkHit = { workspaceId: string; mediaId: string; storageKey: string; mime: string };

/** A public media link that has not expired, by the hash of its token. Returns only where the file is, nothing else. */
export async function mediaLinkByTokenHash(s: SystemTx, tokenHash: string, now: Date): Promise<LinkHit | null> {
  const [row] = await s.tx
    .select({ workspaceId: mediaLinks.workspaceId, mediaId: mediaLinks.mediaId, storageKey: mediaAssets.storageKey, mime: mediaAssets.mime })
    .from(mediaLinks)
    .innerJoin(mediaAssets, and(eq(mediaAssets.workspaceId, mediaLinks.workspaceId), eq(mediaAssets.id, mediaLinks.mediaId)))
    .where(and(eq(mediaLinks.tokenHash, tokenHash), gt(mediaLinks.expiresAt, now), eq(mediaAssets.status, "ready"), sql`${mediaAssets.deletedAt} is null`));
  return row ?? null;
}

export type MediaGarbage = { workspaceId: string; id: string; storageKey: string };

/** Files to delete (jobs.md §6, maintenance): uploads never finished (pending/scanning past `stale`), rejected files
 *  past `rejected`, removed files and their copies past `removed`, and platform variants past `variants` (made again
 *  when needed; (A7) a product photo's cut-out is kept with its photo, it costs money to make). A file still used as a logo, a video output or in a Telegram message is never picked. */
export function mediaGarbage(s: SystemTx, cut: { stale: Date; rejected: Date; removed: Date; variants: Date }, limit = 500): Promise<MediaGarbage[]> {
  const m = mediaAssets;
  return s.tx
    .select({ workspaceId: m.workspaceId, id: m.id, storageKey: m.storageKey })
    .from(m)
    .where(
      sql`(
        (${m.status} in ('pending', 'scanning') and ${m.createdAt} < ${cut.stale})
        or (${m.status} = 'rejected' and ${m.createdAt} < ${cut.rejected})
        or (${m.deletedAt} is not null and ${m.deletedAt} < ${cut.removed})
        or exists (select 1 from media_assets p where p.workspace_id = ${m.workspaceId} and p.id = ${m.parentId} and p.deleted_at is not null and p.deleted_at < ${cut.removed})
        or (${m.parentId} is not null and ${m.purpose} not in ('thumb', 'cutout') and ${m.createdAt} < ${cut.variants})
      )
      and not exists (select 1 from brand_kits b where b.workspace_id = ${m.workspaceId} and (b.logo_media_id = ${m.id} or b.logo_dark_media_id = ${m.id}))
      and not exists (select 1 from video_projects v where v.workspace_id = ${m.workspaceId} and v.output_media_id = ${m.id})
      and not exists (select 1 from telegram_messages t where t.workspace_id = ${m.workspaceId} and t.image_media_id = ${m.id})`,
    )
    .orderBy(asc(m.createdAt))
    .limit(limit);
}

/** Deletes media rows (after their objects are gone). Children first is not needed: derived rows cascade. */
export async function deleteMedia(s: SystemTx, rows: { workspaceId: string; id: string }[]): Promise<number> {
  let n = 0;
  for (const r of rows) {
    const out = await s.tx.delete(mediaAssets).where(and(eq(mediaAssets.workspaceId, r.workspaceId), eq(mediaAssets.id, r.id))).returning({ id: mediaAssets.id });
    n += out.length;
  }
  return n;
}

/** Removes public links that have expired. */
export async function deleteExpiredLinks(s: SystemTx, now: Date): Promise<number> {
  const out = await s.tx.delete(mediaLinks).where(lt(mediaLinks.expiresAt, now)).returning({ t: mediaLinks.tokenHash });
  return out.length;
}

/* ---------- publishing (B7, jobs.md §3) ---------- */

export type DuePost = { workspaceId: string; postId: string };

/** The tick (jobs.md §3.1): approved or scheduled posts whose time has come, in active workspaces that are not paused,
 *  outside paused campaigns, with no live job yet. Ids only; each is then handled inside its workspace. */
export function duePosts(s: SystemTx, now: Date, limit = 500): Promise<DuePost[]> {
  return s.tx
    .select({ workspaceId: posts.workspaceId, postId: posts.id })
    .from(posts)
    .innerJoin(workspaces, eq(workspaces.id, posts.workspaceId))
    .leftJoin(campaigns, and(eq(campaigns.workspaceId, posts.workspaceId), eq(campaigns.id, posts.campaignId)))
    .where(
      and(
        inArray(posts.status, ["approved", "scheduled"]),
        lte(posts.scheduledAt, now),
        isNull(posts.deletedAt),
        liveWorkspace(),
        eq(workspaces.pausedForever, false),
        or(isNull(workspaces.pausedUntil), lte(workspaces.pausedUntil, now)),
        or(isNull(campaigns.id), eq(campaigns.paused, false)),
        sql`not exists (select 1 from ${publishJobs} j where j.workspace_id = ${posts.workspaceId} and j.post_id = ${posts.id} and j.state in ('queued', 'publishing'))`,
      ),
    )
    .orderBy(asc(posts.scheduledAt), asc(posts.id))
    .limit(limit);
}

/** (A2) Idea posts ContentBee writes ahead of time: never written by the AI yet, due in (now, until], on at least one
 *  platform, in active workspaces that are not paused. (R0) Every mode: `autopilot` = at least one of its platforms runs
 *  on Autopilot (the A2 hand-on), else the post is written and sent for approval as a finished post. A post a person
 *  saved in the editor is a draft, not an idea, so it is never picked; words saved while the job runs are kept
 *  (saveCaptions). Ids only. */
export function prewriteIdeas(s: SystemTx, now: Date, until: Date, limit = 200): Promise<(DuePost & { autopilot: boolean })[]> {
  return s.tx
    .select({
      workspaceId: posts.workspaceId,
      postId: posts.id,
      // (R3) the trend check's extra post is never Autopilot's: it is written and sent for approval like Approval mode's
      autopilot: sql<boolean>`(("posts"."plan"->'trend'->>'key') is null and exists (select 1 from ${postVersions} v join ${workspacePlatformModes} m on m.workspace_id = v.workspace_id and m.platform = v.platform where v.workspace_id = "posts"."workspace_id" and v.post_id = "posts"."id" and m.mode = 'autopilot'))`,
    })
    .from(posts)
    .innerJoin(workspaces, eq(workspaces.id, posts.workspaceId))
    .where(
      and(
        eq(posts.status, "idea"),
        isNull(posts.deletedAt),
        isNull(posts.ai),
        gt(posts.scheduledAt, now),
        lte(posts.scheduledAt, until),
        liveWorkspace(),
        eq(workspaces.pausedForever, false),
        or(isNull(workspaces.pausedUntil), lte(workspaces.pausedUntil, now)),
        sql`exists (select 1 from ${postVersions} v where v.workspace_id = "posts"."workspace_id" and v.post_id = "posts"."id")`,
        // (A4 fix) A pre-write that failed for a reason only a person can fix (out of stock, giveaway details) told
        // the team once; it isn't tried (and told) again every hour, only after a day or once the post changed.
        // (Outer columns written out in full: inside a subquery an unqualified name would mean the inner table's.)
        sql`not exists (select 1 from ${aiRuns} r where r.workspace_id = "posts"."workspace_id" and r.task = 'post.generate' and r.status = 'failed' and r.input->>'postId' = "posts"."id"::text and r.finished_at > ${new Date(now.getTime() - 864e5)} and r.finished_at > "posts"."updated_at")`,
      ),
    )
    .orderBy(asc(posts.scheduledAt), asc(posts.id))
    .limit(limit);
}

/** (A2) The Autopilot part of `prewriteIdeas`: posts with at least one platform on Autopilot. */
export async function autopilotIdeas(s: SystemTx, now: Date, until: Date, limit = 200): Promise<DuePost[]> {
  return (await prewriteIdeas(s, now, until, limit)).filter((d) => d.autopilot).map(({ workspaceId, postId }) => ({ workspaceId, postId }));
}

/** (R0) Approved or scheduled posts due in (from, to] in active, unpaused workspaces whose campaign isn't paused and
 *  that have no live publish job: the posts the before-post browser check looks at. Ids only. */
/** (I1) Posts that will go out between `from` and `to` and may still need the owner's photo or video: not a text post,
 *  not on their way out, in an active, unpaused workspace and campaign. The caller works out the need per post. */
export function mediaAskPosts(s: SystemTx, from: Date, to: Date, limit = 500): Promise<DuePost[]> {
  return s.tx
    .select({ workspaceId: posts.workspaceId, postId: posts.id })
    .from(posts)
    .innerJoin(workspaces, eq(workspaces.id, posts.workspaceId))
    .leftJoin(campaigns, and(eq(campaigns.workspaceId, posts.workspaceId), eq(campaigns.id, posts.campaignId)))
    .where(
      and(
        inArray(posts.status, ["idea", "draft", "review", "approved", "scheduled"]),
        ne(posts.format, "text"),
        gt(posts.scheduledAt, from),
        lte(posts.scheduledAt, to),
        isNull(posts.deletedAt),
        liveWorkspace(),
        eq(workspaces.pausedForever, false),
        or(isNull(workspaces.pausedUntil), lte(workspaces.pausedUntil, from)),
        or(isNull(campaigns.id), eq(campaigns.paused, false)),
      ),
    )
    .orderBy(asc(posts.scheduledAt), asc(posts.id))
    .limit(limit);
}

export function soonPosts(s: SystemTx, from: Date, to: Date, limit = 500): Promise<DuePost[]> {
  return s.tx
    .select({ workspaceId: posts.workspaceId, postId: posts.id })
    .from(posts)
    .innerJoin(workspaces, eq(workspaces.id, posts.workspaceId))
    .leftJoin(campaigns, and(eq(campaigns.workspaceId, posts.workspaceId), eq(campaigns.id, posts.campaignId)))
    .where(
      and(
        inArray(posts.status, ["approved", "scheduled"]),
        gt(posts.scheduledAt, from),
        lte(posts.scheduledAt, to),
        isNull(posts.deletedAt),
        liveWorkspace(),
        eq(workspaces.pausedForever, false),
        or(isNull(workspaces.pausedUntil), lte(workspaces.pausedUntil, from)),
        or(isNull(campaigns.id), eq(campaigns.paused, false)),
        sql`not exists (select 1 from ${publishJobs} j where j.workspace_id = ${posts.workspaceId} and j.post_id = ${posts.id} and j.state in ('queued', 'publishing'))`,
      ),
    )
    .orderBy(asc(posts.scheduledAt), asc(posts.id))
    .limit(limit);
}

/** (A4) Active, unpaused workspaces with their week start, time zone and when their latest research report was made
 *  (null: none yet). The weekly research sweep decides from these in code (the region's week-start day, local time).
 *  Ids and region only. */
/** Days without a member's visit after which the weekly research skips a workspace (A4 fix: a dormant workspace
 *  doesn't spend AI money; Run again still works and the sweep picks it up after the next visit). */
export const RESEARCH_ACTIVE_DAYS = 14;

export function researchCandidates(s: SystemTx, now: Date, limit = 500): Promise<{ workspaceId: string; timezone: string | null; weekStart: string | null; lastAt: Date | null; active: boolean }[]> {
  const since = new Date(now.getTime() - RESEARCH_ACTIVE_DAYS * 864e5);
  return s.tx
    .select({
      workspaceId: workspaces.id,
      timezone: workspaces.timezone,
      weekStart: workspaces.weekStart,
      lastAt: sql<Date | null>`(select max(r.created_at) from ${researchReports} r where r.workspace_id = "workspaces"."id")`.mapWith((v: string | Date | null) => (v ? new Date(v) : null)),
      // A member visited lately (last_active_at), or the workspace is new.
      active: sql<boolean>`(${workspaces.createdAt} >= ${since.toISOString()}::timestamptz or exists (select 1 from ${members} m where m.workspace_id = "workspaces"."id" and m.status = 'active' and m.last_active_at >= ${since.toISOString()}::timestamptz))`,
    })
    .from(workspaces)
    .where(and(liveWorkspace(), eq(workspaces.pausedForever, false), or(isNull(workspaces.pausedUntil), lte(workspaces.pausedUntil, now))))
    .orderBy(asc(workspaces.id))
    .limit(limit);
}

/** (AWP) Active workspaces for the automatic weekly plan, paused ones included (the plan says why it skips them): the
 *  region's week start and time zone, when the latest research report was made, and whether a member visited lately
 *  (as for the research sweep). Ids and region only; the decision is made inside the workspace. */
export function autoPlanCandidates(s: SystemTx, now: Date, limit = 500): Promise<{ workspaceId: string; timezone: string | null; weekStart: string | null; lastAt: Date | null; active: boolean }[]> {
  const since = new Date(now.getTime() - RESEARCH_ACTIVE_DAYS * 864e5);
  return s.tx
    .select({
      workspaceId: workspaces.id,
      timezone: workspaces.timezone,
      weekStart: workspaces.weekStart,
      lastAt: sql<Date | null>`(select max(r.created_at) from ${researchReports} r where r.workspace_id = "workspaces"."id")`.mapWith((v: string | Date | null) => (v ? new Date(v) : null)),
      active: sql<boolean>`(${workspaces.createdAt} >= ${since.toISOString()}::timestamptz or exists (select 1 from ${members} m where m.workspace_id = "workspaces"."id" and m.status = 'active' and m.last_active_at >= ${since.toISOString()}::timestamptz))`,
    })
    .from(workspaces)
    .where(liveWorkspace())
    .orderBy(asc(workspaces.id))
    .limit(limit);
}

/** (A9) Active workspaces the learning loop should look at: signals no learning run has read yet, or an active insight
 *  without an explanation for its current numbers. Ids only. */
export function learnCandidates(s: SystemTx, limit = 200): Promise<{ workspaceId: string }[]> {
  return s.tx
    .select({ workspaceId: workspaces.id })
    .from(workspaces)
    .where(
      and(
        liveWorkspace(),
        or(
          sql`exists (select 1 from ${brainSignals} b where b.workspace_id = "workspaces"."id" and b.learned_at is null)`,
          sql`exists (select 1 from ${insights} i where i.workspace_id = "workspaces"."id" and not i.undone and (i.explanation is null or i.explanation->>'title' is distinct from i.title or i.explanation->>'evidence' is distinct from i.evidence))`,
        ),
      ),
    )
    .orderBy(asc(workspaces.id))
    .limit(limit);
}

/** (AWP) How many AI jobs are queued or running anywhere (the e2e server's weekly knob waits for them to settle). */
export async function activeAiRuns(s: SystemTx): Promise<number> {
  const [r] = await s.tx.select({ n: sql<number>`count(*)::int` }).from(aiRuns).where(inArray(aiRuns.status, ["queued", "running"]));
  return Number(r?.n ?? 0);
}

export type JobRef = { workspaceId: string; jobId: string };

/** The reaper (jobs.md §4.4): publishing jobs whose worker stopped extending the lease. A job without a lease at all
 *  was never claimed by a worker (seed data) and is left alone. */
export function expiredLeases(s: SystemTx, now: Date, limit = 200): Promise<JobRef[]> {
  return s.tx
    .select({ workspaceId: publishJobs.workspaceId, jobId: publishJobs.id })
    .from(publishJobs)
    .where(and(eq(publishJobs.state, "publishing"), isNotNull(publishJobs.claimExpiresAt), lt(publishJobs.claimExpiresAt, now)))
    .limit(limit);
}

/** Queued jobs, so the tick can hand them to the queue again after Redis lost them (jobs.md §1.1). */
export function queuedJobs(s: SystemTx, limit = 500): Promise<(JobRef & { runAt: Date | null; seq: number })[]> {
  return s.tx
    .select({ workspaceId: publishJobs.workspaceId, jobId: publishJobs.id, runAt: publishJobs.runAt, seq: sql<number>`coalesce((${publishJobs.checkpoint}->>'seq')::int, 1)` })
    .from(publishJobs)
    .where(eq(publishJobs.state, "queued"))
    .orderBy(asc(publishJobs.runAt))
    .limit(limit);
}

export type AccountRef = { workspaceId: string; accountId: string };

/** Token health (jobs.md §6): connected accounts whose access ends before `before` (refresh them, or mark them). */
export function accountsEndingBefore(s: SystemTx, before: Date, limit = 500): Promise<AccountRef[]> {
  return s.tx
    .select({ workspaceId: socialAccounts.workspaceId, accountId: socialAccounts.id })
    .from(socialAccounts)
    .where(and(isNull(socialAccounts.disconnectedAt), eq(socialAccounts.status, "connected"), isNotNull(socialAccounts.tokenExpiresAt), lt(socialAccounts.tokenExpiresAt, before)))
    .limit(limit);
}

/* ---------- (B8) platform data-deletion and deauthorize requests ---------- */

/** Every account (connected or not) that one platform login connected, in any workspace. */
export function accountsByPlatformUser(s: SystemTx, platforms: string[], platformUserId: string): Promise<AccountRef[]> {
  if (!platforms.length) return Promise.resolve([]);
  return s.tx
    .select({ workspaceId: socialAccounts.workspaceId, accountId: socialAccounts.id })
    .from(socialAccounts)
    .where(and(inArray(socialAccounts.platform, platforms), eq(socialAccounts.platformUserId, platformUserId)));
}

export type PlatformDataRequestRow = typeof platformDataRequests.$inferSelect;

export async function addDataRequest(s: SystemTx, row: { id: string; platform: string; kind: "deletion" | "deauthorize"; platformUserHash: string; confirmationCode: string }): Promise<void> {
  await s.tx.insert(platformDataRequests).values(row);
}

export async function finishDataRequest(s: SystemTx, id: string, accounts: number, at: Date): Promise<void> {
  await s.tx.update(platformDataRequests).set({ status: "done", accounts, completedAt: at }).where(eq(platformDataRequests.id, id));
}

export async function dataRequestByCode(s: SystemTx, code: string): Promise<PlatformDataRequestRow | null> {
  const [r] = await s.tx.select().from(platformDataRequests).where(eq(platformDataRequests.confirmationCode, code)).limit(1);
  return r ?? null;
}

/* ---------- (B9) Telegram: the webhook knows only the chat, so it finds the workspace here first ---------- */

export type TelegramLinkHit = { workspaceId: string; workspaceName: string; memberId: string; linkId: string; chatId: number };

/** The active links of one Telegram user (a person can be linked in several workspaces), of active members in live
 *  workspaces, newest first. */
export function telegramLinksForUser(s: SystemTx, tgUserId: number): Promise<TelegramLinkHit[]> {
  return s.tx
    .select({ workspaceId: telegramLinks.workspaceId, workspaceName: workspaces.name, memberId: telegramLinks.memberId, linkId: telegramLinks.id, chatId: telegramLinks.tgChatId })
    .from(telegramLinks)
    .innerJoin(members, and(eq(members.workspaceId, telegramLinks.workspaceId), eq(members.id, telegramLinks.memberId)))
    .innerJoin(workspaces, eq(workspaces.id, telegramLinks.workspaceId))
    // (AD1) a suspended workspace acts on nothing from Telegram either
    .where(and(eq(telegramLinks.tgUserId, tgUserId), isNull(telegramLinks.revokedAt), eq(members.status, "active"), ne(workspaces.status, "deletion_pending"), isNull(workspaces.suspendedAt)))
    .orderBy(desc(telegramLinks.verifiedAt));
}

/** The workspace a link code belongs to (the code is single use; the workspace checks the rest). */
export async function telegramCodeWorkspace(s: SystemTx, codeHash: string): Promise<string | null> {
  const [row] = await s.tx.select({ workspaceId: telegramLinkCodes.workspaceId }).from(telegramLinkCodes).where(eq(telegramLinkCodes.codeHash, codeHash));
  return row?.workspaceId ?? null;
}

/** Which workspace and chat a bot message (a button's message) belongs to. */
export async function telegramMessageRef(s: SystemTx, id: string): Promise<{ workspaceId: string; chatId: number | null } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await s.tx.select({ workspaceId: telegramMessages.workspaceId, chatId: telegramMessages.chatId }).from(telegramMessages).where(eq(telegramMessages.id, id));
  return row ?? null;
}

/** (A6 fix) The post a bot message is about: the post it carries (previews, changes) or the one it only links ("why",
 *  "added", "new image soon", notices). */
const aboutPost = sql<string | null>`coalesce(${telegramMessages.postId}, ${telegramMessages.linkPostId})`;
/** (A6 fix) A "Do you mean …?" question (Yes/No buttons): asking about a post doesn't make it the one the member looks
 *  at, so a declined (or unanswered) confirmation never changes the current post. */
const notAQuestion = sql`not coalesce(${telegramMessages.buttons} @> '[{"action":"confirm"}]'::jsonb, false)`;

/** The newest message about a post in this chat (what a typed instruction is about). */
export async function telegramLatestPostMessage(s: SystemTx, chatId: number): Promise<{ workspaceId: string; postId: string } | null> {
  const [row] = await s.tx
    .select({ workspaceId: telegramMessages.workspaceId, postId: aboutPost })
    .from(telegramMessages)
    .where(and(eq(telegramMessages.chatId, chatId), eq(telegramMessages.direction, "out"), sql`${aboutPost} is not null`, notAQuestion))
    .orderBy(desc(telegramMessages.at), desc(telegramMessages.id))
    .limit(1);
  return row?.postId ? { workspaceId: row.workspaceId, postId: row.postId } : null;
}

/** (A6) The post of the bot message a person replied to in this chat (Telegram's message id), or null. */
export async function telegramRepliedPost(s: SystemTx, chatId: number, tgMessageId: number): Promise<{ workspaceId: string; postId: string } | null> {
  const [row] = await s.tx
    .select({ workspaceId: telegramMessages.workspaceId, postId: aboutPost })
    .from(telegramMessages)
    .where(and(eq(telegramMessages.chatId, chatId), eq(telegramMessages.tgMessageId, tgMessageId), eq(telegramMessages.direction, "out"), sql`${aboutPost} is not null`))
    .limit(1);
  return row?.postId ? { workspaceId: row.workspaceId, postId: row.postId } : null;
}

/** (R4) The comment a bot message asks a reply for ("write the reply"), when a person replied to it in this chat. */
export async function telegramRepliedComment(s: SystemTx, chatId: number, tgMessageId: number): Promise<{ workspaceId: string; commentId: string } | null> {
  const [row] = await s.tx
    .select({ workspaceId: telegramMessages.workspaceId, commentId: sql<string | null>`${telegramMessages.undo}->>'comment'` })
    .from(telegramMessages)
    .where(and(eq(telegramMessages.chatId, chatId), eq(telegramMessages.tgMessageId, tgMessageId), eq(telegramMessages.direction, "out"), sql`${telegramMessages.undo} ? 'comment'`))
    .limit(1);
  return row?.commentId && /^[0-9a-f-]{36}$/i.test(row.commentId) ? { workspaceId: row.workspaceId, commentId: row.commentId } : null;
}

/** (R4) Comments (and their suggestions) older than the keep time, in every workspace (the worker's hourly
 *  maintenance; a read prunes its own workspace too, but a workspace that stopped reading still forgets them). */
export async function pruneComments(s: SystemTx, now: Date): Promise<number> {
  const before = new Date(now.getTime() - COMMENT_DEFAULTS.keepDays * 864e5);
  const rows = await s.tx.delete(postComments).where(lt(postComments.readAt, before)).returning({ id: postComments.id });
  return rows.length;
}

/** (R4 fix 1) Workspaces with approved replies that have no job yet (the gateway's housekeeping queues them). */
export async function workspacesWithApprovedComments(s: SystemTx, limit = 50): Promise<string[]> {
  const rows = await s.tx.selectDistinct({ ws: postComments.workspaceId }).from(postComments).where(eq(postComments.status, "approved")).limit(limit);
  return rows.map((r) => r.ws);
}

/** Webhook idempotency: true the first time an update id is seen. */
export async function recordTelegramUpdate(s: SystemTx, updateId: number): Promise<boolean> {
  const rows = await s.tx.insert(telegramUpdates).values({ updateId }).onConflictDoNothing().returning({ id: telegramUpdates.updateId });
  return rows.length > 0;
}

export type TelegramUpdateRow = { updateId: number; payload: unknown; state: string; stage: string | null; attempts: number; receivedAt: Date };

/** (A6 fix) The webhook's hand-off: stores a new update as queued and returns it; an update seen before returns its row
 *  as it is (`fresh: false`), so the caller can tell a finished one from one still waiting for the worker. */
export async function queueTelegramUpdate(s: SystemTx, updateId: number, payload: unknown): Promise<{ fresh: boolean; row: TelegramUpdateRow }> {
  const [made] = await s.tx.insert(telegramUpdates).values({ updateId, payload, state: "queued" }).onConflictDoNothing().returning();
  if (made) return { fresh: true, row: made as TelegramUpdateRow };
  const [row] = await s.tx.select().from(telegramUpdates).where(eq(telegramUpdates.updateId, updateId));
  return { fresh: false, row: row as TelegramUpdateRow };
}

/** One update for the worker (the queue runs one job per update id at a time); counts the attempt. Null when it is gone. */
export async function claimTelegramUpdate(s: SystemTx, updateId: number): Promise<TelegramUpdateRow | null> {
  const [row] = await s.tx.update(telegramUpdates).set({ attempts: sql`${telegramUpdates.attempts} + 1` }).where(eq(telegramUpdates.updateId, updateId)).returning();
  return (row as TelegramUpdateRow | undefined) ?? null;
}

/** How far a run got (heard, acting). */
export async function markTelegramUpdate(s: SystemTx, updateId: number, stage: "heard" | "acting"): Promise<void> {
  await s.tx.update(telegramUpdates).set({ stage }).where(eq(telegramUpdates.updateId, updateId));
}

/** The update is finished (done or failed): its payload goes. */
export async function finishTelegramUpdate(s: SystemTx, updateId: number, state: "done" | "failed", at: Date): Promise<void> {
  await s.tx.update(telegramUpdates).set({ state, payload: null, doneAt: at }).where(eq(telegramUpdates.updateId, updateId));
}

/** Updates still queued that were received between `from` and `before` (the worker hands them over again). */
export async function staleTelegramUpdates(s: SystemTx, from: Date, before: Date): Promise<number[]> {
  const rows = await s.tx
    .select({ id: telegramUpdates.updateId })
    .from(telegramUpdates)
    .where(and(eq(telegramUpdates.state, "queued"), gte(telegramUpdates.receivedAt, from), lt(telegramUpdates.receivedAt, before)))
    .orderBy(telegramUpdates.updateId)
    .limit(200);
  return rows.map((r) => r.id);
}

/** The state of one update (tests and the e2e server wait for it). */
export async function telegramUpdateState(s: SystemTx, updateId: number): Promise<{ state: string; stage: string | null; attempts: number } | null> {
  const [row] = await s.tx.select({ state: telegramUpdates.state, stage: telegramUpdates.stage, attempts: telegramUpdates.attempts }).from(telegramUpdates).where(eq(telegramUpdates.updateId, updateId));
  return row ?? null;
}

/** Update ids are kept 7 days (Telegram redelivers for at most a day). */
export async function pruneTelegramUpdates(s: SystemTx, before: Date): Promise<number> {
  const rows = await s.tx.delete(telegramUpdates).where(lt(telegramUpdates.receivedAt, before)).returning({ id: telegramUpdates.updateId });
  return rows.length;
}

/** Workspaces with at least one linked chat (the reports tick). */
export async function workspacesWithTelegram(s: SystemTx): Promise<string[]> {
  const rows = await s.tx
    .selectDistinct({ workspaceId: telegramLinks.workspaceId })
    .from(telegramLinks)
    .innerJoin(workspaces, eq(workspaces.id, telegramLinks.workspaceId))
    .where(and(isNull(telegramLinks.revokedAt), liveWorkspace()));
  return rows.map((r) => r.workspaceId);
}

/** Active workspaces with a connected account (the daily metrics sweep: account days, weekly post pulls, rebuild). */
export async function workspacesWithAccounts(s: SystemTx): Promise<string[]> {
  const rows = await s.tx
    .selectDistinct({ workspaceId: socialAccounts.workspaceId })
    .from(socialAccounts)
    .innerJoin(workspaces, eq(workspaces.id, socialAccounts.workspaceId))
    .where(and(isNull(socialAccounts.disconnectedAt), liveWorkspace()));
  return rows.map((r) => r.workspaceId);
}

/* ---------- AI runs (A8 fix: stuck jobs) ---------- */

export type StaleRun = { workspaceId: string; id: string; task: string; postId: string | null };

/** Running AI runs whose lease ran out before `before` (their worker died and no retry took them over), oldest first.
 *  A run from before leases (no lease) counts when it started before `before`. */
export function staleAiRuns(s: SystemTx, before: Date, limit = 100): Promise<StaleRun[]> {
  return s.tx
    .select({ workspaceId: aiRuns.workspaceId, id: aiRuns.id, task: aiRuns.task, postId: sql<string | null>`${aiRuns.input}->>'postId'` })
    .from(aiRuns)
    .where(and(eq(aiRuns.status, "running"), or(lt(aiRuns.leaseUntil, before), and(isNull(aiRuns.leaseUntil), lt(aiRuns.createdAt, before)))))
    .orderBy(asc(aiRuns.createdAt))
    .limit(limit);
}
