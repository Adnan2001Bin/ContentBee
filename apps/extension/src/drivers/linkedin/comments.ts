/* (R4 on LinkedIn) The comments on the account's OWN posts (read only) and an approved reply to one of them.
   Read: the post page's comments as it shows them (no clicks, no "Load more comments"); each comment's number, the
   commenter's display name and its words. The account's own comments are never kept; its reply under a comment marks
   that one as answered.
   Reply: the person logged in may manage the Page and comments as themselves unless they choose the Page, so the reply
   is typed only when the page names the linked account as the one commenting. When it names someone else, the post's own
   "who comments" button is used once to choose the linked account; when that can't be confirmed, nothing is typed.
   Then "Reply" on that comment → its own reply box → the approved text → the box's own button (never Enter: it starts a
   new line there) → the reply must show. Selectors: selectors.ts (UNVERIFIED until the live test). */
import { click, clickTrusted, deepAll, DriverError, isEnabled, prefixOf, sleep, uiLang, visible, waitFor, type DriverCtx, type StepResult } from "../common";
import { boxText, guardIdentity, keepComment, nextOrDone, replyShows, sameComment, sendReply, squash, typeReply, type CommentOut, type CommentsData, type Identity, type PostReplyBody, type ReadCommentsBody } from "../comments-common";
import { checkStop } from "../trend-common";
import { postRoot } from "./metrics";
import { editorText, holdsText } from "./publish";
import { checkGone, controls, drawn, idTime, linksTo, lower, pictureName, same, showsName, type Account } from "./page";
import { LINKEDIN, type LinkedInSelectors } from "./selectors";
import { isProfile } from "./urls";
import { BRAND } from "@contentbee/shared/brand";

export const DRIVER_VERSION = "linkedin.comments@3";

/** On a page full of other people's words, only the page's dialogs and headings count as stop signs (a comment that
 *  says "security check" never stops anything); a login page or the platform's check URL stops at once. */
function commentsPage(): LinkedInSelectors {
  const sel = LINKEDIN[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "LinkedIn is set to a language the extension can't read yet. Switch LinkedIn to English and try again.");
  if (sel.loginUrl.test(location.pathname) || document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", `You're not logged in to LinkedIn in this browser, so ${BRAND.name} stopped reading there. Log in, then press Resume in ${BRAND.name}.`);
  checkStop("LinkedIn");
  if (sel.blockedUrl.test(location.pathname)) throw new DriverError("checkpoint", `LinkedIn is asking for a security check, so ${BRAND.name} stopped reading there. Open LinkedIn, finish what it asks, then press Resume in ${BRAND.name}.`);
  return sel;
}

/* ---------- the comments the page shows ---------- */

/** `under`: the number of the comment a reply answers ("" for a comment of its own, or when the page doesn't show it). */
type Seen = CommentOut & { el: HTMLElement; reply: boolean; own: boolean; under: string };

const URN_ATTRIBUTES = ["data-id", "data-urn", "data-entity-urn", "id"];
function commentNumber(sel: LinkedInSelectors, el: HTMLElement): string {
  for (const a of URN_ATTRIBUTES) {
    let v = el.getAttribute(a) ?? "";
    try {
      v = decodeURIComponent(v);
    } catch {
      /* kept as it is */
    }
    const m = sel.commentUrn.exec(v);
    if (m) return m[1];
  }
  return "";
}

/** The comments and replies on the page, in page order, with who wrote them. */
function seen(sel: LinkedInSelectors, account: Account): Seen[] {
  const out: Seen[] = [];
  let last: Seen | null = null;
  const all = deepAll(sel.comment).filter((el) => !!commentNumber(sel, el));
  // one element per comment: the outermost with its number
  const els = all.filter((el) => !all.some((o) => o !== el && o.contains(el) && commentNumber(sel, o) === commentNumber(sel, el)));
  const ownerOf = (n: Element) => els.filter((e) => e.contains(n)).at(-1) ?? null;
  for (const el of els) {
    const mine = <T extends HTMLElement>(selector: string) => [...el.querySelectorAll<T>(selector)].filter((x) => ownerOf(x) === el);
    const link = mine<HTMLAnchorElement>(sel.personLink)[0] ?? null;
    const labels = mine<HTMLElement>("[aria-label]").map((x) => squash(x.getAttribute("aria-label")));
    const named = sel.nameInLabel.flatMap((re) => labels.map((t) => re.exec(t)?.[1])).find(Boolean);
    const first = link ? [link, ...link.querySelectorAll<HTMLElement>("*")].filter((x) => !x.childElementCount).map((x) => squash(x.textContent)).find((t) => t && !sel.commentNoise.test(t)) : undefined;
    const author = squash(named ?? first).slice(0, 60);
    if (!author) continue;
    // the comment's own words: not the name or headline (inside the link to the person), counts or buttons
    const words = mine(sel.commentText)
      .filter((x) => !x.closest(`${sel.personLink}, button, [role="button"], time, [contenteditable="true"]`) && !x.querySelector(sel.commentText))
      .map((x) => squash(x.innerText ?? x.textContent))
      .filter((t) => t && !same(t, author) && !sel.commentNoise.test(t));
    const text = [...new Set(words)].sort((a, b) => b.length - a.length)[0] ?? "";
    const number = commentNumber(sel, el);
    const at = idTime(number);
    const kept = keepComment({ id: number, author, text, at: at ? new Date(at).toISOString() : null, replied: false });
    if (!kept) continue;
    const parent = els.filter((e) => e !== el && e.contains(el)).at(-1) ?? null;
    const reply = !!parent || sel.replyMark.test(el.className);
    // its link leads to the account; LinkedIn may link by an id we don't know: then the same kind of account and name
    const href = link?.getAttribute("href") ?? "";
    const own = linksTo(account, href) || (same(author, account.name) && (!href || /\/in\//.test(href) === isProfile(account.id)));
    const above: Seen | null = !reply ? null : parent ? (out.find((o) => o.el === parent) ?? null) : last;
    // an answer to an answer belongs to the comment the thread began with
    const top = above?.under ? (out.find((o) => o.id === above.under) ?? above) : above;
    const item: Seen = { ...kept, el, reply, own, under: top?.id ?? "" };
    if (own && top) top.replied = true;
    if (!reply) last = item;
    out.push(item);
  }
  return out;
}

async function openPost(sel: LinkedInSelectors, url: string, ctx: DriverCtx): Promise<void> {
  await waitFor(
    () => {
      checkGone(sel);
      return postRoot(sel, url);
    },
    "the post",
    20_000,
    ctx,
  );
}

export async function comments(body: ReadCommentsBody, ctx: DriverCtx, data?: CommentsData): Promise<StepResult> {
  const sel = commentsPage();
  const i = data?.i ?? 0;
  const url = body.posts[i]?.url ?? location.href;
  let list: CommentOut[] = [];
  let gone = false;
  try {
    await openPost(sel, url, ctx);
  } catch (err) {
    // a deleted post has no comments to read; anything else stops the read
    if ((err as { code?: string }).code !== "post_gone") throw err;
    gone = true;
  }
  if (!gone) {
    await ctx.pace();
    // the comments are drawn after the post
    await waitFor(() => seen(sel, body.account).length > 0, "comments", 4_000, ctx).catch(() => false);
    checkStop("LinkedIn");
    list = seen(sel, body.account)
      .filter((c) => !c.reply && !c.own)
      .map(({ id, author, text, at, replied }) => ({ id, author, text, ...(at ? { at } : {}), replied }));
  }
  ctx.progress(gone ? `comments_gone_${i + 1}` : `comments_${i + 1}`);
  return nextOrDone(body, data, url, list, "comments");
}

/* ---------- who a reply would go out as ---------- */

/** The part of the page that belongs to a comment box: its form and the picture next to it, never someone's comment. */
function formOf(sel: LinkedInSelectors, box: HTMLElement): HTMLElement {
  let best = box.closest<HTMLElement>("form") ?? box.parentElement ?? box;
  for (let k = 0, up: HTMLElement | null = best; k < 6 && up; k++, up = up.parentElement) {
    if (up.matches(sel.comment) || up.querySelector(sel.comment)) break;
    best = up;
    if (up.querySelector("img")) break;
  }
  return best;
}
/** LinkedIn's id of a picture (the same picture in another size has the same id). */
const pictureId = (src: string | null | undefined) => /\/dms\/image\/(?:v\d+\/)?([\w-]{8,})\//.exec(src ?? "")?.[1] ?? "";
/** The linked account's own picture: on a link to it that isn't in a comment (our own post's header). */
const ownPictures = (sel: LinkedInSelectors, account: Account) =>
  new Set([...document.querySelectorAll<HTMLImageElement>("a[href] img[src]")].filter((i) => !i.closest(sel.comment) && linksTo(account, i.closest("a")?.getAttribute("href"))).map((i) => pictureId(i.src)).filter(Boolean));
const isCommentBox = (sel: LinkedInSelectors, b: HTMLElement) => sel.replyBoxLabel.test(["aria-label", "aria-placeholder", "data-placeholder", "placeholder"].map((a) => b.getAttribute(a) ?? "").join(" "));
/** The comment and reply boxes the page shows. */
const boxes = (sel: LinkedInSelectors) => deepAll<HTMLElement>(sel.box).filter((b) => visible(b) && isCommentBox(sel, b));
/** The part of the page the reply is about: the whole page, or on a list of several posts (the Page's admin list) the
 *  one post that holds the comment, so another post's box, switch or picture never counts. */
let area: Element | null = null;
const inArea = (el: Element) => !area || area.contains(el);
const switchers = (sel: LinkedInSelectors) => deepAll('button[aria-label], [role="button"][aria-label]').filter((b) => visible(b) && sel.identitySwitch.aria!.test(squash(b.getAttribute("aria-label"))) && !b.closest(sel.dialog));
const switcher = (sel: LinkedInSelectors) => switchers(sel).find(inArea) ?? null;
/** The post around a comment: the nearest part of the page with its own comment box or "who comments" button. */
function postAround(sel: LinkedInSelectors, comment: HTMLElement): Element | null {
  const own = [...switchers(sel), ...boxes(sel).filter((b) => !b.closest(sel.comment))];
  for (let up = comment.parentElement; up && up !== document.body; up = up.parentElement) if (own.some((x) => up.contains(x))) return up;
  return null;
}
/** Words a picture or box gives that are no one's name ("View image" of a post's photo). */
const NOT_A_NAME = /^(?:image|photo|picture|video|graphic|logo|gif)?$/i;

/** The names the page gives for the one commenting: the picture next to a comment box and on the "who comments"
 *  button (never a picture in someone's comment). */
function actingAs(sel: LinkedInSelectors, account: Account, only?: HTMLElement): Identity {
  const own = only ? [only] : boxes(sel).filter((b) => !b.closest(sel.comment) && inArea(b));
  const places = [...own.map((b) => formOf(sel, b)), ...(only ? [] : [switcher(sel)])].filter((x): x is HTMLElement => !!x);
  const names = new Set<string>();
  const pictures = ownPictures(sel, account);
  // LinkedIn's own hint in the box: "Comment as SpreadBloom Test…"
  for (const b of own) {
    const hint = /\b(?:comment|reply)(?:ing)? as\s+(.+?)\s*(?:…|\.\.\.)?$/i.exec(squash(b.getAttribute("aria-placeholder") || b.getAttribute("data-placeholder") || b.getAttribute("placeholder")))?.[1];
    if (hint && hint.length <= 80) names.add(hint);
  }
  for (const img of places.flatMap((p) => [...p.querySelectorAll<HTMLImageElement>("img")])) {
    // the linked account's own picture counts as it, whatever its name says: LinkedIn's admin list (2026-12) shows the
    // Page's logo next to a reply box named after the commenter
    if (pictures.has(pictureId(img.src))) {
      names.add(account.name);
      continue;
    }
    const n = pictureName(sel, img.getAttribute("alt"));
    if (n && n.length <= 80 && !NOT_A_NAME.test(n)) names.add(n);
  }
  const list = [...names];
  const mine = (n: string) => same(n, account.name);
  return { names: list, match: list.some(mine), other: list.find((n) => !mine(n)) ?? null };
}

/** The person logged in is this profile: LinkedIn's own menu or side list links to it. */
const loggedInAs = (account: Account) => [...document.querySelectorAll<HTMLAnchorElement>('nav a[href*="/in/"], header a[href*="/in/"], aside a[href*="/in/"]')].some((a) => linksTo(account, a.getAttribute("href")));

/** Chooses the linked account with the post's own "who comments" button (once), then checks it took. */
async function chooseIdentity(sel: LinkedInSelectors, account: Account, ctx: DriverCtx): Promise<void> {
  const button = switcher(sel);
  if (!button) return;
  click(button);
  const option = await waitFor(
    () => {
      const near = deepAll(`${sel.dialog}, [role="menu"], [role="listbox"], [role="radiogroup"]`).filter((d) => drawn(d));
      return near.flatMap((d) => [...d.querySelectorAll<HTMLElement>(sel.identityOption)]).find((o) => visible(o) && showsName(o, account.name));
    },
    `${account.name} in LinkedIn's list of who can comment`,
    8_000,
    ctx,
  ).catch(() => null);
  if (!option) return;
  await ctx.pace();
  click(option);
  await ctx.pace();
  const save = controls(sel.identitySave).find((b) => !!b.closest(sel.dialog) && isEnabled(b));
  if (save) click(save);
  await waitFor(() => actingAs(sel, account).match && !actingAs(sel, account).other, "the account that comments", 6_000, ctx).catch(() => false);
  ctx.progress("identity_chosen");
}

/** Stops unless the page names the linked account, and nobody else, as the one commenting. */
async function ensureIdentity(sel: LinkedInSelectors, account: Account, ctx: DriverCtx): Promise<void> {
  const good = () => {
    const who = actingAs(sel, account);
    // no picture and no way to choose: only the person themselves can comment here
    return who.match ? !who.other : isProfile(account.id) && !who.names.length && !switcher(sel) && loggedInAs(account);
  };
  if (!good()) await chooseIdentity(sel, account, ctx);
  if (good()) return;
  const word = isProfile(account.id) ? "profile" : "Page";
  guardIdentity(actingAs(sel, account), "LinkedIn", account, word);
  throw new DriverError("wrong_account", `${BRAND.name} couldn't be sure that LinkedIn would reply as your ${word} ${account.name.slice(0, 60)}, so nothing was typed.`);
}

/* ---------- the reply ---------- */

export async function reply(body: PostReplyBody, ctx: DriverCtx): Promise<StepResult> {
  const sel = commentsPage();
  area = null;
  await openPost(sel, body.url, ctx);
  await ctx.pace();
  const want = prefixOf(body.reply, 30).toLowerCase();
  const target = await waitFor(() => seen(sel, body.account).find((c) => !c.reply && !c.own && sameComment(c, body.comment)), "the comment to answer", 15_000, ctx);
  // our reply under THIS comment: another comment may have got the same words. One whose place the page doesn't show
  // counts too (a missing answer is better than the same one twice)
  const ours = () => seen(sel, body.account).some((c) => c.own && (!c.under || c.under === target.id) && lower(c.text).includes(want));
  ctx.progress("comment_found");
  // already answered with this reply (an earlier try that went through): never type it again
  if (ours()) return { done: { found: true, ...(body.mode === "post" ? { repeated: true } : {}) } };
  if (body.mode === "check") return { done: { found: false } };

  area = postAround(sel, target.el);
  await ensureIdentity(sel, body.account, ctx);
  ctx.progress("identity_ok");
  // the page may have drawn its comments again
  const now = seen(sel, body.account).find((c) => c.id === target.id) ?? target;
  const inner = seen(sel, body.account).filter((c) => c.reply).map((c) => c.el);
  const button = controls(sel.replyButton, now.el).find((b) => !inner.some((r) => r.contains(b)));
  if (!button) throw new DriverError("ui_changed", "The comment has no Reply button, so nothing was typed.");
  const oldBoxes = new Set<Element>(boxes(sel));
  const oldButtons = new Set<Element>(deepAll('button, [role="button"]'));
  if (!(await clickTrusted(button, ctx))) click(button);
  // this comment's own reply box: a new box that sits in the comment, or that LinkedIn started with the commenter's name
  const box = await waitFor(
    () =>
      boxes(sel).find((b) => {
        if (now.el.contains(b)) return true;
        if (oldBoxes.has(b)) return false;
        const others = seen(sel, body.account).filter((c) => !c.reply && c.id !== now.id).map((c) => c.el);
        return !others.some((o) => o.contains(b)) && lower(boxText(b)).includes(lower(target.author));
      }),
    "the comment's reply box",
    10_000,
    ctx,
  );
  const who = actingAs(sel, body.account, box);
  guardIdentity(who, "LinkedIn", body.account, isProfile(body.account.id) ? "profile" : "Page");
  // LinkedIn starts the reply with the commenter's name; anything else in the box is an old draft
  if (squash(editorText(box)) && !same(editorText(box).replace(/^\s*@/, ""), target.author)) {
    box.focus();
    document.execCommand("selectAll");
    document.execCommand("delete");
    await sleep(300);
    if (squash(editorText(box))) throw new DriverError("ui_changed", "LinkedIn's reply box already had other text in it, so nothing was typed.");
    ctx.progress("draft_cleared");
  }
  // a space between the name and the approved text
  const start = editorText(box).replace(/\n+$/, "");
  const how = await typeReply(box, `${start && !/\s$/.test(start) ? " " : ""}${body.reply}`, ctx);
  if (!holdsText(editorText(box), body.reply, true)) throw new DriverError("ui_changed", "LinkedIn's reply box holds something else than the approved reply, so nothing was sent.");
  ctx.progress(how === "trusted" ? "reply_trusted" : "reply_typed");
  const submit = await waitFor(
    () => {
      let up: HTMLElement | null = box.parentElement;
      for (let k = 0; k < 7 && up; k++, up = up.parentElement) {
        const b = controls(sel.replySubmit, up).find((x) => !oldButtons.has(x) && !x.contains(box) && isEnabled(x));
        if (b) return b;
      }
      return null;
    },
    "the button that sends the reply",
    8_000,
    ctx,
  );
  await sendReply(box, submit, ctx);
  return replyShows(ours, ctx);
}
