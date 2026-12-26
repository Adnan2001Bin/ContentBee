/* (X1, owner decision 2026-12-21) The browser route's wire protocol: what ContentBee's server and the ContentBee
   browser extension (Manifest V3) say to each other over the WebSocket. Pure, versioned, zod-checked on both ends.

   Safety rules that live here (both sides import them):
   - Only eight job kinds exist (`publish`, `readMetrics`, `listAccounts`, `ping`, (R1) `readTrends`, (R2)
     `readInsights`, (R4) `readComments` and `postReply`). The server never sends code, and the
     only absolute URLs it may send are on the platforms' own sites (PLATFORM_HOSTS). Media comes as a token the
     extension turns into a URL on its own configured API origin.
   - The extension sends back only ids/URLs of posts, numbers, account names/ids/avatar URLs and an error code with a
     short message. Never cookies, passwords, screenshots or page content (the result schemas are strict and short).
   - `PROTOCOL_VERSION` is checked in the handshake; an extension older than the server's minimum is told to update. */
import { z } from "zod";
import { BRAND } from "../brand";

export const PROTOCOL_VERSION = 1;

/** Browser-route platforms: the plug-ins that have browser drivers. The ids are registry ids; nothing else hard-codes
 *  a platform name (the drivers live in the extension's per-platform folders). */
export const BROWSER_PLATFORMS = ["facebook", "instagram", "linkedin"] as const;
export type BrowserPlatform = (typeof BROWSER_PLATFORMS)[number];

/** (LI1) The first extension version that knows a platform added after the first release. An older one refuses any
 *  message that names it, so it is never sent one (not even in an account scan). Missing = every version. */
export const PLATFORM_MIN_VERSION: Partial<Record<BrowserPlatform, string>> = { linkedin: "1.0.25" };
/** Whether an extension of this version can work on a platform. */
export function extensionKnows(platform: string | null | undefined, version: string): boolean {
  const min = PLATFORM_MIN_VERSION[platform as BrowserPlatform];
  return !min || versionAtLeast(version || "0.0.0", min);
}

/** The only hosts a job may point the extension at (and the extension's host permissions, with the API origin). */
export const PLATFORM_HOSTS: Record<BrowserPlatform, readonly string[]> = {
  facebook: ["www.facebook.com", "facebook.com", "m.facebook.com", "business.facebook.com", "web.facebook.com"],
  instagram: ["www.instagram.com", "instagram.com"],
  linkedin: ["www.linkedin.com", "linkedin.com"],
};
/** Image CDNs an avatar URL may come from (shown on the Accounts page as an <img>; anything else is dropped). */
export const AVATAR_HOSTS = [/\.fbcdn\.net$/, /\.cdninstagram\.com$/, /^scontent[\w.-]*\.(xx\.)?fbcdn\.net$/, /^media\.licdn\.com$/, /^media-exp\d*\.licdn\.com$/];

export function isPlatformUrl(url: string, platform?: BrowserPlatform): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  const hosts = platform ? PLATFORM_HOSTS[platform] : Object.values(PLATFORM_HOSTS).flat();
  return hosts.includes(u.hostname);
}

export function isAvatarUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && AVATAR_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

/** "1.2.10" ≥ "1.2.9". Non-numeric parts count as 0. */
export function versionAtLeast(have: string, min: string): boolean {
  const a = have.split(".").map((x) => Number.parseInt(x, 10) || 0);
  const b = min.split(".").map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

/* ---------- values ---------- */

const id = z.string().min(1).max(100).regex(/^[\w.:-]+$/);
const platform = z.enum(BROWSER_PLATFORMS);
const count = z.number().int().min(0).max(10_000_000_000);
const shortText = (n: number) => z.string().max(n);
const platformUrl = z.string().max(500).refine((u) => isPlatformUrl(u), "not a platform URL");

/** What a driver does: the formats per platform the extension's drivers support (the rest fail as unsupported). */
export const BROWSER_FORMATS: Record<BrowserPlatform, readonly string[]> = {
  facebook: ["text", "image", "carousel", "video", "reel"],
  instagram: ["image", "carousel", "reel"],
  linkedin: ["text", "image", "carousel", "video"],
};

export const BrowserAccountRef = z.strictObject({
  id,
  name: shortText(200),
  handle: shortText(100).default(""),
  /** The platform's second id for the account when its tools need one (Facebook: the Page's Business Suite asset id;
   *  the account's `id` stays the public profile id). From the extension's last account scan; absent for accounts
   *  scanned by an older extension. */
  assetId: id.optional(),
});

export const MediaRef = z.strictObject({
  /** A short-lived signed token; the extension downloads `<apiOrigin>/v1/extension/media/<token>` with its device token. */
  token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
  kind: z.enum(["image", "video"]),
  mime: z.string().max(60),
  name: shortText(120).default("media"),
  bytes: z.number().int().min(0).max(1_073_741_824).optional(),
});

export const PublishJob = z.strictObject({
  kind: z.literal("publish"),
  platform,
  account: BrowserAccountRef,
  format: z.enum(["text", "image", "carousel", "video", "reel", "story"]),
  caption: shortText(70_000),
  media: z.array(MediaRef).max(20),
  /** "post": make the post. "check": only look whether a post with this caption exists since `since` (before a retry
   *  after an unknown outcome); never posts. */
  mode: z.enum(["post", "check"]),
  since: z.string().datetime().optional(),
});
export const ReadMetricsJob = z.strictObject({ kind: z.literal("readMetrics"), platform, account: BrowserAccountRef, postId: shortText(200), url: platformUrl });
/* (R1, owner decision 2026-12-22) Read-only trend pages at a human pace: a niche hashtag's page, the Explore/Reels
   grid, or a chosen competitor's recent posts. Only public numbers and short public text come back (TrendsData); the
   extension never clicks, likes, follows or writes anything, and stops for good (`checkpoint`) on any checkpoint,
   warning, "try again later", login wall or block. The extension clamps every limit to TREND_HARD. */
export const TREND_KINDS = ["hashtag", "explore", "competitor"] as const;
export type TrendKind = (typeof TREND_KINDS)[number];
/** The extension's own ceilings for trend reads: whatever the server sends is clamped to these. */
export const TREND_HARD = { dailyPages: 60, pagesPerJob: 6, pauseMinMs: 2_000, pauseMaxMs: 120_000, snippet: 150, hashtags: 15, sound: 80, items: 30 } as const;
/** The first extension version that knows `readTrends` (older ones are never sent one). */
export const TRENDS_MIN_VERSION = "1.0.20";
/** A hashtag (no "#") or a handle / page name: letters, digits, "_", "." and "-" only. */
export const TrendTargetValue = z.string().min(1).max(100).regex(/^[\p{L}\p{M}\p{N}_.-]+$/u);
export const ReadTrendsJob = z.strictObject({
  kind: z.literal("readTrends"),
  platform,
  /** The workspace's account on this platform, when it has one (names only; the read is done as whoever is logged in). */
  account: BrowserAccountRef.optional(),
  target: z.strictObject({ kind: z.enum(TREND_KINDS), value: TrendTargetValue }),
  /** Pages this job may open (the first page + the posts it opens). */
  maxPages: z.number().int().min(1).max(TREND_HARD.pagesPerJob),
  /** The random pause between two pages. */
  pauseMs: z.strictObject({ min: z.number().int().min(0).max(TREND_HARD.pauseMaxMs), max: z.number().int().min(0).max(TREND_HARD.pauseMaxMs) }),
  /** Trend pages per platform per day in this browser. */
  dailyPages: z.number().int().min(1).max(TREND_HARD.dailyPages),
  /** When the owner last pressed "Resume" after a stop: an earlier local stop in the extension holds until a job says
   *  the owner resumed after it. */
  /** (R2 fix) The workspace's local day (YYYY-MM-DD) the daily page budget counts in: the extension counts per this
   *  day, so the server and the browser agree whatever the browser's own time zone. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  resumedAt: z.string().datetime().optional(),
});
/* (R2) Read-only insights of the workspace's OWN account (the Page / Instagram account it posts to, never another
   one): reach, followers, the hours its followers are online, top posts and the content-type split, as the platform's
   own insights pages and the account's own profile show them. Same human pace and stops as trend reads (the pages count
   against the same daily reading budget per platform). Only aggregate numbers come back (InsightsData): never names,
   pictures or any data of individual followers, viewers or commenters. */
/** The first extension version that knows `readInsights` (older ones are never sent one). */
export const INSIGHTS_MIN_VERSION = "1.0.22";
/** The extension's own ceilings for an insights read. */
export const INSIGHTS_HARD = { pagesPerJob: 6, topPosts: 10, formats: 6 } as const;
/** (R2 fix) The notes an insights read may carry (see `InsightsData.notes`). */
export const INSIGHT_NOTES = ["viewers", "few_followers"] as const;
export type InsightNote = (typeof INSIGHT_NOTES)[number];

export const ReadInsightsJob = z.strictObject({
  kind: z.literal("readInsights"),
  platform,
  /** The workspace's own account on this platform (Facebook: with the Page's Business Suite asset id). */
  account: BrowserAccountRef,
  maxPages: z.number().int().min(1).max(INSIGHTS_HARD.pagesPerJob),
  pauseMs: z.strictObject({ min: z.number().int().min(0).max(TREND_HARD.pauseMaxMs), max: z.number().int().min(0).max(TREND_HARD.pauseMaxMs) }),
  /** Reading pages (trends + insights) per platform per day in this browser. */
  dailyPages: z.number().int().min(1).max(TREND_HARD.dailyPages),
  /** (R2 fix) The workspace's local day (YYYY-MM-DD) the daily page budget counts in: the extension counts per this
   *  day, so the server and the browser agree whatever the browser's own time zone. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  resumedAt: z.string().datetime().optional(),
});
/* (R4, owner decision 2026-12-22 "comment helper") Read-only: the newest comments on the workspace's OWN recent posts
   (the posts it published itself, by their links), at the same human pace and inside the same reading budget and stops
   as trend and insights reads. Only each comment's text (short) and the commenter's display handle (for the reply's
   context) come back; never profile data, pictures, private messages, cookies or passwords. */
/** The first extension version that knows `readComments` and `postReply` (older ones are never sent one). */
export const COMMENTS_MIN_VERSION = "1.0.23";
/** (R4 fix 1) The first extension version whose Facebook replies go out as the Page (Business Suite's inbox) with the
 *  identity guard; an older one is never sent a `postReply` (1.0.23 typed on the post page, which acts as the person). */
export const REPLY_MIN_VERSION = "1.0.24";
/** The extension's own ceilings for comment reads and replies. */
export const COMMENTS_HARD = { postsPerJob: 3, commentsPerPost: 20, text: 500, author: 60, reply: 600, commentStart: 120 } as const;
/** A comment's id: the platform's own (Facebook's `comment_id`) or one the extension makes from the comment itself. */
const commentId = z.string().min(1).max(120).regex(/^[\w.:-]+$/);
export const ReadCommentsJob = z.strictObject({
  kind: z.literal("readComments"),
  platform,
  /** The workspace's own account on this platform (the posts are its own). */
  account: BrowserAccountRef,
  /** The own posts to look at, newest first (their links as stored when they were published). */
  posts: z.array(z.strictObject({ postId: shortText(200), url: platformUrl })).min(1).max(COMMENTS_HARD.postsPerJob),
  maxPages: z.number().int().min(1).max(COMMENTS_HARD.postsPerJob),
  pauseMs: z.strictObject({ min: z.number().int().min(0).max(TREND_HARD.pauseMaxMs), max: z.number().int().min(0).max(TREND_HARD.pauseMaxMs) }),
  dailyPages: z.number().int().min(1).max(TREND_HARD.dailyPages),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  resumedAt: z.string().datetime().optional(),
});
/* (R4) A write, ONLY after a person approved it: the approved reply typed into the reply box of ONE comment on the
   workspace's own post (trusted typing limited to that reply box and its submit button), then checked on the page.
   `check` mode only looks whether the reply is already there (before any second try); it never types. */
export const PostReplyJob = z.strictObject({
  kind: z.literal("postReply"),
  platform,
  account: BrowserAccountRef,
  /** Our own post's link. */
  url: platformUrl,
  /** The comment to answer: its id, the commenter's handle and the start of its text (to find it again). */
  comment: z.strictObject({ id: commentId, author: shortText(COMMENTS_HARD.author), start: shortText(COMMENTS_HARD.commentStart) }),
  /** The approved reply: one line (a new line would send it early). */
  reply: z.string().min(1).max(COMMENTS_HARD.reply).refine((t) => !/[\r\n]/.test(t), "one line"),
  mode: z.enum(["post", "check"]),
});
export const ListAccountsJob = z.strictObject({ kind: z.literal("listAccounts"), platforms: z.array(platform).min(1).max(BROWSER_PLATFORMS.length) });
export const PingJob = z.strictObject({ kind: z.literal("ping") });

export const JobBody = z.discriminatedUnion("kind", [PublishJob, ReadMetricsJob, ListAccountsJob, PingJob, ReadTrendsJob, ReadInsightsJob, ReadCommentsJob, PostReplyJob]);
export type JobBody = z.infer<typeof JobBody>;
export type JobKind = JobBody["kind"];
export const JOB_KINDS = ["publish", "readMetrics", "listAccounts", "ping", "readTrends", "readInsights", "readComments", "postReply"] as const satisfies readonly JobKind[];

export const Job = z.strictObject({
  jobId: id,
  /** The dedupe key: the same key is never posted twice (the extension keeps the keys it finished). */
  key: shortText(200),
  workspaceId: z.string().uuid(),
  expiresAt: z.string().datetime(),
  body: JobBody,
});
export type Job = z.infer<typeof Job>;

/* ---------- results ---------- */

export const PublishData = z.strictObject({
  /** true when a post exists (posted now, found by "check", or already done for this key). */
  found: z.boolean(),
  postId: shortText(200).optional(),
  url: platformUrl.optional(),
  /** The extension had this key done already and returned its stored result (no second post). */
  repeated: z.boolean().optional(),
});
export const MetricsData = z.strictObject({
  reach: count.optional(),
  views: count.optional(),
  likes: count.optional(),
  comments: count.optional(),
  shares: count.optional(),
  saves: count.optional(),
});
/** (LI1) What kind of account it is, on a platform where a person may post as more than one kind: a page they manage
 *  or their own profile (the manifest's `accountTypes`). */
export const ACCOUNT_KINDS = ["page", "profile"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
export const AccountInfo = z.strictObject({
  platform,
  id,
  name: shortText(200),
  handle: shortText(100).default(""),
  /** (LI1) Missing = the platform's only kind. */
  type: z.enum(ACCOUNT_KINDS).optional(),
  /** See BrowserAccountRef.assetId. */
  assetId: id.optional(),
  avatarUrl: z
    .string()
    .max(1000)
    .nullish()
    .transform((u) => (u && isAvatarUrl(u) ? u : undefined)),
});
export type AccountInfo = z.infer<typeof AccountInfo>;
export const AccountsData = z.strictObject({
  accounts: z.array(AccountInfo).max(200),
  /** Per platform: is someone logged in in this browser. */
  loggedIn: z.record(z.string(), z.boolean()),
});
export const PingData = z.strictObject({ at: z.string().datetime() });
/** (R1) One public post seen on a trend page: its link, format, public counts and short public text. Never who liked or
 *  commented, never comment text, never profile data of other people. */
export const TrendItem = z.strictObject({
  url: platformUrl,
  format: z.enum(["image", "carousel", "video", "reel", "text"]),
  likes: count.optional(),
  comments: count.optional(),
  views: count.optional(),
  /** The post's own caption, cut short (mentions removed). */
  snippet: shortText(TREND_HARD.snippet).default(""),
  hashtags: z.array(z.string().max(60)).max(TREND_HARD.hashtags).default([]),
  /** The sound's name only (a Reel's audio). */
  sound: shortText(TREND_HARD.sound).optional(),
  postedAt: z.string().datetime().optional(),
});
export type TrendItem = z.infer<typeof TrendItem>;
export const TrendsData = z.strictObject({
  items: z.array(TrendItem).max(TREND_HARD.items),
  /** Pages the job opened (counted against the daily page limit). */
  pages: z.number().int().min(0).max(TREND_HARD.pagesPerJob),
});
export type TrendsData = z.infer<typeof TrendsData>;

/** (R2) A 0–100 score per slot (the platform's own chart, scaled so its highest slot is 100). */
const score = z.number().int().min(0).max(100);
/** (R2) One of the account's own top posts: its link, format and numbers. No caption, no comments, no names. */
export const InsightPost = z.strictObject({
  url: platformUrl,
  format: z.enum(["image", "carousel", "video", "reel", "text"]),
  reach: count.optional(),
  views: count.optional(),
  likes: count.optional(),
  comments: count.optional(),
  shares: count.optional(),
  postedAt: z.string().datetime().optional(),
});
export type InsightPost = z.infer<typeof InsightPost>;
/** (R2) What an insights read brings back: aggregate numbers about the business's own account only. */
export const InsightsData = z.strictObject({
  /** Pages the job opened (counted against the daily reading budget). */
  pages: z.number().int().min(0).max(INSIGHTS_HARD.pagesPerJob),
  /** The page kinds that gave numbers (the live test reads which ones worked). */
  sources: z.array(z.enum(["insights", "audience", "profile", "posts"])).max(4),
  /** The period the platform's numbers cover, in days, when the page says (e.g. 28 or 30). */
  periodDays: z.number().int().min(1).max(366).optional(),
  reach: count.optional(),
  /** Accounts engaged / content interactions. */
  engaged: count.optional(),
  followers: count.optional(),
  /** The change in followers over the period (may be negative). */
  followersChange: z.number().int().min(-10_000_000_000).max(10_000_000_000).optional(),
  profileVisits: count.optional(),
  /** When the followers are online, as the platform's chart shows it, in the browser's time zone `tz`. */
  activeHours: z
    .strictObject({
      tz: z.string().max(60).regex(/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$|^UTC$/),
      hours: z.array(score).length(24),
      /** Monday first, when the page shows days. */
      days: z.array(score).length(7).optional(),
    })
    .optional(),
  /** The split of reach or views by content type, as percentages. */
  formats: z.array(z.strictObject({ format: z.enum(["image", "carousel", "video", "reel", "text", "story"]), share: z.number().min(0).max(100) })).max(INSIGHTS_HARD.formats).optional(),
  topPosts: z.array(InsightPost).max(INSIGHTS_HARD.topPosts).optional(),
  /** (R2 fix) What the numbers mean or why some are missing: `viewers` = "reach" is the platform's viewers count
   *  (Business Suite shows viewers, no longer reach); `few_followers` = the platform shows no audience data yet (e.g.
   *  Facebook below 100 followers who aren't friends), a normal outcome. */
  notes: z.array(z.enum(INSIGHT_NOTES)).max(INSIGHT_NOTES.length).optional(),
});
export type InsightsData = z.infer<typeof InsightsData>;

/** (R4) One comment on our own post: its id, the commenter's display handle and its text (short). `replied`: the
 *  account itself already answered it on the page (never suggested again). Nothing else about the commenter. */
export const CommentItem = z.strictObject({
  id: commentId,
  author: shortText(COMMENTS_HARD.author),
  text: z.string().min(1).max(COMMENTS_HARD.text),
  at: z.string().datetime().optional(),
  replied: z.boolean().default(false),
});
export type CommentItem = z.infer<typeof CommentItem>;
export const CommentsData = z.strictObject({
  pages: z.number().int().min(0).max(COMMENTS_HARD.postsPerJob),
  posts: z.array(z.strictObject({ url: platformUrl, comments: z.array(CommentItem).max(COMMENTS_HARD.commentsPerPost) })).max(COMMENTS_HARD.postsPerJob),
});
export type CommentsData = z.infer<typeof CommentsData>;
/** (R4) A reply's answer: `found` = the reply is on the page under the comment (typed now, found by `check`, or this
 *  key was done already: `repeated`). */
export const ReplyData = z.strictObject({ found: z.boolean(), repeated: z.boolean().optional() });
export type ReplyData = z.infer<typeof ReplyData>;

export type PublishData = z.infer<typeof PublishData>;
export type MetricsData = z.infer<typeof MetricsData>;
export type AccountsData = z.infer<typeof AccountsData>;
export const RESULT_SCHEMA = { publish: PublishData, readMetrics: MetricsData, listAccounts: AccountsData, ping: PingData, readTrends: TrendsData, readInsights: InsightsData, readComments: CommentsData, postReply: ReplyData } as const;

/** The error codes a job can end with. `ui_changed` = the page wasn't what the driver knows: it stopped. */
export const ERROR_CODES = [
  "ui_changed",
  /** The posting window was hidden or covered while the driver waited (the page stops drawing menus and dialogs). */
  "window_hidden",
  "not_logged_in",
  "wrong_account",
  "account_not_found",
  "upload_failed",
  "media_unsupported",
  "unsupported_format",
  "unsupported_language",
  "blocked_by_platform",
  /** (LI1) The platform would show the post to a limited group only (its last-used audience), so nothing was posted. */
  "limited_audience",
  /** (R1) A checkpoint, warning, "try again later", login wall or block on a trend read: trend reading stops for this
   *  platform until the owner resumes it. */
  "checkpoint",
  /** (R4 / the R3 live test) The post's page says it isn't there any more (deleted or hidden): nothing to read. */
  "post_gone",
  "daily_cap",
  "paused",
  "busy",
  "timeout",
  "expired",
  "cancelled",
  "internal",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/* ---------- messages ---------- */

export const BROWSERS = ["chrome", "brave", "edge", "other"] as const;

export const ClientMsg = z.discriminatedUnion("t", [
  z.strictObject({
    t: z.literal("hello"),
    v: z.number().int(),
    token: z.string().min(20).max(200),
    ext: z.strictObject({ version: z.string().max(20), browser: z.enum(BROWSERS) }),
  }),
  z.strictObject({ t: z.literal("ping") }),
  z.strictObject({ t: z.literal("progress"), jobId: id, step: z.string().max(40) }),
  z.strictObject({ t: z.literal("result"), jobId: id, data: z.unknown() }),
  z.strictObject({
    t: z.literal("error"),
    jobId: id,
    code: z.enum(ERROR_CODES),
    message: shortText(300),
    /** Where it stopped: before the post button was pressed (nothing posted) or after (it may have posted). */
    stage: z.enum(["before_submit", "after_submit"]).default("before_submit"),
  }),
  z.strictObject({ t: z.literal("rotated") }),
]);
export type ClientMsg = z.infer<typeof ClientMsg>;

export const ServerMsg = z.discriminatedUnion("t", [
  z.strictObject({
    t: z.literal("welcome"),
    v: z.number().int(),
    deviceId: z.string().uuid(),
    workspaces: z.array(z.strictObject({ id: z.string().uuid(), name: shortText(200), paused: z.boolean() })),
    heartbeatMs: z.number().int().min(5_000).max(60_000),
    dailyCap: z.number().int().min(1).max(100),
    paused: z.boolean(),
  }),
  z.strictObject({ t: z.literal("update_required"), min: z.string().max(20) }),
  z.strictObject({ t: z.literal("rotate"), token: z.string().min(20).max(200) }),
  z.strictObject({ t: z.literal("job"), job: Job }),
  z.strictObject({ t: z.literal("cancel"), jobId: id }),
  z.strictObject({ t: z.literal("pong") }),
  z.strictObject({ t: z.literal("revoked") }),
]);
export type ServerMsg = z.infer<typeof ServerMsg>;

/** WebSocket close codes. */
export const CLOSE = { auth: 4401, update: 4426, helloTimeout: 4408, replaced: 4409, bad: 4400 } as const;

/** How often the extension pings (Chrome ≥ 116 keeps a service worker alive while messages flow within 30 s). */
export const HEARTBEAT_MS = 20_000;
/** A device counts as online when its last message is this recent. */
export const ONLINE_MS = 60_000;

export function parseClient(raw: string): ClientMsg | null {
  if (raw.length > 256_000) return null;
  try {
    const r = ClientMsg.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
export function parseServer(raw: string): ServerMsg | null {
  try {
    const r = ServerMsg.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
/** A job result checked against its kind's schema (null = refused: never stored). */
export function parseResult<K extends JobKind>(kind: K, data: unknown): z.infer<(typeof RESULT_SCHEMA)[K]> | null {
  const r = RESULT_SCHEMA[kind].safeParse(data);
  return r.success ? (r.data as z.infer<(typeof RESULT_SCHEMA)[K]>) : null;
}

/* ---------- pairing ---------- */

/** A pairing code: the brand's two letters + 8 letters/digits without look-alikes, shown with a dash in the middle
 *  ("TB-ABCD-2345"). */
export const PAIR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAIR_CODE_MINUTES = 10;
/** Normalises what a person typed: case, spaces, dashes and the prefix don't matter. */
export function normalisePairCode(typed: string): string | null {
  let s = typed.toUpperCase().replace(/[\s-]/g, "");
  // the prefix is optional (a code itself may start with the same two letters)
  if (s.length === 10 && s.startsWith(BRAND.code)) s = s.slice(BRAND.code.length);
  if (s.length !== 8 || [...s].some((c) => !PAIR_ALPHABET.includes(c))) return null;
  return s;
}
export const formatPairCode = (raw8: string) => `${BRAND.code}-${raw8.slice(0, 4)}-${raw8.slice(4)}`;

export const PairInput = z.strictObject({
  code: z.string().min(6).max(20),
  deviceName: z.string().trim().min(1).max(60),
  browser: z.enum(BROWSERS),
  extVersion: z.string().max(20),
  v: z.number().int(),
});
export const PairOutput = z.strictObject({
  deviceId: z.string().uuid(),
  /** Present only when a new device was made (a paired extension keeps its token and gains the workspace). */
  token: z.string().optional(),
  workspace: z.strictObject({ id: z.string().uuid(), name: z.string() }),
});

/* ---------- the extension's own limits ---------- */

/** Human-like pacing in the extension: one job at a time per browser and a random wait between actions. */
export const PACE = { actionMinMs: 400, actionMaxMs: 1400, betweenJobsMs: 20_000 } as const;
/** Default daily cap of browser posts per account (the server's BROWSER_DAILY_CAP overrides it). */
export const DEFAULT_DAILY_CAP = 3;

/** Query parameters that ARE a post's identity on some platforms (a photo page `/photo/?fbid=…`, a story
 *  `permalink.php?story_fbid=…&id=…`, a watch page `?v=…`); every other parameter (tracking, `set`, `comment_id`) and
 *  the hash are dropped. */
const POST_ID_PARAMS = ["fbid", "story_fbid", "id", "v"] as const;

/** A post link reduced to what identifies the post: origin + path without a trailing slash + its identity parameters
 *  (R4 live fix: cutting at "?" made every `/photo/?fbid=…` post the same "/photo"). */
export function postUrlKey(url: string): string {
  try {
    const u = new URL(url);
    const keep = POST_ID_PARAMS.filter((k) => u.searchParams.has(k)).map((k) => `${k}=${u.searchParams.get(k)}`);
    return `${u.origin}${u.pathname.replace(/\/$/, "")}${keep.length ? `?${keep.join("&")}` : ""}`;
  } catch {
    return url.replace(/#.*$/, "").replace(/\/$/, "");
  }
}
