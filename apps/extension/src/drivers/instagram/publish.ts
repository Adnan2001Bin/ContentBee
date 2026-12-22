/* Instagram post (photo, carousel up to 10, Reel) through the web "New post" flow, then the post's link read from the
   profile; and "check" (is the newest post on the profile this caption?). Instagram shows no link after sharing, so
   the runner opens the profile next ("latest") and then each newest post ("verify") until the caption matches.
   Self-checks: right account → create dialog → files taken → caption shows → "has been shared" → URL read. */
import type { JobBody } from "@contentbee/shared/rules/browser-protocol";
import { onPlatform as isPlatformUrl } from "../../lib/hosts";
import { absUrl, click, DriverError, find, findAll, isEnabled, pageText, prefixOf, setFiles, sleep, textShows, typeCaption, clickTrusted, visible, waitFor, type DriverCtx, type StepResult } from "../common";
import { instagramPage, loggedInHandle, normHandle, postIdOf } from "./page";
import type { InstagramSelectors } from "./selectors";

export const DRIVER_VERSION = "instagram.publish@10";

type Publish = Extract<JobBody, { kind: "publish" }>;
type Lookup = { mode: "post" | "check"; candidates?: string[] };

const profileUrl = (handle: string) => `https://www.instagram.com/${normHandle(handle)}/`;

/** The file input of the "Create new post" dialog (hidden inputs count: the dialog's own visibility is checked). */
function createInput(sel: InstagramSelectors): HTMLInputElement | null {
  for (const d of document.querySelectorAll<HTMLElement>(sel.dialog)) {
    if (!visible(d)) continue;
    const i = d.querySelector<HTMLInputElement>(sel.createFileInput) ?? d.querySelector<HTMLInputElement>(sel.fileInput);
    if (i) return i;
  }
  return null;
}

/** The "Post" item of the create menu: a link or menu item whose words are exactly "Post" (not the New post button). */
function postItem(sel: InstagramSelectors, opener: HTMLElement, before: Set<Element>): HTMLElement | null {
  const ok = (el: HTMLElement) => el !== opener && !el.contains(opener) && !opener.contains(el);
  // Live 2026-12-22: in the 1256-wide job window the menu's "Post" link is already in the page (hidden) before the
  // click, so "appeared after the click" never matched. Prefer the visible "Post" that sits in the same small menu as
  // "Live video"; fall back to one that appeared after the click.
  const inMenu = (el: HTMLElement) => {
    let x: HTMLElement | null = el.parentElement;
    for (let i = 0; i < 6 && x; i++, x = x.parentElement) if (/(^|\n)\s*live video\s*(\n|$)/i.test(x.innerText ?? "")) return true;
    return false;
  };
  const all = findAll(sel.createMenuPost).filter(ok);
  return all.find((el) => visible(el) && inMenu(el)) ?? all.find((el) => !before.has(el)) ?? null;
}

/** The caption's length as Instagram's counter counts it (characters; a line break counts one). */
export const captionLength = (caption: string) => [...caption.replace(/\r\n?/g, "\n").trim()].length;

/** The counter matches: exactly, or close (a different count of emoji or line breaks), never 0. */
export const countMatches = (seen: number, want: number) => seen > 0 && Math.abs(seen - want) <= Math.max(2, Math.ceil(want * 0.03));

/** The number in the caption counter near the box ("123/2,200"), or null when there is none. */
function captionCount(sel: InstagramSelectors, box: HTMLElement): number | null {
  const root = box.closest<HTMLElement>(sel.dialog) ?? document.body;
  // The counter's number and "/2,200" may be separate text nodes or elements: read the textContent of small elements.
  for (const el of root.querySelectorAll<HTMLElement>("*")) {
    if (el.childElementCount > 3 || el.contains(box)) continue;
    const m = sel.captionCounter.exec((el.textContent ?? "").replace(/\s+/g, " ").trim());
    if (m) return Number(m[1].replace(/\D/g, ""));
  }
  return null;
}

/** Instagram's hashtag/mention suggestions under the caption: a visible list, or rows like "#tag 5,861,902 posts". */
function suggestionsOpen(sel: InstagramSelectors, box: HTMLElement): boolean {
  const root = box.closest<HTMLElement>(sel.dialog) ?? document.body;
  for (const el of root.querySelectorAll<HTMLElement>(sel.captionSuggest)) if (!el.contains(box) && visible(el)) return true;
  for (const el of root.querySelectorAll<HTMLElement>("a, div, span, li")) {
    if (el.childElementCount > 6 || el.contains(box) || !visible(el)) continue;
    if (sel.captionSuggestRow.test((el.textContent ?? "").replace(/\s+/g, " ").trim())) return true;
  }
  return false;
}

/** A spot in the create dialog that does nothing when clicked (its heading), to close the suggestions without keys. */
function neutralSpot(sel: InstagramSelectors, box: HTMLElement): HTMLElement {
  const root = box.closest<HTMLElement>(sel.dialog) ?? document.body;
  return root.querySelector<HTMLElement>('h1, h2, [role="heading"]') ?? root;
}

export async function publish(body: Publish, ctx: DriverCtx): Promise<StepResult> {
  const sel = instagramPage();
  ctx.progress("page_open");
  const me = await waitFor(() => loggedInHandle(sel), "your profile link", 20_000, ctx);
  if (normHandle(me.handle) !== normHandle(body.account.handle || body.account.id)) {
    throw new DriverError("wrong_account", `Instagram in this browser is logged in as @${me.handle}, not @${normHandle(body.account.handle || body.account.id)}. Switch accounts in Instagram, then try again.`);
  }

  // Live 2026-12-22: at the job window's size (about 1256x666) the sidebar has NO "New post" button; "Post", "Live
  // video" and "Ad" are already there as icon-only links (<a href="#" role="link"><svg aria-label="Post">). Clicking
  // that "Post" opens "Create new post" at once. Look for either layout.
  const sidebarPost = (): HTMLElement | null => {
    for (const svg of document.querySelectorAll<SVGElement>('svg[aria-label="Post"]')) {
      const link = svg.closest<HTMLElement>('a, [role="link"], [role="button"], button');
      if (!link || !visible(link) || link.closest('[role="dialog"], article')) continue;
      let x: HTMLElement | null = link.parentElement;
      for (let i = 0; i < 8 && x; i++, x = x.parentElement) if (x.querySelector('svg[aria-label="Live video"]')) return link;
    }
    return null;
  };
  const opener = await waitFor(() => {
    const direct = sidebarPost();
    if (direct) return { direct: true as const, el: direct };
    const icon = document.querySelector(sel.newPost);
    return icon ? { direct: false as const, el: icon.closest<HTMLElement>('a, [role="link"], [role="button"], button') ?? (icon as unknown as HTMLElement) } : null;
  }, "the New post button", 20_000, ctx);
  await ctx.pace();
  let direct: HTMLInputElement | null = null;
  if (opener.direct) {
    click(opener.el);
    direct = await waitFor(() => createInput(sel), "the create-post window (after the sidebar Post)", 20_000, ctx);
  }
  const btn = opener.el;
  // Only a "Post" link that appears after the click counts (the feed has other words "Post").
  const before = new Set<Element>(findAll(sel.createMenuPost));
  if (!direct) click(btn);
  // Live 2026-12-21: "New post" opens a small menu of links ("Post", "Live video", "Ad"); "Post" opens the dialog
  // "Create new post" with `form > input[type=file][multiple]`. The menu item is clicked once (again after 4 s if
  // nothing opened), never in a loop.
  // Live 2026-12-22: in the job window the "Post" item was on screen but one plain click on it opened nothing. So:
  // let the menu finish opening (1.2 s after it appears), click it; if nothing opened after 3 s, click its inner label;
  // then focus it and press Enter. Each try once, never in a loop.
  let seenAt = 0;
  let tries = 0;
  let lastAt = 0;
  const input = direct ?? await waitFor(() => {
    const found = createInput(sel);
    if (found) return found;
    const item = postItem(sel, btn, before);
    if (!item) return null;
    const now = Date.now();
    if (!seenAt) seenAt = now;
    if (now - seenAt < 1_200 || (tries > 0 && now - lastAt < 3_000) || tries >= 3) return null;
    lastAt = now;
    tries++;
    if (tries === 1) click(item);
    else if (tries === 2) click((item.querySelector("span, div") as HTMLElement | null) ?? item);
    else {
      item.focus();
      for (const type of ["keydown", "keypress", "keyup"]) item.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    }
    return null;
  }, "the create-post window", 20_000, ctx);
  ctx.progress("composer_found");

  const files = await ctx.files();
  await ctx.pace();
  setFiles(input, files);
  ctx.progress("uploading");

  // Crop → Edit → Caption: press Next until the caption box shows (an OK about Reels may come first).
  const box = await waitFor(() => {
    const ok = find(sel.reelsNoticeOk);
    if (ok) {
      click(ok);
      return null;
    }
    const caption = document.querySelector<HTMLElement>(sel.captionBox);
    if (caption) return caption;
    const next = find(sel.next);
    if (next && isEnabled(next) && !next.dataset.cbPressed) {
      next.dataset.cbPressed = "1";
      click(next);
      setTimeout(() => delete next.dataset.cbPressed, 800);
    }
    return null;
  }, "the caption step", 120_000, ctx);
  ctx.progress("upload_done");
  let typedCaption = body.caption;
  let how: Awaited<ReturnType<typeof typeCaption>> | undefined;
  // Close Instagram's hashtag suggestions: ONE typed space the first time (never Escape: a second Escape starts
  // closing the dialog), afterwards or without trusted typing a click on a neutral spot. Never types twice.
  const closeSuggestions = async (where: string) => {
    if (!suggestionsOpen(sel, box)) return;
    if (!typedCaption.endsWith(" ") && how === "trusted" && ctx.trustedType && (await ctx.trustedType(" "))) typedCaption = `${typedCaption} `;
    else click(neutralSpot(sel, box));
    const closed = await waitFor(() => (!suggestionsOpen(sel, box) ? true : null), "the hashtag suggestions to close", 3_000, ctx).catch(() => false);
    if (!closed) throw new DriverError("ui_changed", `Instagram's hashtag suggestions didn't close (step: ${where}), so nothing was posted.`);
    ctx.progress(`caption_suggestions_closed:${where}`);
    await sleep(800);
  };
  if (body.caption) {
    // Round 9: focus the box with a real click first (insertText goes to the focused element).
    if (await clickTrusted(box, ctx)) ctx.progress("caption_focus_trusted");
    // Live 2026-12-22: the caption box is a Lexical editor. DOM typing showed the text but the editor stayed empty
    // ("0/2,200") and Instagram shared without a caption. So: the browser's trusted input (debugger mode), then the
    // counter must show the caption's length, and the box its text.
    how = await typeCaption(box, body.caption, ctx);
    ctx.progress(`caption_${how}`);

    const counted = async (label: string) => {
      const want = captionLength(typedCaption);
      let seen: number | null = null;
      const ok = await waitFor(() => {
        seen = captionCount(sel, box);
        return seen !== null && countMatches(seen, want) && textShows(box, body.caption) ? true : null;
      }, label, 6_000, ctx).catch(() => false);
      if (seen !== null) ctx.progress(`caption_counted:${seen}`);
      if (!ok) throw new DriverError("ui_changed", seen === null ? "The caption didn't register (Instagram's caption counter wasn't found), so nothing was posted." : `The caption didn't register (Instagram counted ${seen} of ${want} characters), so nothing was posted.`);
    };
    await counted("the caption counter");
    // Live round 8: a caption ending in a hashtag leaves Instagram's hashtag suggestions open under the box, and Share
    // pressed then drops the caption. Close them with ONE typed space (never Escape: a second Escape starts closing
    // the dialog), or a click on a neutral spot when trusted typing isn't available.
    // Live round 10: the list can open late (after the first look), so wait a moment before looking.
    await sleep(1_500);
    await closeSuggestions("caption");
    await sleep(800);
    await counted("the caption counter (before Share)");
  }
  ctx.progress("caption_typed");

  const share = await waitFor(() => {
    const b = find(sel.share);
    return b && isEnabled(b) ? b : null;
  }, "the Share button", 20_000, ctx);
  await ctx.pace();
  // The last gate, right before the press: the caption is still in Instagram's editor (its counter) and no
  // suggestion list is open. Never Share with a counter of 0 or one that doesn't match.
  if (body.caption) {
    await closeSuggestions("before_share");
    const seen = captionCount(sel, box);
    ctx.progress(`caption_counted:${seen ?? "none"}`);
    if (suggestionsOpen(sel, box)) throw new DriverError("ui_changed", "Instagram's hashtag suggestions were still open right before Share, so nothing was posted.");
    if (seen === null || !countMatches(seen, captionLength(typedCaption))) throw new DriverError("ui_changed", `The caption didn't register right before Share (Instagram counted ${seen ?? "nothing"} of ${captionLength(typedCaption)} characters), so nothing was posted.`);
  }
  ctx.submitted();
  ctx.progress("submitted");
  // Live round 9: a synthetic click on Share left the caption editor focused, and Instagram shared without the
  // caption. A real click (debugger mode) moves the focus first, like a person; without it the box is blurred first.
  if (await clickTrusted(share, ctx)) ctx.progress("share_trusted");
  else {
    box.blur();
    await sleep(400);
    click(share);
    ctx.progress("share_dom");
  }
  await waitFor(() => {
    const t = pageText();
    if (sel.shareFailed.test(t)) throw new DriverError("upload_failed", "Instagram said the post couldn't be shared.", "after_submit");
    return sel.shared.test(t);
  }, "“has been shared”", body.media.some((m) => m.kind === "video") ? 300_000 : 120_000, ctx);
  ctx.progress("posted");
  await sleep(500);
  return { next: { url: profileUrl(body.account.handle || body.account.id), action: "latest", data: { mode: "post" } satisfies Lookup } };
}

/** On the profile: the newest few posts' links (pinned posts come first, so several are tried). */
export async function latest(body: Publish, ctx: DriverCtx, data: Lookup): Promise<StepResult> {
  const sel = instagramPage();
  const links = await waitFor(() => {
    const list = [...document.querySelectorAll<HTMLAnchorElement>(sel.gridLink)].map((a) => absUrl(a.getAttribute("href") ?? "")).filter((u) => isPlatformUrl(u, "instagram"));
    return list.length ? [...new Set(list)].slice(0, 4) : null;
  }, "the posts on the profile", data.mode === "check" ? 15_000 : 30_000, ctx).catch(() => {
    if (data.mode === "check") return [] as string[];
    throw new DriverError("ui_changed", "The post was shared, but its link couldn't be read from the profile.", "after_submit");
  });
  if (!links.length) return { done: { found: false } };
  const [first, ...rest] = links;
  return { next: { url: first, action: "verify", data: { mode: data.mode, candidates: rest } satisfies Lookup } };
}

/** On a post: is this the caption? Yes → done; no → the next candidate, or not found. */
export async function verify(body: Publish, ctx: DriverCtx, data: Lookup): Promise<StepResult> {
  const sel = instagramPage();
  const want = prefixOf(body.caption, 30);
  // Live 2026-12-22: the post page has no h1 and no article; the caption sits in the right-hand panel under the
  // name (in main, or a dialog over the profile). Wait for that panel to show the caption's start; an empty caption
  // never matches (our posts always have one, and an empty want would match any post).
  const shows = want
    ? await waitFor(() => {
        const panels = [...document.querySelectorAll<HTMLElement>(sel.postPanel)];
        return panels.some((p) => (p.innerText ?? "").replace(/\s+/g, " ").includes(want)) || pageText().includes(want) ? true : null;
      }, "the post's caption", 12_000, ctx).catch(() => false)
    : false;
  if (shows) return { done: { found: true, url: location.href.split("?")[0], postId: postIdOf(sel, location.href) } };
  const [next, ...rest] = data.candidates ?? [];
  if (next) return { next: { url: next, action: "verify", data: { mode: data.mode, candidates: rest } } };
  if (data.mode === "check") return { done: { found: false } };
  throw new DriverError("ui_changed", "The post was shared, but its link couldn't be found on the profile.", "after_submit");
}
