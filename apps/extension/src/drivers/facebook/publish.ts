/* Facebook Page post (text, photos, video/Reel) through the Meta Business Suite composer
   (business.facebook.com/latest/composer/?asset_id=<the Page's asset id>, owner decision 2026-12-21): it posts as the
   Page with no profile switching, which new-Pages-experience Pages need. Then the post's link is read from the public
   Page ("locate"), which is also the "check" mode (does a post with this caption already exist on the Page?).
   Self-checks: composer found → "Post to" is exactly this Page → files attached and uploaded → caption shows →
   Story / Boost / scheduling off → Publish pressed once → a sign it went out → link read. Anything unknown before
   Publish stops with ui_changed (nothing posted); after Publish every stop is `after_submit` (the engine looks for the
   post before any second try). */
import type { JobBody } from "@contentbee/shared/rules/browser-protocol";
import { onPlatform as isPlatformUrl } from "../../lib/hosts";
import { absUrl, click, DriverError, find, findAll, isEnabled, pageText, prefixOf, setFiles, sleep, textShows, typeInto, visible, waitFor, type DriverCtx, type Matcher, type StepResult } from "../common";
import { facebookPage, postIdOf } from "./page";
import type { FacebookSelectors } from "./selectors";
import { pageUrl } from "./urls";

export const DRIVER_VERSION = "facebook.publish@2";

type Publish = Extract<JobBody, { kind: "publish" }>;
type Locate = { mode: "post" | "check"; tries?: number };

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const norm = (s: string | null | undefined) => clean(s).toLowerCase();
const stop = (message: string) => new DriverError("ui_changed", message, "before_submit");

/* ---------- finding the post on the public Page ---------- */

const hovered = new WeakSet<Element>();

/** A post link without Facebook's tracking parameters (`__cft__`, `__tn__`, …). */
function postUrl(href: string): string {
  try {
    const u = new URL(href);
    for (const k of [...u.searchParams.keys()]) if (k.startsWith("__")) u.searchParams.delete(k);
    u.hash = "";
    return u.href;
  } catch {
    return href;
  }
}

/** The newest post on the page whose text starts like the caption (Facebook shows the Page's feed newest first). */
function findPost(sel: FacebookSelectors, caption: string): { url: string; postId: string } | null {
  const want = prefixOf(caption, 40);
  for (const art of document.querySelectorAll<HTMLElement>(sel.article)) {
    if (!visible(art)) continue;
    const text = (art.innerText ?? "").replace(/\s+/g, " ");
    if (want && !text.includes(want)) continue;
    const link = art.querySelector<HTMLAnchorElement>(sel.postLink);
    const url = link ? absUrl(link.getAttribute("href") ?? "") : "";
    if (url && isPlatformUrl(url, "facebook")) return { url: postUrl(url), postId: postIdOf(sel, url) };
    // Facebook fills some posts' time links only when the pointer is over them: hover each once, read on the next poll.
    for (const a of art.querySelectorAll<HTMLAnchorElement>("a")) {
      if (hovered.has(a)) continue;
      hovered.add(a);
      a.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      a.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    }
  }
  return null;
}

/** On the public Page: the post with this caption. After a post: up to three looks (the Page is reloaded between them,
 *  a new post can take a moment to show); not found → `found: false`, which the engine treats as "posted, link
 *  unknown" (it looks again before any second try). In "check" mode: two looks, never posts. */
export async function locate(body: Publish, ctx: DriverCtx, data?: Locate): Promise<StepResult> {
  const sel = facebookPage();
  const mode = data?.mode ?? body.mode;
  const tries = data?.tries ?? 0;
  ctx.progress(mode === "check" ? "page_open" : "find_post");
  const until = Date.now() + (mode === "check" ? 15_000 : 25_000) * ctx.scale;
  while (Date.now() < until) {
    const hit = findPost(sel, body.caption);
    if (hit) {
      if (mode === "post") ctx.progress("posted");
      return { done: { found: true, ...hit } };
    }
    await sleep(300);
  }
  if (tries < (mode === "check" ? 1 : 2)) return { next: { url: pageUrl(body.account.id), action: "locate", data: { mode, tries: tries + 1 } satisfies Locate } };
  return { done: { found: false } };
}

/* ---------- the Business Suite composer ---------- */

const ariaOf = (el: Element | null | undefined) => clean(el?.getAttribute("aria-label"));

function captionBox(sel: FacebookSelectors): HTMLElement | null {
  return find(sel.captionBox);
}
/** The element that takes typing: the box itself when editable, else the editable inside it. */
function editable(box: HTMLElement): HTMLElement {
  return box.isContentEditable ? box : (box.querySelector<HTMLElement>('[contenteditable="true"]') ?? box);
}

/** "Post to": a combobox that isn't the caption box, preferably the one in the section that starts "Post to". */
function postToBox(sel: FacebookSelectors): HTMLElement | null {
  const all = findAll(sel.postTo).filter((el) => !el.isContentEditable && !el.querySelector('[contenteditable="true"]') && !(sel.captionBox.aria?.test(ariaOf(el)) ?? false));
  const labelled = all.find((el) => {
    let p = el.parentElement;
    for (let i = 0; p && i < 5; i++, p = p.parentElement) if (sel.postToLabel.test(clean(p.textContent))) return true;
    return false;
  });
  return labelled ?? (all.length === 1 ? all[0] : null);
}

const showsOnly = (combo: HTMLElement | null, name: string) => !!combo && norm(combo.textContent) === norm(name);

/** The open "Post to" list: the element the combobox points at (aria-controls / aria-owns), else a visible list, menu
 *  or small dialog with account options that isn't the composer itself. */
function openList(sel: FacebookSelectors, combo: HTMLElement): HTMLElement | null {
  for (const attr of ["aria-controls", "aria-owns"]) {
    const id = combo.getAttribute(attr);
    const el = id ? document.getElementById(id) : null;
    if (el && visible(el) && el.querySelector(sel.postToOption)) return el;
  }
  if (combo.getAttribute("aria-expanded") === "false") return null;
  const caption = captionBox(sel);
  return (
    findAll({ selector: sel.postToList }).find(
      (el) => !el.contains(combo) && !(caption && el.contains(caption)) && !find(sel.publishButton, el) && !!el.querySelector(sel.postToOption),
    ) ?? null
  );
}

type Option = { el: HTMLElement; name: string; instagram: boolean; on: boolean | null };

/** Ticked or not: aria-checked / aria-selected on the option or inside it, or a checkbox inside it. Unknown → null. */
function isOn(el: HTMLElement): boolean | null {
  for (const a of ["aria-checked", "aria-selected"]) {
    const v = el.getAttribute(a);
    if (v === "true" || v === "false") return v === "true";
  }
  const inner = el.querySelector<HTMLElement>('[aria-checked="true"], [aria-checked="false"]');
  if (inner) return inner.getAttribute("aria-checked") === "true";
  const box = el.querySelector<HTMLInputElement>('input[type="checkbox"], input[type="radio"]');
  return box ? box.checked : null;
}

function optionsIn(sel: FacebookSelectors, list: HTMLElement): Option[] {
  const all = [...list.querySelectorAll<HTMLElement>(sel.postToOption)].filter(visible);
  // The outermost option only (an option row often holds its own checkbox).
  return all
    .filter((el) => !all.some((o) => o !== el && o.contains(el)))
    .map((el) => {
      const labels = [ariaOf(el), clean(el.textContent), ...[...el.querySelectorAll("[aria-label], img[alt]")].map((x) => x.getAttribute("aria-label") || x.getAttribute("alt") || ""), ariaOf(el.closest('[role="group"]'))];
      return { el, name: clean(ariaOf(el) || el.textContent), instagram: labels.some((l) => sel.instagramMark.test(l)), on: isOn(el) };
    });
}

/** The option for this Page: its name exactly, or its name then more words ("Test Account · Facebook Page"); never
 *  an Instagram account. Two such options → unknown. */
function targetOf(options: Option[], name: string): Option | null {
  const want = norm(name);
  const named = options.filter((o) => !o.instagram && (norm(o.name) === want || norm(o.name).startsWith(`${want} `) || norm(o.el.getAttribute("aria-label")) === want));
  const exact = named.filter((o) => norm(o.name) === want);
  if (exact.length === 1) return exact[0];
  return named.length === 1 ? named[0] : null;
}

/** Makes "Post to" exactly this Page: its option ticked, every other account (its Instagram too) unticked, then the
 *  combobox must read the Page's name. An unknown list shape stops before anything is posted. */
async function choosePage(sel: FacebookSelectors, name: string, ctx: DriverCtx): Promise<void> {
  const combo = () => postToBox(sel);
  await waitFor(combo, "the “Post to” box", 20_000, ctx);
  for (let round = 0; round < 12; round++) {
    const c = combo();
    if (!c) throw stop("The “Post to” box went away while choosing the Page, so nothing was posted.");
    const list = openList(sel, c);
    if (showsOnly(c, name) && !list) return;
    if (!list) {
      await ctx.pace();
      click(c);
      await waitFor(() => (combo() ? openList(sel, combo()!) : null), "the “Post to” account list (after opening “Post to”)", 10_000, ctx);
      continue;
    }
    const options = optionsIn(sel, list);
    if (!options.length) throw stop("The “Post to” list showed no accounts the extension knows how to pick (step: read the “Post to” list), so nothing was posted.");
    if (options.some((o) => o.on === null)) throw stop("The extension couldn't tell which accounts are ticked in “Post to” (step: read the ticks), so nothing was posted.");
    const target = targetOf(options, name);
    if (!target) throw stop(`The “Post to” list didn't show the Page “${name}” once (step: find the Page in “Post to”), so nothing was posted.`);
    const other = options.find((o) => o !== target && o.on);
    await ctx.pace();
    if (!target.on) click(target.el);
    else if (other) click(other.el);
    else {
      // Only this Page is ticked: confirm or close the list.
      const done = find(sel.postToDone, list);
      if (done) click(done);
      else click(c);
      await sleep(300);
      const still = combo() ? openList(sel, combo()!) : null;
      if (still) still.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    }
    await sleep(250);
  }
  const c = combo();
  if (!showsOnly(c, name)) throw stop(`“Post to” didn't end up as only the Page “${name}” (step: check “Post to”), so nothing was posted.`);
}

/** Attaches the files. "Add photo/video" may open a file picker or a menu ("Upload from computer") first; the
 *  extension can't use the computer's file window, so it stops the window from opening and gives the files to the
 *  file input directly, then waits for the previews and the end of the upload. */
async function addMedia(sel: FacebookSelectors, body: Publish, ctx: DriverCtx): Promise<void> {
  const files = await ctx.files();
  const before = new Set(document.querySelectorAll(sel.fileInput));
  let caught: HTMLInputElement | null = null;
  const guard = (e: Event) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type === "file") {
      e.preventDefault();
      caught = t;
    }
  };
  window.addEventListener("click", guard, true);
  try {
    const btn = await waitFor(() => find(sel.addMedia), "the “Add photo/video” button", 15_000, ctx);
    await ctx.pace();
    click(btn);
    let menuUsed = false;
    const input = await waitFor<HTMLInputElement>(() => {
      if (caught) return caught;
      const fresh = [...document.querySelectorAll<HTMLInputElement>(sel.fileInput)].find((i) => !before.has(i));
      if (fresh) return fresh;
      if (!menuUsed) {
        const item = find(sel.uploadFromComputer);
        if (item) {
          menuUsed = true;
          click(item);
        }
      }
      return null;
    }, "the photo/video picker (after “Add photo/video”)", 15_000, ctx);
    await ctx.pace();
    setFiles(input, files);
  } finally {
    // A moment later, so a picker the page opens a little after the click is still stopped.
    setTimeout(() => window.removeEventListener("click", guard, true), 2_000);
  }
  ctx.progress("uploading");
  const video = body.media.some((m) => m.kind === "video");
  await waitFor(() => {
    if (sel.uploadRejectedText.test(pageText())) throw new DriverError("upload_failed", "Facebook didn't take the file in Business Suite, so nothing was posted.");
    return document.querySelectorAll(sel.mediaPreview).length >= files.length && !findAll({ selector: sel.uploadBusy }).length;
  }, "the photo/video previews (upload finished)", video ? 240_000 : 90_000, ctx);
  ctx.progress("upload_done");
}

const switchOn = (el: HTMLElement) => el.getAttribute("aria-checked") === "true" || (el instanceof HTMLInputElement && el.checked);

/** Facebook Story, Boost and "Set date and time" must be off (a feed post, unpaid, now). */
async function switchesOff(sel: FacebookSelectors, ctx: DriverCtx): Promise<void> {
  for (const m of sel.mustBeOff) {
    const sw = find(m);
    if (!sw || !switchOn(sw)) continue;
    await ctx.pace();
    click(sw);
    await waitFor(() => {
      const now = find(m);
      return !now || !switchOn(now);
    }, `“${ariaOf(sw) || "a switch"}” switched off`, 5_000, ctx);
  }
}

const offOk = (sel: FacebookSelectors) => sel.mustBeOff.every((m: Matcher) => {
  const sw = find(m);
  return !sw || !switchOn(sw);
});

export async function publish(body: Publish, ctx: DriverCtx): Promise<StepResult> {
  const sel = facebookPage();
  if (body.mode === "check") return locate(body, ctx, { mode: "check" });
  if (body.format === "story") throw new DriverError("unsupported_format", "The extension can't post a Facebook Story yet, so nothing was posted.");
  if (!body.account.assetId) {
    throw new DriverError("account_not_found", "ContentBee doesn't know this Page's Business Suite id yet. Look for your Pages again (Settings → Accounts → Find my Pages and accounts), then press Retry.");
  }
  ctx.progress("page_open");

  // 1. The composer (a heavy app: up to ~30 s).
  await waitFor(() => captionBox(sel) && find(sel.publishButton), "the Business Suite post composer", 30_000, ctx);
  ctx.progress("composer_found");

  // 2. "Post to": exactly this Page (Business Suite ticks the Page's Instagram too).
  await choosePage(sel, body.account.name, ctx);
  ctx.progress("account_chosen");

  // 3. Photos or video.
  if (body.media.length) await addMedia(sel, body, ctx);

  // 4. The caption.
  if (body.caption) {
    const box = await waitFor(() => captionBox(sel), "the caption box", 10_000, ctx);
    await typeInto(editable(box), body.caption, ctx);
  }
  ctx.progress("caption_typed");

  // 5. Story, Boost and scheduling off.
  await switchesOff(sel, ctx);

  // 6. Publish, once.
  const button = await waitFor(() => {
    const b = find(sel.publishButton);
    return b && isEnabled(b) ? b : null;
  }, "an active Publish button", 30_000, ctx);
  // Last checks right before the button.
  if (!showsOnly(postToBox(sel), body.account.name)) throw stop(`“Post to” no longer showed only the Page “${body.account.name}” (step: before Publish), so nothing was posted.`);
  const box = captionBox(sel);
  if (body.caption && (!box || !textShows(box, body.caption))) throw stop("The caption wasn't in the box any more (step: before Publish), so nothing was posted.");
  if (!offOk(sel)) throw stop("Facebook Story, Boost or the date switch was on (step: before Publish), so nothing was posted.");
  await ctx.pace();
  const next = { url: pageUrl(body.account.id), action: "locate", data: { mode: "post" } satisfies Locate };
  ctx.onLeave(next);
  ctx.submitted();
  ctx.progress("submitted");
  click(button);

  // 7. A sign it went out: a "published" message, or the composer closing.
  const video = body.media.some((m) => m.kind === "video");
  await waitFor(() => {
    const t = pageText();
    if (sel.publishFailedText.test(t)) throw new DriverError("upload_failed", "Business Suite said the post couldn't be published.", "after_submit");
    return sel.publishedText.test(t) || !captionBox(sel) || !location.pathname.includes("/composer");
  }, "a sign the post was published", video ? 300_000 : 120_000, ctx);
  ctx.progress("published");
  await sleep(1_500);
  // 8. Its link, from the public Page.
  return { next };
}
