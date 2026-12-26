/* (R4) Facebook: the comments on the Page's OWN posts (read only) and an approved reply to one of them.
   Read: the post page's comments as it shows them (no clicks, no "View more comments"); each comment's id (Facebook's
   comment_id from its time link), the commenter's display name and its words. A reply by the Page under a comment marks
   it as answered. A check, a login page or a block stops the read (and reading on Facebook until Resume).
   Reply (fix round 1): checked on the post page, typed in Meta Business Suite's inbox as the Page (never as the
   person's profile); see `reply` and `replyInbox`. Selectors: selectors.ts. */
import { click, clickTrusted, DriverError, uiLang, findAll, isEnabled, pageText, prefixOf, visible, waitFor, type DriverCtx, type StepResult } from "../common";
import { boxText, guardIdentity, identityOf, keepComment, nextOrDone, sameComment, sameName, sendReply, squash, typeReply, type CommentOut, type CommentsData, type PostReplyBody, type ReadCommentsBody } from "../comments-common";
import { checkStop } from "../trend-common";
import { checkGone, postRoot } from "./metrics";
import { FACEBOOK, type FacebookSelectors } from "./selectors";
import { commentsInboxUrl } from "./urls";
import { BRAND } from "@contentbee/shared/brand";

export const DRIVER_VERSION = "facebook.comments@2";

/** On a page full of other people's words, only the page's dialogs and headings count as stop signs (a comment that
 *  says "security check" never stops anything); a login page or the platform's check URL stops at once. */
function commentsPage(): FacebookSelectors {
  const sel = FACEBOOK[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "Facebook is set to a language the extension can't read yet. Switch Facebook to English and try again.");
  checkStop("Facebook");
  if (sel.blockedUrl.test(location.pathname)) throw new DriverError("checkpoint", `Facebook is asking for a security check, so ${BRAND.name} stopped reading there. Open Facebook, finish what it asks, then press Resume in ${BRAND.name}.`);
  if (document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", `You're not logged in to Facebook in this browser, so ${BRAND.name} stopped reading there. Log in, then press Resume in ${BRAND.name}.`);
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

/** Step 1 on the post's own page (read only): the comment is still there, and a reply from the Page with this text
 *  isn't there yet (never twice). `check` ends here. A reply is never typed on the post page: there Facebook acts as
 *  the person's own profile (live 2026-12-23: "Comment as <person>"), so the reply goes through Business Suite's inbox,
 *  which acts as the Page (step 2). Without the Page's asset id it stops and asks to look for the Pages again. */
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
  await waitFor(() => seen(sel, body.account).find((c) => !c.reply && sameComment(c, body.comment)), "the comment to answer", 15_000, ctx);
  ctx.progress("comment_found");
  // already answered with this reply (an earlier try that went through): never type it again
  if (ours()) return { done: { found: true, ...(body.mode === "post" ? { repeated: true } : {}) } };
  if (body.mode === "check") return { done: { found: false } };
  // nothing is ever typed on the post page (it acts as the person's own profile, live 2026-12-23): the reply goes
  // through Business Suite as the Page. Without the Page's asset id: say who the post page would reply as when that is
  // someone else, else ask to look for the Pages again.
  if (!body.account.assetId) {
    guardIdentity(identityOf(sel.identity, body.account, sel.comment), "Facebook", body.account);
    throw new DriverError("account_not_found", `${BRAND.name} can only reply as your Page through Meta Business Suite, and it doesn't know the Page's Business Suite id yet, so nothing was typed. In ${BRAND.name}, open Accounts and look for your Pages again.`);
  }
  return { next: { url: commentsInboxUrl(body.account.assetId), action: "replyInbox" } };
}

/* ---------- step 2: Business Suite's inbox (Facebook comments), acting as the Page ---------- */

/** Rows of the comment list (and messages) hold other people's words: never read as "who we reply as". */
const PEOPLE = '[role="row"], [role="listitem"], [role="option"], [role="gridcell"], [role="article"]';

/** The Page's reply with this text somewhere outside the reply box, with the Page's name next to it. */
function pageReplyShows(want: string, account: PostReplyBody["account"], box: HTMLElement | null): boolean {
  if (!want) return false;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || (box && (box === el || box.contains(el))) || !squash(n.textContent).toLowerCase().includes(want)) continue;
    let up: HTMLElement | null = el;
    for (let k = 0; k < 6 && up; k++, up = up.parentElement) {
      const t = squash(up.innerText ?? up.textContent).toLowerCase();
      if ((account.name && t.includes(account.name.toLowerCase())) || (account.handle && t.includes(account.handle.toLowerCase()))) return true;
    }
  }
  return false;
}

/** The composer's send button: the nearest one around the box. */
function sendNear(sel: FacebookSelectors, box: HTMLElement): HTMLElement | null {
  let up: HTMLElement | null = box.parentElement;
  for (let k = 0; k < 6 && up; k++, up = up.parentElement) {
    const b = findAll(sel.inboxSend, up).find((x) => !x.contains(box) && isEnabled(x));
    if (b) return b;
  }
  return null;
}

export async function replyInbox(body: PostReplyBody, ctx: DriverCtx): Promise<StepResult> {
  const sel = commentsPage();
  const asset = new URL(location.href).searchParams.get("asset_id");
  // ContentBee must be sure this inbox acts as the Page: the address must still name the Page's own asset id
  if (!body.account.assetId || !asset) throw new DriverError("ui_changed", `${BRAND.name} couldn't confirm that Meta Business Suite opened your Page (its address lost the Page's id), so nothing was typed.`);
  if (asset !== body.account.assetId) throw new DriverError("wrong_account", "Meta Business Suite opened another Page than yours, so nothing was typed.");
  // only the Facebook comments view: anything else (Messenger, all messages) is never read
  if (!sel.inboxPath.test(location.pathname)) throw new DriverError("ui_changed", `Meta Business Suite didn't open the Facebook comments inbox, so nothing was typed. [path ${location.pathname.split("/").slice(1, 4).join("/").slice(0, 40)}]`);
  // the Page must be the one Business Suite shows
  await waitFor(() => pageText().toLowerCase().includes(body.account.name.toLowerCase()), `your Page ${body.account.name} in Business Suite`, 20_000, ctx);
  const start = prefixOf(body.comment.start, 25).toLowerCase();
  const author = body.comment.author.toLowerCase();
  const row = await waitFor(
    () => {
      const hits = [...document.querySelectorAll<HTMLElement>(sel.inboxItem)].filter((el) => visible(el)).filter((el) => {
        const t = squash(el.innerText ?? el.textContent).toLowerCase();
        return t.includes(author) && !!start && t.includes(start);
      });
      return hits.sort((a, b) => squash(a.textContent).length - squash(b.textContent).length)[0];
    },
    "the comment in Business Suite's Facebook comments",
    20_000,
    ctx,
  );
  ctx.progress("inbox_comment");
  if (!(await clickTrusted(row, ctx))) click(row);
  await ctx.pace();
  if (!sel.inboxPath.test(location.pathname)) throw new DriverError("ui_changed", "Meta Business Suite left the Facebook comments inbox, so nothing was typed.");
  const box = await waitFor(
    () =>
      [...document.querySelectorAll<HTMLElement>(sel.inboxBox)]
        .filter((b) => visible(b) && !b.closest(PEOPLE))
        .find((b) => sel.inboxBoxLabel.test(`${b.getAttribute("aria-label") ?? ""} ${b.getAttribute("placeholder") ?? ""} ${b.getAttribute("aria-placeholder") ?? ""} ${b.closest("form")?.getAttribute("aria-label") ?? ""}`)),
    "the reply box",
    15_000,
    ctx,
  );
  // who would this reply go out as? Never anyone but the Page
  guardIdentity(identityOf(sel.identity, body.account, PEOPLE), "Facebook", body.account);
  const want = prefixOf(body.reply, 30).toLowerCase();
  if (pageReplyShows(want, body.account, box)) return { done: { found: true, repeated: true } };
  const how = await typeReply(box, body.reply, ctx);
  ctx.progress(how === "trusted" ? "reply_trusted" : "reply_typed");
  await sendReply(box, sendNear(sel, box), ctx);
  // sent: the box empties and the Page's reply shows; text left in the box means Facebook didn't take it
  try {
    await waitFor(() => !(box.isConnected && boxText(box).toLowerCase().includes(want)) && pageReplyShows(want, body.account, box), "the reply after sending it", 15_000, ctx);
  } catch (err) {
    if (box.isConnected && boxText(box).toLowerCase().includes(want)) throw new DriverError("ui_changed", `The reply stayed in the reply box after sending it, so Facebook didn't take it. ${BRAND.name} will look before trying again.`, "after_submit");
    throw err;
  }
  ctx.progress("reply_seen");
  return { done: { found: true } };
}
