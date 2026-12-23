/* (R4) What the comment drivers share (inside the platform's page).
   Reading (`readComments`, owner decision 2026-12-22): only the workspace's OWN posts, by their links; only what the
   page already shows (never "View more comments", never a profile); only each comment's id, the commenter's display
   handle and the comment's words (short). Never pictures, profiles, private messages, cookies or passwords.
   Replying (`postReply`): only after a person approved the reply in ContentBee. The approved text is typed into the
   reply box of that ONE comment (trusted typing, the same as the publish drivers), sent with that box's own send
   button (or Enter in that box), then looked for on the page. Before any typing, a reply already there counts as done
   (never twice). */
import { COMMENTS_HARD } from "@contentbee/shared/rules/browser-protocol";
import { click, clickTrusted, DriverError, focusEnd, prefixOf, sleep, waitFor, type DriverCtx, type StepResult } from "./common";

export type CommentOut = { id: string; author: string; text: string; at?: string; replied: boolean };
export type PostComments = { url: string; comments: CommentOut[] };
export type ReadCommentsBody = { platform: "facebook" | "instagram"; account: { id: string; name: string; handle: string }; posts: { postId: string; url: string }[]; maxPages: number };
export type PostReplyBody = { platform: "facebook" | "instagram"; account: { id: string; name: string; handle: string }; url: string; comment: { id: string; author: string; start: string }; reply: string; mode: "post" | "check" };
/** What one read step hands the next (kept by the service worker between pages). */
export type CommentsData = { i?: number; out?: PostComments[] };

export const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
export const sameName = (a: string, b: string) => !!a && !!b && squash(a).replace(/^@/, "").toLowerCase() === squash(b).replace(/^@/, "").toLowerCase();

/** A comment id made from the comment itself when the page shows none (stable across reads: author + words). */
export function madeId(author: string, text: string): string {
  let h = 0x811c9dc5;
  for (const ch of `${squash(author).toLowerCase()}\n${squash(text).slice(0, 200)}`) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `h${h.toString(16).padStart(8, "0")}`;
}

/** One comment as kept (every field cut here, and again on the server). */
export function keepComment(c: { id: string | null; author: string; text: string; at?: string | null; replied: boolean }): CommentOut | null {
  const author = squash(c.author).slice(0, COMMENTS_HARD.author);
  const text = squash(c.text).slice(0, COMMENTS_HARD.text);
  if (!author || !text) return null;
  const id = c.id && /^[\w.:-]{1,120}$/.test(c.id) ? c.id : madeId(author, text);
  const out: CommentOut = { id, author, text, replied: c.replied };
  if (c.at && !Number.isNaN(Date.parse(c.at))) out.at = new Date(c.at).toISOString();
  return out;
}

/** The next own post, or the whole read's answer after the last one. */
export function nextOrDone(body: ReadCommentsBody, data: CommentsData | undefined, url: string, comments: CommentOut[], action: string): StepResult {
  const i = data?.i ?? 0;
  const out = [...(data?.out ?? []), { url, comments: comments.slice(0, COMMENTS_HARD.commentsPerPost) }];
  const posts = body.posts.slice(0, Math.min(body.maxPages, COMMENTS_HARD.postsPerJob));
  if (i + 1 < posts.length) return { next: { url: posts[i + 1].url, action, data: { i: i + 1, out } satisfies CommentsData } };
  return { done: { pages: out.length, posts: out } };
}

/** Does the comment match the one the job names: by its id, else by the commenter and the start of its words. */
export function sameComment(c: CommentOut, want: PostReplyBody["comment"]): boolean {
  if (c.id === want.id) return true;
  const start = prefixOf(want.start, 40).toLowerCase();
  return sameName(c.author, want.author) && !!start && squash(c.text).toLowerCase().startsWith(start);
}

/** The text a reply box holds (a textarea's value, else its shown text). */
export const boxText = (box: HTMLElement) => squash(box instanceof HTMLTextAreaElement || box instanceof HTMLInputElement ? box.value : (box.innerText ?? box.textContent));

/** Types the approved reply into the reply box: the browser's trusted input when debugger mode is on (only into this
 *  box, which must have the focus), else the DOM way. The reply must show in the box afterwards; a box that took only
 *  part of it stops (nothing is sent). */
export async function typeReply(box: HTMLElement, text: string, ctx: DriverCtx): Promise<"trusted" | "dom"> {
  if (!(await clickTrusted(box, ctx))) click(box);
  if (box instanceof HTMLTextAreaElement) {
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  } else focusEnd(box);
  await ctx.pace();
  const before = boxText(box);
  const want = prefixOf(text, 30);
  const shows = () => boxText(box).includes(want);
  let how: "trusted" | "dom" = "dom";
  const focused = document.activeElement && (box === document.activeElement || box.contains(document.activeElement));
  if (ctx.trustedType && focused && (await ctx.trustedType(text))) how = "trusted";
  else {
    if (boxText(box) !== before) throw new DriverError("ui_changed", "The reply was only partly typed, so nothing was sent.");
    document.execCommand("insertText", false, text);
  }
  await sleep(200);
  if (!shows()) throw new DriverError("ui_changed", "The reply box didn't take the reply, so nothing was sent.");
  return how;
}

/** Sends the reply with the box's own send button (a real click when possible), else Enter in that box (debugger
 *  mode). Marks the job submitted right before. */
export async function sendReply(box: HTMLElement, button: HTMLElement | null, ctx: DriverCtx): Promise<void> {
  if (button) {
    ctx.submitted();
    if (!(await clickTrusted(button, ctx))) click(button);
    ctx.progress("reply_sent");
    return;
  }
  if (!ctx.trustedEnter || !(document.activeElement && (box === document.activeElement || box.contains(document.activeElement)))) throw new DriverError("ui_changed", "The reply box has no send button and the browser can't press Enter in it, so nothing was sent.");
  ctx.submitted();
  if (!(await ctx.trustedEnter())) throw new DriverError("ui_changed", "The reply couldn't be sent from the reply box.", "after_submit");
  ctx.progress("reply_sent");
}

/** Waits for the approved reply to show on the page (after sending). */
export async function replyShows(found: () => boolean, ctx: DriverCtx): Promise<StepResult> {
  await waitFor(() => found(), "the reply after sending it", 15_000, ctx);
  ctx.progress("reply_seen");
  return { done: { found: true } };
}
