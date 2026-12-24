/* (R4, owner decision 2026-12-22 "comment helper") New comments on the business's OWN recent posts, read in its own
   browser at the human pace of trend reading (R1/R2), arrive in the app and on Telegram with a suggested reply in the
   brand's voice and language; a person approves, edits or skips; only an approved reply is typed by the extension under
   that one comment, and checked on the page. Never an automatic reply (not even on Autopilot), never a private message.
   Pure: the API, the engine, the AI layer, the extension, the mock and the tests share these rules.

   Kept: the comment's text (≤ 500), the commenter's display handle (≤ 60, the reply's context), the post's link, when it
   was read; pruned after COMMENT_DEFAULTS.keepDays. Never profile data, pictures, other comments' authors' details or
   anything from private messages. */
import { languageFacts } from "../markets/language-facts";
import { registry } from "../platforms/registry";
import type { PlatformId } from "../platforms/types";
import { COMMENTS_HARD, postUrlKey, type CommentItem } from "./browser-protocol";
import { bannedHit, findPrices } from "./quality";
import { announcesOffer, shopWordIn, type SoftwareFacts } from "./facts";
import { inReadingHours, type TrendPace } from "./trends";
import { phraseIn, promiseIn } from "./playbook";

/* ---------- which platforms and posts ---------- */

/** The platforms whose comments the extension can read and answer, in registry order. */
export function commentsPlatforms(): PlatformId[] {
  return registry
    .list({ statuses: ["enabled", "beta"] })
    .filter((m) => (m.routes ?? []).includes("browser") && !!m.browser?.comments)
    .map((m) => m.id);
}

export const COMMENT_DEFAULTS = {
  /** A platform's own posts are looked at again after this long (comments come in over hours, not seconds). */
  refreshMs: 4 * 3600_000,
  /** With TREND_FAST (dev tests only). */
  fastRefreshMs: 10 * 60_000,
  /** Own posts published within this many days are looked at (newest first, at most `postsPerJob` a read). */
  recentDays: 7,
  postsPerJob: 3,
  /** Comments (and their suggestions) are kept this long, then deleted. */
  keepDays: 30,
  /** A reply job nobody took within this time expires (it is made again when a browser is back). */
  pickupMs: 20 * 60_000,
  /** The longest reply the writer may suggest (the protocol allows a little more for a person's edit). */
  replyMax: 300,
} as const;

export const commentsRefreshMs = (fast: boolean) => (fast ? COMMENT_DEFAULTS.fastRefreshMs : COMMENT_DEFAULTS.refreshMs);

export type CommentsWait = "off" | "no_account" | "no_posts" | "not_in_browser" | "done" | "open_job" | "hours" | "publish_soon" | "offline" | "gap" | "limit" | "stopped";
export type CommentsTarget = {
  platform: PlatformId;
  accountId: string;
  externalId: string;
  /** The own posts to look at (newest first). */
  posts: { postId: string; url: string }[];
  /** The last comment read of this platform that a browser finished or failed (ms), or null. */
  lastAttemptAt: number | null;
  inBrowser: boolean;
};
export type CommentsPlanInput = {
  now: number;
  hour: number;
  on: boolean;
  targets: CommentsTarget[];
  stopped: readonly string[];
  pagesToday: Readonly<Record<string, number>>;
  pace: TrendPace;
  refreshMs: number;
  nextAt: number | null;
  openJob: boolean;
  publishSoon: boolean;
  browserOnline: boolean;
};
export type CommentsPlan = { read: CommentsTarget; maxPages: number } | { wait: CommentsWait };

/** The next comment read, or why not now: the platform read longest ago first, inside trend reading's hours, gap,
 *  page budget, one-job-at-a-time and stops (the same rules as R1/R2; publishing first). */
export function planNextComments(i: CommentsPlanInput): CommentsPlan {
  if (!i.on) return { wait: "off" };
  if (!i.targets.length) return { wait: "no_account" };
  const withPosts = i.targets.filter((t) => t.posts.length);
  if (!withPosts.length) return { wait: "no_posts" };
  const due = withPosts.filter((t) => t.lastAttemptAt === null || i.now - t.lastAttemptAt >= i.refreshMs);
  if (!due.length) return { wait: "done" };
  if (i.openJob) return { wait: "open_job" };
  if (!inReadingHours(i.hour, i.pace.hours)) return { wait: "hours" };
  if (i.publishSoon) return { wait: "publish_soon" };
  if (!i.browserOnline) return { wait: "offline" };
  if (i.nextAt !== null && i.now < i.nextAt) return { wait: "gap" };
  const live = due.filter((t) => !i.stopped.includes(t.platform));
  if (!live.length) return { wait: "stopped" };
  const room = (p: string) => i.pace.dailyPages - (i.pagesToday[p] ?? 0);
  const roomy = live.filter((t) => room(t.platform) >= 1);
  if (!roomy.length) return { wait: "limit" };
  const ok = roomy.filter((t) => t.inBrowser);
  if (!ok.length) return { wait: "not_in_browser" };
  ok.sort((a, b) => (a.lastAttemptAt ?? -1) - (b.lastAttemptAt ?? -1) || a.platform.localeCompare(b.platform));
  const t = ok[0];
  const n = Math.max(1, Math.min(COMMENT_DEFAULTS.postsPerJob, COMMENTS_HARD.postsPerJob, room(t.platform), t.posts.length));
  return { read: { ...t, posts: t.posts.slice(0, n) }, maxPages: n };
}

/* ---------- what is kept ---------- */

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A comment as kept: one line, at most 500 characters; the handle without "@", at most 60. */
export function cleanComment(c: CommentItem): CommentItem {
  return { ...c, author: oneLine(c.author).replace(/^@+/, "").slice(0, COMMENTS_HARD.author), text: oneLine(c.text).slice(0, COMMENTS_HARD.text) };
}

/** (R4 fix 1) A post link reduced to what identifies the post (in the protocol module: the extension uses it too). */
export { postUrlKey };

/** The dedupe key of a comment: the platform, the post and the comment's id (a re-read never makes it twice). */
export const commentKey = (platform: string, postUrl: string, id: string) => `${platform}:${postUrlKey(postUrl)}:${id}`.slice(0, 400);

/** A comment the owner's own account wrote (its handle or name): never suggested a reply. */
export const isOwn = (author: string, own: { name: string; handle: string }) => {
  const a = author.trim().replace(/^@+/, "").toLowerCase();
  return !!a && (a === own.handle.trim().replace(/^@+/, "").toLowerCase() || a === own.name.trim().toLowerCase());
};

/* ---------- classify ---------- */

export type CommentKind = "spam" | "abuse" | "question" | "praise" | "other";
/** Why a comment waits for a person instead of getting a suggestion. */
export type CommentFlag = "spam" | "abuse" | "cant_answer";

const LINK = /(https?:\/\/|www\.|\b[\w-]+\.(?:com|net|org|io|co|ly|me|link|shop|store|xyz)\b)/i;

/** Code's first look at a comment, per the caption language's registry words: spam (link plus a spam phrase, or a spam
 *  phrase), abuse (an insult), a question ("?" or a question word first), praise, else other. A language without
 *  words checks links and "?" only. */
export function classifyComment(text: string, lang: string | null | undefined): CommentKind {
  const r = lang ? languageFacts(lang)?.reach : null;
  const t = text.trim();
  if (!t) return "other";
  if (phraseIn(t, r?.spam) || (LINK.test(t) && t.split(/\s+/).length <= 25)) return "spam";
  if (phraseIn(t, r?.abuse)) return "abuse";
  if (/[?¿？؟]/.test(t)) return "question";
  const first = t.toLowerCase().split(/[.!,;\n]/)[0] ?? "";
  if (r?.questionWords.some((w) => first.startsWith(`${w.toLowerCase()} `))) return "question";
  if (phraseIn(t, r?.praise) || /^[\p{Extended_Pictographic}\s❤♥]+$/u.test(t)) return "praise";
  return "other";
}

/** The flag code gives before any AI: spam and abuse are never answered. */
export const codeFlag = (k: CommentKind): CommentFlag | null => (k === "spam" ? "spam" : k === "abuse" ? "abuse" : null);

/* ---------- the suggested reply ---------- */

export type ReplyCheckCtx = {
  lang: string | null | undefined;
  banned: readonly string[];
  /** The product's price as written (a reply may give it, exactly), or null. */
  price: number | null;
  region: { currency: string; locale: string };
  /** An offer is set for this post (campaign/product): a reply may mention it. */
  offerSet: boolean;
  /** (BT1) What a software business's own words back: its free trial is no offer, a shop-only word ("delivery") is out. */
  software?: SoftwareFacts | null;
};
export type ReplyProblem = "empty" | "long" | "lines" | "link" | "price" | "offer" | "shop" | "promise" | "banned" | "mention";

/** Code's check of a reply (suggested or edited): one line, short, no link, no price but the product's own, no offer
 *  nobody set, no promise, no banned word, no other @mention (the platform adds the commenter's). */
export function replyProblem(reply: string, c: ReplyCheckCtx, o: { max?: number } = {}): ReplyProblem | null {
  const t = reply.trim();
  if (!t) return "empty";
  if (/[\r\n]/.test(t)) return "lines";
  if (t.length > (o.max ?? COMMENTS_HARD.reply)) return "long";
  if (LINK.test(t)) return "link";
  const amounts = findPrices(t, c.region);
  if (amounts.some((a) => c.price === null || a !== c.price)) return "price";
  if (!c.offerSet && announcesOffer(t, c.software)) return "offer";
  if (c.software && shopWordIn(t, c.software.own)) return "shop";
  if (promiseIn(t, c.lang)) return "promise";
  if (bannedHit(t, [...c.banned])) return "banned";
  if (/(^|\s)@[\w.]{2,}/.test(t)) return "mention";
  return null;
}

/** A reply as the extension types it: one line, spaces tidied. */
export const oneLineReply = (t: string) => t.replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ").trim();

/** Code's own suggestion when the AI is off, capped or failing: a short thanks for praise (the registry's words),
 *  nothing for anything else (a person answers it). Chosen by the comment's key, so it is stable. */
export function ruleReply(kind: CommentKind, lang: string | null | undefined, key: string): string | null {
  if (kind !== "praise") return null;
  const list = (lang ? languageFacts(lang)?.reach?.thanks : null) ?? [];
  if (!list.length) return null;
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

/* ---------- status ---------- */

/** new → suggested | flagged → approved → posting → replied | failed (| needs_check) ; any open one → skipped. */
export const COMMENT_STATUSES = ["new", "suggested", "flagged", "approved", "posting", "replied", "failed", "skipped"] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];
/** Comments a person still has to decide. */
export const OPEN_STATUSES: readonly CommentStatus[] = ["suggested", "flagged", "failed"];

/** What a failed reply means for the next step: before the reply was sent nothing went out (try again is safe); after it
 *  (or a timeout) the reply may be there: look first (a `check` job) and never type it a second time by itself. */
export function replyOutcome(o: { code: string; stage: "before_submit" | "after_submit" }): "retry_ok" | "check_first" | "stopped" {
  if (o.code === "ui_changed" && o.stage === "before_submit") return "stopped";
  if (o.stage === "after_submit" || o.code === "timeout") return "check_first";
  return "retry_ok";
}

/* ---------- texts (interface language; English today) ---------- */

const en = {
  title: "Comments",
  tab: "Comments",
  empty: "No new comments on your posts. ContentBee looks at your own recent posts every few hours while your browser is open.",
  off: "The comment helper is off. Turn it on in Settings → Trend reading.",
  card: "💬 New comment on “{post}” ({platform}) from {author}:\n“{text}”",
  suggestion: "Suggested reply:",
  flagged: { spam: "Looks like spam: no reply suggested.", abuse: "Looks abusive: no reply suggested. Hide or report it on {platform} if you want.", cant_answer: "ContentBee can't answer this from what it knows: please reply yourself or edit a reply." },
  approve: "✅ Approve",
  edit: "✏️ Edit",
  skip: "⏭️ Skip",
  editAsk: "Reply to this message with the reply you want to post under {author}'s comment (one line).",
  approved: "✅ Approved. Your browser will post the reply under {author}'s comment on {platform}.",
  waitingBrowser: "Approved: it goes out when your browser with the ContentBee extension is open.",
  skipped: "⏭️ Skipped: no reply.",
  replied: "✅ Replied to {author} on {platform}.",
  failed: "⚠️ The reply to {author} on {platform} didn't go out: {reason}",
  notConfirmed: "We typed the reply but couldn't see it under the comment. Check the post on {platform} before trying again.",
  never: "Replies go out only after you approve them, never by themselves (also on Autopilot).",
  stopNotice: "Reading comments stopped on {platform}: the page showed a checkpoint, a warning or a login page. Check {platform} in your browser, then resume it in Settings → Trend reading.",
  settingsTitle: "Comment helper",
  toggle: "Read comments and suggest replies",
  openLine: "{n} waiting for you in Approvals → Comments",
  waits: {
    off: "The comment helper is off.",
    no_account: "Connect your Page or account (through your browser) first.",
    no_posts: "Nothing published in the last 7 days: comments are read on your own recent posts.",
    not_in_browser: "Your browser doesn't show this account: open it there once and look for accounts again.",
    done: "Up to date: the next look is in a few hours.",
    open_job: "Your browser is reading now.",
    hours: "Waiting for the reading hours.",
    publish_soon: "A post goes out soon: reading waits until it's out.",
    offline: "Waiting for your browser with the ContentBee extension (version 1.0.23 or later; 1.0.24 or later to send approved replies) to be open.",
    gap: "Next look soon (a pause between reads, like a person).",
    limit: "Today's page limit is used up: reading goes on tomorrow.",
    stopped: "Stopped after a checkpoint: resume it above.",
  } as Record<string, string>,
  settingsHelp: "Read new comments on your own recent posts in your browser (same slow pace and daily page limit as trend reading) and suggest replies for you to approve. Only the comment's text and the commenter's name are kept, for 30 days. Nothing is ever posted without your approval.",
  bad: { empty: "Write a reply first.", long: "Keep the reply under {max} characters.", lines: "Keep the reply on one line.", link: "Leave links out of a reply.", price: "Use only the product's own price.", offer: "Mention only an offer you set.", shop: "Leave a shop's words (stock, delivery, a shop visit) out: you sell software.", promise: "Don't promise results in a reply.", banned: "That word is on your banned list.", mention: "Leave other @names out (the reply already goes to the commenter)." } satisfies Record<ReplyProblem, string>,
};
export type CommentTexts = typeof en;
const TEXTS: Record<string, CommentTexts> = { en };
export const commentTexts = (lang?: string | null): CommentTexts => (lang && TEXTS[lang]) || en;
export const commentsStopNoticeText = (platform: string, lang?: string | null) => fillText(commentTexts(lang).stopNotice, { platform: registry.has(platform) ? registry.manifest(platform as PlatformId).name : platform });
export const fillText = (t: string, vars: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));

/** The audit action of each step (never the comment's text: "Replied to @x on Instagram", "Skipped a comment"). */
export const COMMENT_AUDIT = { approve: "comment.approve", edit: "comment.edit", skip: "comment.skip", replied: "comment.replied", failed: "comment.failed", read: "comment.read" } as const;
