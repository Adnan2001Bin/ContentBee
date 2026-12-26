/* (R4) The comment helper in the demo: the same functions as the real API (Approvals → Comments, Telegram). The demo
   has no browser reading anything: the scenario panel's "New comment arrives" puts a made-up comment on one of the
   demo's own published posts (a code-written suggestion, or a flag for spam and questions it can't answer), in the app
   and in the Telegram chat. Approve, Edit and Skip work as in the product; an approved reply is "posted" by the demo's
   browser at once (the real one types it under the comment). Nothing replies by itself, Autopilot included.
   Rules and texts come from @contentbee/shared/rules/comments. */
import { BRAND } from "@contentbee/shared/brand";
import type { CommentList, CommentView } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { COMMENTS_HARD } from "@contentbee/shared/rules/browser-protocol";
import { businessWords, softwareFacts } from "@contentbee/shared/rules/facts";
import { classifyComment, codeFlag, commentsPlatforms, commentTexts, fillText, oneLineReply, replyProblem, ruleReply } from "@contentbee/shared/rules/comments";
import { rhythmCheck, rhythmText } from "@contentbee/shared/rules/playbook";
import type { TelegramMessage } from "@contentbee/shared/types";
import { addAudit, addNotification, getDb, me, nextId, nowWall } from "../state";
import { ApiError, read, write } from "./core";

type MockComments = { list: CommentView[]; on?: boolean; round?: number; editing?: string | null; rhythmAt?: string | null };

function state(): MockComments {
  const db = getDb() as ReturnType<typeof getDb> & { comments?: MockComments };
  db.comments ??= { list: [] };
  return db.comments;
}

const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);
const lang = () => getDb().workspace.languages.default;

function trendsOn(): boolean {
  const db = getDb() as ReturnType<typeof getDb> & { trends?: { commentsOn?: boolean } };
  return !!db.trends?.commentsOn;
}

function find(id: string): CommentView {
  const c = state().list.find((x) => x.id === id);
  if (!c) throw new ApiError("That comment is gone.", "not_found");
  return c;
}

function say(m: Omit<TelegramMessage, "id" | "at">): void {
  getDb().telegram.push({ id: nextId("tg"), at: nowWall(), ...m });
}

/** The Telegram card for a new comment (only when the member linked Telegram). */
function card(c: CommentView): void {
  if (!me().telegramLinked) return;
  const t = commentTexts(lang());
  const head = fillText(t.card, { post: c.postTitle || pname(c.platform), platform: pname(c.platform), author: c.author, text: c.text });
  const body = c.status === "flagged" ? fillText(t.flagged[c.flag ?? "cant_answer"], { platform: pname(c.platform) }) : `${t.suggestion}\n“${c.suggestion}”`;
  const buttons = c.status === "flagged" ? [{ label: t.edit, action: "comment_edit" as const, value: c.id }, { label: t.skip, action: "comment_skip" as const, value: c.id }] : [{ label: t.approve, action: "comment_approve" as const, value: c.id }, { label: t.edit, action: "comment_edit" as const, value: c.id }, { label: t.skip, action: "comment_skip" as const, value: c.id }];
  say({ kind: "bot", text: `${head}\n\n${body}\n\n${t.never}`, buttons, link: { href: "/app/approvals?tab=comments", label: t.title } });
}

/** The reply's checks (the same as the server's): one line, short, no link, no other price, no banned word… */
function checked(c: CommentView, text: string): string {
  const db = getDb();
  const t = commentTexts(lang());
  const reply = oneLineReply(text);
  const post = c.postId ? db.posts.find((p) => p.id === c.postId) : null;
  const prod = post?.productId ? db.products.find((p) => p.id === post.productId) : null;
  const problem = replyProblem(reply, { lang: lang(), banned: db.workspace.brand.banned, price: prod && prod.priceKnown !== false ? prod.price : null, region: { currency: db.workspace.region.currency, locale: db.workspace.region.locale }, offerSet: false, software: softwareFacts(businessWords(db.workspace), prod ? [prod] : db.products) }, { max: COMMENTS_HARD.reply });
  if (problem) throw new ApiError(fillText(t.bad[problem], { max: COMMENTS_HARD.reply }), "invalid");
  return reply;
}

/** Approve (as suggested or edited): the demo's browser posts it at once and the reply is audited. */
function approveOne(id: string, text: string | undefined, via: "web" | "telegram"): CommentView {
  const c = find(id);
  if (!["suggested", "flagged", "failed"].includes(c.status)) throw new ApiError(c.status === "skipped" ? "This comment was skipped." : c.status === "replied" ? "This comment was already answered." : "This reply is already on its way.", "conflict");
  const reply = checked(c, text ?? c.reply ?? c.suggestion ?? "");
  const edited = text !== undefined && reply !== c.suggestion;
  c.reply = reply;
  c.status = "replied";
  c.error = null;
  addAudit(me().name, via, `${edited ? "Edited and approved" : "Approved"} a reply to ${c.author} on ${pname(c.platform)}`);
  addAudit("Chrome on this computer", "system", `Replied to ${c.author} on ${pname(c.platform)}`);
  for (const m of getDb().telegram) if (!m.done && m.buttons?.some((b) => b.value === id)) m.done = { tone: "ok", text: commentTexts(lang()).approve, at: nowWall() };
  if (me().telegramLinked) say({ kind: "bot", text: fillText(commentTexts(lang()).replied, { author: c.author, platform: pname(c.platform) }) });
  return c;
}

function skipOne(id: string, via: "web" | "telegram"): CommentView {
  const c = find(id);
  if (c.status === "skipped") return c;
  if (!["suggested", "flagged", "failed", "new"].includes(c.status)) throw new ApiError(c.status === "replied" ? "This comment was already answered." : "This reply is already on its way.", "conflict");
  c.status = "skipped";
  addAudit(me().name, via, `Skipped a comment from ${c.author} on ${pname(c.platform)}`);
  for (const m of getDb().telegram) if (!m.done && m.buttons?.some((b) => b.value === id)) m.done = { tone: "info", text: commentTexts(lang()).skipped, at: nowWall() };
  return c;
}

export const commentsApi = {
  list: () => read("page", (): CommentList => ({ on: trendsOn(), comments: [...state().list].reverse() }), (): CommentList => ({ on: trendsOn(), comments: [] })),
  approve: (id: string, input: { text?: string } = {}) => write(() => ({ comment: approveOne(id, input.text, "web") })),
  skip: (id: string) => write(() => ({ comment: skipOne(id, "web") })),
};

/* ---------- the Telegram simulator's comment buttons and typed edits ---------- */

/** A comment button in the demo's Telegram chat. Returns false when it isn't one. */
export function pressComment(action: string, id: string | undefined): boolean {
  if (!id || !["comment_approve", "comment_edit", "comment_skip"].includes(action)) return false;
  const t = commentTexts(lang());
  try {
    if (action === "comment_approve") approveOne(id, undefined, "telegram");
    if (action === "comment_skip") {
      skipOne(id, "telegram");
      say({ kind: "bot", text: t.skipped });
    }
    if (action === "comment_edit") {
      state().editing = id;
      say({ kind: "bot", text: fillText(t.editAsk, { author: find(id).author }) });
    }
  } catch (err) {
    say({ kind: "bot", text: `⚠️ ${(err as Error).message}` });
  }
  return true;
}

/** A typed message while the chat waits for an edited reply: it is approved as the reply. false = not waiting. */
export function typedComment(text: string): boolean {
  const s = state();
  if (!s.editing) return false;
  const id = s.editing;
  s.editing = null;
  try {
    approveOne(id, text, "telegram");
  } catch (err) {
    say({ kind: "bot", text: `⚠️ ${(err as Error).message}` });
  }
  return true;
}

/* ---------- demo controls (scenario panel) ---------- */

const SAMPLES = [
  { author: "maya.rose", text: "Love this, it looks amazing! 😍" },
  { author: "dan_k", text: "Do you ship to my town? How long does it take?" },
  { author: "promo.deals", text: "Earn money fast from home, click the link in my bio www.example.com" },
  { author: "lea.m", text: "Gorgeous colours, thank you for sharing" },
];

/** "New comment arrives": a made-up comment on one of the demo's own published posts, with its suggestion or flag, in
 *  the app (Approvals → Comments, a notice) and in Telegram. */
export function demoNewComment(): { ok: boolean; message: string } {
  const db = getDb();
  if (!trendsOn()) return { ok: false, message: "Turn on the comment helper in Settings → Trend reading first." };
  const can = new Set<string>(commentsPlatforms());
  const post = [...db.posts].reverse().find((p) => p.status === "published" && p.platforms.some((x) => can.has(x)));
  if (!post) return { ok: false, message: "Publish a post first: comments are read on your own published posts." };
  const s = state();
  const n = (s.round = (s.round ?? 0) + 1);
  const sample = SAMPLES[(n - 1) % SAMPLES.length];
  const platform = post.platforms.find((x) => can.has(x))!;
  const id = nextId("cm");
  const kind = classifyComment(sample.text, lang());
  const flag = codeFlag(kind) ?? (kind === "question" ? "cant_answer" : null);
  // code writes a suggestion only for praise (the demo never calls a model); anything else waits for a person
  const suggestion = flag ? null : ruleReply(kind, lang(), id);
  const c: CommentView = {
    id,
    platform,
    postId: post.id,
    postTitle: post.title,
    postUrl: `${registry.manifest(platform).browser?.homeUrl ?? ""}p/DEMO${n}/`,
    author: sample.author,
    text: sample.text,
    at: nowWall(),
    status: flag || !suggestion ? "flagged" : "suggested",
    flag: flag ?? (suggestion ? null : "cant_answer"),
    suggestion,
    reply: null,
    by: "rules",
    error: null,
  };
  s.list.push(c);
  addNotification("comment_new", `New comment from ${c.author} on “${post.title}” (${pname(platform)}): ${c.status === "suggested" ? "a reply is suggested" : "please answer it yourself"}`);
  addAudit("Chrome on this computer", "system", `Read 1 new comment on your ${pname(platform)} posts`);
  card(c);
  return { ok: true, message: `New comment from ${c.author}.` };
}

/** "Rhythm drop": the warning when posting slows down (in the app and on Telegram, at most once a week). */
export function demoRhythmDrop(): { ok: boolean; message: string } {
  const s = state();
  const at = nowWall();
  if (s.rhythmAt && s.rhythmAt.slice(0, 10) > new Date(Date.parse(`${at}:00Z`) - 7 * 864e5).toISOString().slice(0, 10)) return { ok: false, message: "The rhythm warning was already shown this week." };
  const now = Date.parse(`${at}:00Z`);
  const day = 864e5;
  // the demo's usual week: 4 posts; the last week: 1, none planned
  const published = [...Array.from({ length: 16 }, (_, i) => now - (8 + Math.floor(i / 4) * 7 + (i % 4)) * day), now - 3 * day];
  const r = rhythmCheck({ now, published, upcoming: 0 });
  if (!r.drop) return { ok: false, message: "The rhythm is fine." };
  const text = rhythmText(r);
  s.rhythmAt = at;
  addNotification("rhythm_drop", text);
  addAudit(BRAND.name, "system", "Warned that the posting rhythm dropped");
  if (me().telegramLinked) say({ kind: "bot", text: `📉 ${text}`, link: { href: "/app/calendar", label: "Open the calendar" } });
  return { ok: true, message: text };
}
