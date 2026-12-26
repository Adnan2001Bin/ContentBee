/* (R4) Instagram: the comments on the account's OWN posts (read only) and an approved reply to one of them.
   Read: the post page's comment rows as it shows them (no clicks, no "View all comments", no "View replies"); each
   comment's id (from its /c/<id>/ link), the commenter's handle and its words. The account's own rows (its caption, its
   replies) are never kept; a reply by the account inside a comment's row marks that comment as answered.
   Reply: "Reply" on that comment (Instagram puts "@handle " in the comment box), the approved text typed after it,
   "Post", then the reply must show. Selectors: selectors.ts (UNVERIFIED until the live test). */
import { click, DriverError, uiLang, find, isEnabled, pageText, prefixOf, waitFor, type DriverCtx, type StepResult } from "../common";
import { guardIdentity, identityOf, keepComment, nextOrDone, replyShows, sameComment, sameName, sendReply, squash, typeReply, type CommentOut, type CommentsData, type PostReplyBody, type ReadCommentsBody } from "../comments-common";
import { checkStop } from "../trend-common";
import { INSTAGRAM, type InstagramSelectors } from "./selectors";
import { BRAND } from "@contentbee/shared/brand";

export const DRIVER_VERSION = "instagram.comments@2";

/** On a post page the caption is the h1: it never counts as a stop sign. */
const CAPTION_SKIP = "main h1, [role=dialog] h1";

/** On a page full of other people's words, only the page's dialogs and headings count as stop signs (a comment that
 *  says "security check" never stops anything); a login page or the platform's check URL stops at once. */
function commentsPage(): InstagramSelectors {
  const sel = INSTAGRAM[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "Instagram is set to a language the extension can't read yet. Switch Instagram to English and try again.");
  checkStop("Instagram", CAPTION_SKIP);
  if (sel.blockedUrl.test(location.pathname)) throw new DriverError("checkpoint", `Instagram is asking for a security check, so ${BRAND.name} stopped reading there. Open Instagram, finish what it asks, then press Resume in ${BRAND.name}.`);
  if (document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", `You're not logged in to Instagram in this browser, so ${BRAND.name} stopped reading there. Log in, then press Resume in ${BRAND.name}.`);
  return sel;
}

type Seen = CommentOut & { el: HTMLElement; nested: boolean };

const handleOf = (a: HTMLAnchorElement) => {
  const m = /^\/([\w.]+)\/?$/.exec(a.getAttribute("href") ?? "");
  return m ? m[1] : "";
};

/** The comment rows the page shows, in page order (a row inside another row is a reply). */
function seen(sel: InstagramSelectors, account: ReadCommentsBody["account"]): Seen[] {
  const out: Seen[] = [];
  const own = (h: string) => sameName(h, account.handle) || sameName(h, account.id);
  for (const el of document.querySelectorAll<HTMLElement>(sel.comment)) {
    const parent = el.parentElement?.closest<HTMLElement>(sel.comment) ?? null;
    const author = [...el.querySelectorAll<HTMLAnchorElement>(sel.commentAuthor)].filter((a) => a.closest(sel.comment) === el).map(handleOf).find(Boolean) ?? "";
    if (!author) continue;
    // the row's own words: its spans that aren't the handle, counts, "Reply" or a time, and not in a nested row
    const words = [...el.querySelectorAll<HTMLElement>("span")]
      .filter((t) => t.closest(sel.comment) === el && !t.querySelector("span"))
      .map((t) => squash(t.innerText ?? t.textContent))
      .filter((t) => t && !sameName(t, author) && !sel.commentNoise.test(t));
    const text = words.sort((a, b) => b.length - a.length)[0] ?? "";
    const link = [...el.querySelectorAll<HTMLAnchorElement>(sel.commentLink)].find((a) => a.closest(sel.comment) === el);
    const id = link ? (sel.commentIdHref.exec(link.getAttribute("href") ?? "")?.[1] ?? null) : null;
    const at = el.querySelector("time")?.getAttribute("datetime") ?? null;
    const kept = keepComment({ id, author, text, at, replied: false });
    if (!kept) continue;
    const item: Seen = { ...kept, el, nested: !!parent };
    if (parent && own(author)) {
      const top = out.find((o) => o.el === parent);
      if (top) top.replied = true;
    }
    out.push(item);
  }
  return out;
}

function checkGone(sel: InstagramSelectors): void {
  if (sel.goneText.test(pageText().slice(0, 600))) throw new DriverError("post_gone", "Instagram says this post isn't available any more, so nothing was read.");
}

const postShown = (sel: InstagramSelectors) => document.querySelector(sel.postPanel)?.querySelector(sel.commentAuthor) ?? null;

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
        return postShown(sel);
      },
      "the post",
      20_000,
      ctx,
    );
  } catch (err) {
    if ((err as { code?: string }).code !== "post_gone") throw err;
    gone = true;
  }
  if (!gone) {
    await ctx.pace();
    checkStop("Instagram", CAPTION_SKIP);
    list = seen(sel, body.account)
      .filter((c) => !c.nested && !sameName(c.author, body.account.handle) && !sameName(c.author, body.account.id))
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
      return postShown(sel);
    },
    "the post",
    20_000,
    ctx,
  );
  await ctx.pace();
  const want = prefixOf(body.reply, 30).toLowerCase();
  const own = (h: string) => sameName(h, body.account.handle) || sameName(h, body.account.id);
  const ours = () => seen(sel, body.account).some((c) => own(c.author) && c.text.toLowerCase().includes(want));
  const target = await waitFor(() => seen(sel, body.account).find((c) => !c.nested && sameComment(c, body.comment)), "the comment to answer", 15_000, ctx);
  ctx.progress("comment_found");
  if (ours()) return { done: { found: true, ...(body.mode === "post" ? { repeated: true } : {}) } };
  if (body.mode === "check") return { done: { found: false } };
  // (R4 fix 1) never as anyone but the account: a page that says it would comment as someone else stops here
  guardIdentity(identityOf(sel.identity, body.account, sel.comment), "Instagram", body.account);
  const button = find(sel.replyButton, target.el);
  if (!button) throw new DriverError("ui_changed", "The comment has no Reply button, so nothing was typed.");
  click(button);
  // Instagram's comment box gets "@handle " of the commenter: only then is it this comment's reply box
  const box = await waitFor(
    () => {
      const b = find({ selector: sel.replyBox });
      const v = b ? squash(b instanceof HTMLTextAreaElement ? b.value : b.innerText) : "";
      return b && v.toLowerCase().startsWith(`@${target.author.toLowerCase()}`) ? b : null;
    },
    "the reply box",
    10_000,
    ctx,
  );
  const how = await typeReply(box, body.reply, ctx);
  ctx.progress(how === "trusted" ? "reply_trusted" : "reply_typed");
  const scope = box.closest("form") ?? box.parentElement ?? box;
  const send = find(sel.replySubmit, scope);
  await sendReply(box, send && isEnabled(send) ? send : null, ctx);
  return replyShows(ours, ctx);
}
