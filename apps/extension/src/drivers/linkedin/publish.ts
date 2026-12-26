/* LinkedIn post (text, one photo, several photos, a video) as the linked Company Page or the person's own profile, then
   its link; and "check" (is there a post with this text among the account's newest?).
   A Page's post is written from the Page's admin view, which posts as that Page; a profile's from the home page.
   Self-checks, each before the button: the post window names exactly this account → it isn't set to a limited group →
   it holds no old draft → the photos or the video show in it → the text in it is the approved text, word for word (its
   hashtag suggestions can swallow words) → Post once. Then LinkedIn's "View post" link, else the newest posts of the
   account are looked through for the text. Anything that isn't as expected before the button stops with nothing posted;
   after the button the answer is "maybe posted" and ContentBee looks before a person may try again. */
import { BRAND } from "@contentbee/shared/brand";
import type { JobBody } from "@contentbee/shared/rules/browser-protocol";
import { click, clickTrusted, deepAll, DriverError, isEnabled, pickerHook, prefixOf, setFiles, sleep, typeCaption, visible, waitFor, type DriverCtx, type StepResult } from "../common";
import { squash } from "../comments-common";
import { controls, drawn, idTime, linkedinPage, lower, pictureName, postCards, same, showsName, urnIn, urnNumber, type Account } from "./page";
import type { LinkedInSelectors } from "./selectors";
import { isProfile, postListUrls, postUrl } from "./urls";

export const DRIVER_VERSION = "linkedin.publish@1";

type Publish = Extract<JobBody, { kind: "publish" }>;
/** `since`: only posts made after it count (milliseconds). `i`: which list page; `look`: how often it was looked at. */
type Lookup = { mode: "post" | "check"; since: number | null; i: number; look: number };

/* ---------- the post window ---------- */

type Composer = { dialog: HTMLElement; box: HTMLElement };

const labelsOf = (el: HTMLElement) => ["aria-label", "aria-placeholder", "data-placeholder", "placeholder", "title"].map((a) => el.getAttribute(a) ?? "").join(" ");

/** The open post window: a dialog with a text box that isn't a comment's, a message's or a search box. */
function composer(sel: LinkedInSelectors): Composer | null {
  for (const dialog of deepAll(sel.dialog).reverse()) {
    if (!visible(dialog)) continue;
    const box = deepAll(sel.box, dialog).find((b) => visible(b) && !sel.otherBox.test(labelsOf(b)));
    if (box) return { dialog, box };
  }
  return null;
}

/** Waits for the post window: the address asks LinkedIn to open it; when it doesn't, "Start a post" is pressed (or
 *  "Create" and then "Start a post" on a Page's admin view), at most twice each. */
async function openComposer(sel: LinkedInSelectors, ctx: DriverCtx): Promise<Composer> {
  let last = Date.now();
  let starts = 0;
  let creates = 0;
  return waitFor(
    () => {
      const c = composer(sel);
      if (c) return c;
      if (Date.now() - last < Math.max(800, 5_000 * ctx.scale)) return null;
      const outside = (el: HTMLElement) => !el.closest(sel.dialog);
      const start = controls(sel.startPost).find((b) => outside(b) && isEnabled(b)) ?? (creates ? controls(sel.createPost)[0] : undefined);
      if (start && starts < 2) {
        starts++;
        last = Date.now();
        click(start);
      } else if (!start && creates < 1) {
        const create = controls(sel.create).find((b) => outside(b) && isEnabled(b));
        if (!create) return null;
        creates++;
        last = Date.now();
        click(create);
      }
      return null;
    },
    "LinkedIn's post window",
    40_000,
    ctx,
  );
}

/** Stops unless the post window names exactly this account as the one posting. */
function checkActor(sel: LinkedInSelectors, c: Composer, account: Account): void {
  const pictures = [...c.dialog.querySelectorAll<HTMLImageElement>("img[alt]")].filter((i) => !c.box.contains(i)).map((i) => pictureName(sel, i.alt));
  if (showsName(c.dialog, account.name, c.box) || pictures.some((p) => same(p, account.name))) return;
  const other = pictures.find((p) => p && p.length <= 80);
  throw new DriverError("wrong_account", `LinkedIn would post as ${other ? other.slice(0, 60) : "someone else"} instead of ${account.name.slice(0, 60)}, so nothing was posted.`);
}

/** Stops when the button with the account's name says that only a limited group will see the post. */
function checkAudience(sel: LinkedInSelectors, c: Composer, account: Account, ctx: DriverCtx): void {
  const buttons = [...c.dialog.querySelectorAll<HTMLElement>('button, [role="button"]')].filter((b) => !b.contains(c.box) && visible(b));
  const words = buttons
    .filter((b) => showsName(b, account.name) || sel.audienceButton.test(squash(b.innerText)) || sel.audienceButton.test(squash(b.getAttribute("aria-label"))))
    // the name itself may hold one of the words ("The Runners Group")
    .map((b) => `${lower(b.innerText)} ${lower(b.getAttribute("aria-label"))}`.replaceAll(lower(account.name), " "))
    .join(" ");
  if (sel.audiencePublic.test(words)) return;
  if (sel.audienceLimited.test(words)) throw new DriverError("limited_audience", "LinkedIn is set to show this post to a limited group only, so nothing was posted.");
  ctx.progress("audience_unknown");
}

/** A photo or a video in the post window: a big picture, a video, or a control only a post with media has. */
function mediaIn(sel: LinkedInSelectors, c: Composer): number {
  const outside = (el: Element) => !c.box.contains(el);
  const big = [...c.dialog.querySelectorAll<HTMLElement>("img, video, canvas")].filter((el) => outside(el) && drawn(el, 80));
  if (big.length) return big.length;
  return [...c.dialog.querySelectorAll<HTMLElement>('button, [role="button"]')].some((b) => outside(b) && visible(b) && (sel.mediaControl.test(squash(b.getAttribute("aria-label"))) || sel.mediaControl.test(squash(b.textContent)))) ? 1 : 0;
}

/* ---------- the text ---------- */

/** Text as compared: one kind of space, no invisible characters. */
const plain = (s: string) => s.normalize("NFC").replace(/[\u200B-\u200F\u2060\uFEFF]|\uFE0E|\uFE0F/g, "").replace(/\s+/g, " ").trim();
const noEmoji = (s: string) => plain(s.replace(/\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|[\u{1F3FB}-\u{1F3FF}]/gu, ""));

/** Whether a text box holds exactly this text (or ends with it, when LinkedIn started the box with a name), word for
 *  word; emoji don't count when LinkedIn draws them as pictures. */
export function holdsText(have: string, want: string, atEnd = false): boolean {
  const is = (h: string, w: string) => (atEnd ? h.endsWith(w) : h === w);
  return is(plain(have), plain(want)) || (!!noEmoji(want) && is(noEmoji(have), noEmoji(want)));
}

/** What the text box holds, line by line (an emoji drawn as a picture counts by its name). */
export function editorText(box: HTMLElement): string {
  let out = "";
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) out += n.textContent ?? "";
    else if (n instanceof HTMLElement) {
      if (n.tagName === "BR") out += "\n";
      else if (n.tagName === "IMG") out += n.getAttribute("alt") ?? "";
      else {
        const block = /^(?:P|DIV|LI|UL|OL|H\d)$/.test(n.tagName);
        if (block && out && !out.endsWith("\n")) out += "\n";
        n.childNodes.forEach(walk);
        if (block) out += "\n";
      }
    }
  };
  box.childNodes.forEach(walk);
  return out;
}

/** The text as it is typed: a space after a line that ends in a hashtag or a mention, or Enter would pick the first
 *  suggestion under the text instead of starting a new line. */
export const typedText = (caption: string) =>
  caption
    .replace(/\r\n?/g, "\n")
    .trimEnd()
    .split("\n")
    .map((l) => (/[#@][\p{L}\p{M}\p{N}_-]+$/u.test(l) ? `${l} ` : l))
    .join("\n");

/** Stops unless the post window holds the approved text, word for word. */
function checkText(c: Composer, caption: string, when: string): void {
  const have = editorText(c.box);
  if (holdsText(have, caption)) return;
  throw new DriverError("ui_changed", `LinkedIn's text box holds something else than the approved text ${when} (${plain(have).length} of ${plain(caption).length} characters), so nothing was posted.`);
}

const suggestionsOpen = (sel: LinkedInSelectors, c: Composer) => deepAll(sel.suggestions, c.dialog).some((l) => !l.contains(c.box) && drawn(l) && !!squash(l.textContent));

/* ---------- photos and video ---------- */

async function attach(sel: LinkedInSelectors, c: Composer, body: Publish, ctx: DriverCtx): Promise<Composer> {
  const files = await ctx.files();
  const before = new Set<Element>(deepAll(sel.fileInput));
  const video = body.media.some((m) => m.kind === "video");
  const takes = (i: HTMLInputElement) => !i.accept || (video ? sel.acceptsVideo : sel.acceptsImage).test(i.accept);
  const add = controls(sel.addMedia, c.dialog)[0];
  if (!add) throw new DriverError("ui_changed", "LinkedIn's post window has no “Add media” button, so nothing was posted.");
  // LinkedIn may open the computer's file window at once: the hook stops it and catches the file input instead
  const hook = pickerHook();
  try {
    if (!(await hook.arm())) throw new DriverError("ui_changed", `LinkedIn's page didn't let ${BRAND.name} add the file, so nothing was posted.`);
    await ctx.pace();
    click(add);
    let asked = 0;
    const from = Date.now();
    const input = await waitFor(
      () => {
        if (hook.caught()) return "hook" as const;
        const there = deepAll<HTMLInputElement>(sel.fileInput).find((i) => (!before.has(i) || !!i.closest(sel.dialog)) && takes(i));
        if (there) return there;
        const upload = controls(sel.uploadFromComputer).find((b) => !!b.closest(sel.dialog));
        if (upload && !asked && Date.now() - from > 1_000 * ctx.scale) {
          asked = 1;
          click(upload);
        }
        return null;
      },
      "the photo and video picker",
      20_000,
      ctx,
    );
    ctx.progress(input === "hook" ? "picker_caught" : "picker_found");
    const multiple = input === "hook" ? hook.caught()?.multiple !== false : input.multiple;
    if (files.length > 1 && !multiple) throw new DriverError("ui_changed", "LinkedIn's picker takes one file only here, so nothing was posted.");
    if (input === "hook") {
      const g = await hook.give(files);
      if (!g.caught || g.count !== files.length) throw new DriverError("upload_failed", `LinkedIn's picker took ${g.count} of ${files.length} files, so nothing was posted.`);
    } else setFiles(input, files);
    ctx.progress("uploading");
  } finally {
    hook.disarm(500);
  }
  // LinkedIn shows the files in an editor first: Next (or Done), until they are in the post window
  let pressed = 0;
  let at = 0;
  const done = await waitFor(
    () => {
      const said = deepAll(`${sel.dialog}, ${sel.notice}`).filter((d) => drawn(d)).map((d) => squash(d.innerText)).find((t) => sel.mediaError.test(t));
      if (said) throw new DriverError("media_unsupported", `LinkedIn didn't take the file: “${(sel.mediaError.exec(said)?.[0] ?? "").slice(0, 60)}”. Nothing was posted.`);
      const now = composer(sel);
      if (now && mediaIn(sel, now)) return now;
      const next = controls(sel.next).find((b) => !!b.closest(sel.dialog) && isEnabled(b));
      if (next && pressed < 4 && Date.now() - at > Math.max(700, 2_000 * ctx.scale)) {
        pressed++;
        at = Date.now();
        click(next);
      }
      return null;
    },
    video ? "the video in LinkedIn's post window" : "the photos in LinkedIn's post window",
    video ? 240_000 : 120_000,
    ctx,
  );
  ctx.progress(`media_shown:${mediaIn(sel, done)}`);
  return done;
}

/* ---------- the post ---------- */

/** "View post" links on the page now (LinkedIn's notice after posting has one). */
const viewLinks = (sel: LinkedInSelectors) => deepAll<HTMLAnchorElement>("a[href]").filter((a) => sel.viewPost.test(squash(a.textContent)) || sel.viewPost.test(squash(a.getAttribute("aria-label"))));

export async function publish(body: Publish, ctx: DriverCtx): Promise<StepResult> {
  const sel = linkedinPage();
  const page = !isProfile(body.account.id);
  ctx.progress("page_open");
  if (page) {
    // someone who doesn't manage the Page is sent to its public page
    await waitFor(() => sel.adminHref.test(location.pathname), "the Page's admin view", 15_000, ctx).catch(() => {
      throw new DriverError("account_not_found", `LinkedIn didn't open the admin view of ${body.account.name.slice(0, 60)}: the person logged in to this browser may not manage it any more. Nothing was posted.`);
    });
  }
  let c = await openComposer(sel, ctx);
  ctx.progress("composer_found");
  await ctx.pace();
  checkActor(sel, c, body.account);
  ctx.progress("account_ok");
  checkAudience(sel, c, body.account, ctx);
  // an old draft: its text is cleared; its photos can't be told from ours, so they stop the post
  if (mediaIn(sel, c)) throw new DriverError("ui_changed", "LinkedIn's post window already had a photo or video in it (an unfinished draft), so nothing was posted. Open LinkedIn, finish or discard that draft, then try again.");
  if (plain(editorText(c.box))) {
    c.box.focus();
    document.execCommand("selectAll");
    document.execCommand("delete");
    await sleep(300);
    if (plain(editorText(c.box))) throw new DriverError("ui_changed", "LinkedIn's post window already had other text in it (an unfinished draft), so nothing was posted. Open LinkedIn, finish or discard that draft, then try again.");
    ctx.progress("draft_cleared");
  }

  if (body.media.length) c = await attach(sel, c, body, ctx);

  if (body.caption.trim()) {
    if (await clickTrusted(c.box, ctx)) ctx.progress("caption_focus_trusted");
    const how = await typeCaption(c.box, typedText(body.caption), ctx);
    ctx.progress(`caption_${how}`);
    await sleep(Math.max(300, 1_200 * ctx.scale));
    // suggestions still open: a click on the window's own heading closes them (never Escape: it closes the window)
    if (suggestionsOpen(sel, c)) {
      click(c.dialog.querySelector<HTMLElement>('h1, h2, [role="heading"]') ?? c.dialog);
      await waitFor(() => !suggestionsOpen(sel, c), "the suggestions to close", 4_000, ctx).catch(() => {
        throw new DriverError("ui_changed", "LinkedIn's hashtag suggestions didn't close, so nothing was posted.");
      });
      ctx.progress("suggestions_closed");
    }
    checkText(c, body.caption, "after typing");
    ctx.progress("caption_typed");
  }

  const button = await waitFor(
    () => {
      const b = controls(sel.post, c.dialog).find((x) => !c.box.contains(x));
      return b && isEnabled(b) ? b : null;
    },
    "the Post button",
    60_000,
    ctx,
  );
  await ctx.pace();
  // the last look, right before the press
  checkActor(sel, c, body.account);
  checkText(c, body.caption, "right before posting");
  if (suggestionsOpen(sel, c)) throw new DriverError("ui_changed", "LinkedIn's hashtag suggestions opened right before posting, so nothing was posted.");
  if (body.media.length && !mediaIn(sel, c)) throw new DriverError("ui_changed", "The photos weren't in LinkedIn's post window right before posting, so nothing was posted.");

  const old = new Set<Element>(viewLinks(sel));
  const lookup: Lookup = { mode: "post", since: Date.now() - 60 * 60_000, i: 0, look: 1 };
  const list = { url: postListUrls(body.account)[0], action: "latest", data: lookup };
  ctx.submitted();
  ctx.progress("submitted");
  ctx.onLeave(list);
  if (await clickTrusted(button, ctx)) ctx.progress("post_trusted");
  else {
    c.box.blur();
    await sleep(300);
    click(button);
    ctx.progress("post_dom");
  }

  // LinkedIn's own "View post" link; without one, its words "Post successful", or the window that closed
  const video = body.media.some((m) => m.kind === "video");
  let closedAt = 0;
  const end = await waitFor(
    () => {
      const link = viewLinks(sel).find((a) => !old.has(a) && urnIn(sel, a.getAttribute("href")));
      if (link) return { urn: urnIn(sel, link.getAttribute("href")) };
      const notices = deepAll(sel.notice).filter((n) => drawn(n)).map((n) => squash(n.innerText));
      const open = composer(sel);
      const refused = [...notices, ...(open ? [squash([...open.dialog.querySelectorAll<HTMLElement>(sel.notice)].map((n) => n.innerText).join(" "))] : [])].find((t) => sel.postFailed.test(t));
      if (refused) throw new DriverError("upload_failed", "LinkedIn said the post couldn't be shared.", "after_submit");
      if (open) return null;
      if (!closedAt) closedAt = Date.now();
      const quiet = Date.now() - closedAt;
      const busy = notices.some((t) => sel.uploading.test(t)) || deepAll('[role="progressbar"]').some((p) => drawn(p));
      // give the link a moment after the words; leaving during an upload would stop it
      if (notices.some((t) => sel.posted.test(t)) && quiet > 4_000 * ctx.scale) return { urn: "" };
      return !busy && quiet > (body.media.length ? 30_000 : 12_000) * ctx.scale ? { urn: "" } : null;
    },
    "“Post successful”",
    video ? 330_000 : 150_000,
    ctx,
  );
  ctx.progress("posted");
  if (end.urn) return { done: { found: true, url: postUrl(end.urn), postId: end.urn } };
  await sleep(500);
  return { next: list };
}

/** On a list of the account's own newest posts: the one that starts like the approved text. */
export async function latest(body: Publish, ctx: DriverCtx, data: Lookup): Promise<StepResult> {
  const sel = linkedinPage();
  const want = lower(prefixOf(body.caption, 60));
  const since = data.since ?? (body.since ? Date.parse(body.since) - 10 * 60_000 : null);
  const match = () => {
    if (!want) return null;
    const hits = postCards(sel).filter((c) => {
      const at = idTime(urnNumber(c.urn));
      return (since === null || at === null || at >= since) && lower(c.el.innerText ?? c.el.textContent).includes(want);
    });
    // the newest one when an earlier post starts the same way
    return hits.sort((a, b) => (idTime(urnNumber(b.urn)) ?? 0) - (idTime(urnNumber(a.urn)) ?? 0))[0] ?? null;
  };
  await waitFor(() => match() || postCards(sel).length > 0 || sel.emptyList.test(squash(document.querySelector<HTMLElement>('main, [role="main"]')?.innerText).slice(0, 2_000)), "your newest posts", 20_000, ctx).catch(() => false);
  let hit = match();
  for (let k = 0; !hit && k < 3 && postCards(sel).length; k++) {
    window.scrollBy({ top: Math.round(innerHeight * 0.8), behavior: "smooth" });
    await ctx.pace();
    await sleep(300);
    hit = match();
  }
  ctx.progress(hit ? "post_found" : `post_not_found_${data.i + 1}_${data.look}`);
  if (hit) return { done: { found: true, url: postUrl(hit.urn), postId: hit.urn } };
  const lists = postListUrls(body.account);
  if (data.i + 1 < lists.length) return { next: { url: lists[data.i + 1], action: "latest", data: { ...data, i: data.i + 1 } } };
  // a new post can take a moment to be listed
  if (data.mode === "post" && data.look < 2) {
    await sleep(8_000 * ctx.scale);
    return { next: { url: lists[0], action: "latest", data: { ...data, i: 0, look: data.look + 1 } } };
  }
  if (data.mode === "check") return { done: { found: false } };
  throw new DriverError("ui_changed", "The post was shared, but its link couldn't be found among the newest posts.", "after_submit");
}
