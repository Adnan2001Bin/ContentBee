/* (R4) Facebook: the comments on the Page's OWN posts (read only) and an approved reply to one of them.
   Read: the post page's comments as it shows them (no clicks, no "View more comments"); each comment's id (Facebook's
   comment_id from its time link), the commenter's display name and its words. A reply by the Page under a comment marks
   it as answered. A check, a login page or a block stops the read (and reading on Facebook until Resume).
   Reply: see comments-common.ts. Selectors: selectors.ts (UNVERIFIED until the live test). */
import { click, DriverError, uiLang, find, findAll, isEnabled, prefixOf, waitFor, type DriverCtx, type StepResult } from "../common";
import { keepComment, nextOrDone, replyShows, sameComment, sameName, sendReply, squash, typeReply, type CommentOut, type CommentsData, type PostReplyBody, type ReadCommentsBody } from "../comments-common";
import { checkStop } from "../trend-common";
import { checkGone, postRoot } from "./metrics";
import { FACEBOOK, type FacebookSelectors } from "./selectors";

export const DRIVER_VERSION = "facebook.comments@1";

/** On a page full of other people's words, only the page's dialogs and headings count as stop signs (a comment that
 *  says "security check" never stops anything); a login page or the platform's check URL stops at once. */
function commentsPage(): FacebookSelectors {
  const sel = FACEBOOK[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "Facebook is set to a language the extension can't read yet. Switch Facebook to English and try again.");
  checkStop("Facebook");
  if (sel.blockedUrl.test(location.pathname)) throw new DriverError("checkpoint", "Facebook is asking for a security check, so ContentBee stopped reading there. Open Facebook, finish what it asks, then press Resume in ContentBee.");
  if (document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", "You're not logged in to Facebook in this browser, so ContentBee stopped reading there. Log in, then press Resume in ContentBee.");
  return sel;
}

type Seen = CommentOut & { el: HTMLElement; reply: boolean };

/** The comments and replies the page shows, in page order, with who wrote them. */
function seen(sel: FacebookSelectors, account: ReadCommentsBody["account"]): Seen[] {
  const out: Seen[] = [];
  let last: Seen | null = null;
  for (const el of document.querySelectorAll<HTMLElement>(sel.comment)) {
    const label = squash(el.getAttribute("aria-label"));
    const r = sel.replyLabel.exec(label);
    const c = r ? null : sel.commentLabel.exec(label);
    const author = squash((r ?? c)?.[1]);
    if (!author) continue;
    // the comment's own words: its dir=auto texts that aren't inside a nested comment and aren't the name
    const words = [...el.querySelectorAll<HTMLElement>(sel.commentText)].filter((t) => t.closest(sel.comment) === el).map((t) => squash(t.innerText ?? t.textContent)).filter((t) => t && !sameName(t, author));
    const text = [...new Set(words)].sort((a, b) => b.length - a.length)[0] ?? "";
    const link = [...el.querySelectorAll<HTMLAnchorElement>(sel.commentLink)].find((a) => a.closest(sel.comment) === el);
    const id = link ? (sel.commentIdHref.exec(link.getAttribute("href") ?? "")?.[1] ?? null) : null;
    const kept = keepComment({ id, author, text, replied: false });
    if (!kept) continue;
    const item: Seen = { ...kept, el, reply: !!r };
    if (r) {
      // a reply by the Page itself: the comment above it is answered
      if (last && (sameName(author, account.name) || sameName(author, account.handle))) last.replied = true;
    } else last = item;
    out.push(item);
  }
  return out;
}

export async function comments(body: ReadCommentsBody, ctx: DriverCtx, data?: CommentsData): Promise<StepResult> {
  const sel = commentsPage();
  const i = data?.i ?? 0;
  const url = body.posts[i]?.url ?? location.href;
  let list: CommentOut[] = [];
  let gone = false;
  try {
    await waitFor(
      () => {
        checkGone(sel);
        return postRoot(sel);
      },
      "the post",
      20_000,
      ctx,
    );
  } catch (err) {
    // a deleted post has no comments to read; anything else stops the read
    if ((err as { code?: string }).code !== "post_gone") throw err;
    gone = true;
  }
  if (!gone) {
    await ctx.pace();
    checkStop("Facebook");
    list = seen(sel, body.account)
      .filter((c) => !c.reply && !sameName(c.author, body.account.name) && !sameName(c.author, body.account.handle))
      .map(({ id, author, text, at, replied }) => ({ id, author, text, ...(at ? { at } : {}), replied }));
  }
  ctx.progress(gone ? `comments_gone_${i + 1}` : `comments_${i + 1}`);
  return nextOrDone(body, data, url, list, "comments");
}

export async function reply(body: PostReplyBody, ctx: DriverCtx): Promise<StepResult> {
  const sel = commentsPage();
  await waitFor(
    () => {
      checkGone(sel);
      return postRoot(sel);
    },
    "the post",
    20_000,
    ctx,
  );
  await ctx.pace();
  const want = prefixOf(body.reply, 30).toLowerCase();
  const ours = () => seen(sel, body.account).some((c) => c.reply && (sameName(c.author, body.account.name) || sameName(c.author, body.account.handle)) && c.text.toLowerCase().includes(want));
  const target = await waitFor(() => seen(sel, body.account).find((c) => !c.reply && sameComment(c, body.comment)), "the comment to answer", 15_000, ctx);
  ctx.progress("comment_found");
  // already answered with this reply (an earlier try that went through): never type it again
  if (ours()) return { done: { found: true, ...(body.mode === "post" ? { repeated: true } : {}) } };
  if (body.mode === "check") return { done: { found: false } };
  const button = find(sel.replyButton, target.el) ?? find(sel.replyButton, target.el.parentElement ?? target.el);
  if (!button) throw new DriverError("ui_changed", "The comment has no Reply button, so nothing was typed.");
  click(button);
  // the reply box of THIS comment: the one named after its commenter ("Reply to …"), else the one under it
  const named = () => findAll(sel.replyBox).find((b) => squash(b.getAttribute("aria-label")).toLowerCase().includes(target.author.toLowerCase()));
  const box = await waitFor(() => named() ?? find(sel.replyBox, target.el.parentElement ?? target.el), "the reply box", 10_000, ctx);
  const how = await typeReply(box, body.reply, ctx);
  ctx.progress(how === "trusted" ? "reply_trusted" : "reply_typed");
  const scope = box.closest("form") ?? box.parentElement ?? box;
  const send = find(sel.replySubmit, scope);
  await sendReply(box, send && isEnabled(send) ? send : null, ctx);
  return replyShows(ours, ctx);
}
