/* Facebook Page post (text, photos, video/Reel) through the Meta Business Suite composer
   (business.facebook.com/latest/composer/?asset_id=<the Page's asset id>, owner decision 2026-12-21): it posts as the
   Page with no profile switching, which new-Pages-experience Pages need. Then the post's link is read from the public
   Page ("locate"), which is also the "check" mode (does a post with this caption already exist on the Page?).
   Self-checks: composer found → "Post to" is exactly this Page → files attached and uploaded → caption shows →
   Story / Boost / scheduling off → Publish pressed once → a sign it went out → link read. Anything unknown before
   Publish stops with ui_changed (nothing posted); after Publish every stop is `after_submit` (the engine looks for the
   post before any second try). */
import { BRAND } from "@contentbee/shared/brand";
import type { JobBody } from "@contentbee/shared/rules/browser-protocol";
import { onPlatform as isPlatformUrl } from "../../lib/hosts";
import { absUrl, click, DriverError, find, findAll, isEnabled, pageText, pickerHook, prefixOf, setFiles, sleep, textShows, typeCaption, typeInto, visible, waitFor, type DriverCtx, type Matcher, type StepResult } from "../common";
import { facebookPage, postIdOf } from "./page";
import type { FacebookSelectors } from "./selectors";
import { pageUrl } from "./urls";

export const DRIVER_VERSION = "facebook.publish@9";

type Publish = Extract<JobBody, { kind: "publish" }>;
type Locate = { mode: "post" | "check"; tries?: number; photos?: string[] };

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
  // Live 2026-12-22: on a new-style Page the post card is NOT [role=article]. Find the element holding the caption,
  // then the nearest ancestor that holds a post link (the closest one, so another post's link is never taken).
  if (!want) return null;
  const leaves = [...document.querySelectorAll<HTMLElement>("div[dir], span[dir], div, span")].filter((el) => !el.closest(sel.article) && !el.querySelector(sel.article) && el.childElementCount <= 3 && visible(el) && (el.innerText ?? "").replace(/\s+/g, " ").includes(want) && (el.innerText ?? "").length < want.length + 400);
  for (const leaf of leaves) {
    let x: HTMLElement | null = leaf.parentElement;
    for (let i = 0; i < 25 && x; i++, x = x.parentElement) {
      const link = x.querySelector<HTMLAnchorElement>(sel.postLink);
      if (!link) continue;
      const url = absUrl(link.getAttribute("href") ?? "");
      if (url && isPlatformUrl(url, "facebook")) return { url: postUrl(url), postId: postIdOf(sel, url) };
      break;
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
  let scrolledAt = Date.now();
  let scrolls = 0;
  while (Date.now() < until) {
    const hit = findPost(sel, body.caption);
    if (hit) {
      if (mode === "post") ctx.progress("posted");
      return { done: { found: true, ...hit } };
    }
    // Round 9: the feed loads lazily and pinned or older posts may come first: scroll down a few times.
    if (scrolls < 4 && Date.now() - scrolledAt > 1_500 * ctx.scale) {
      window.scrollBy(0, Math.max(400, window.innerHeight * 0.9));
      scrolledAt = Date.now();
      scrolls++;
    }
    await sleep(300);
  }
  if (tries < 1) return { next: { url: pageUrl(body.account.id), action: "locate", data: { mode, tries: tries + 1 } satisfies Locate } };
  // Round 9 (live: a published photo post with the exact caption wasn't matched on the feed): open the newest photo
  // links of the Page one by one; a photo's own page shows its caption in full.
  const photos = photoLinks(sel).slice(0, 3);
  ctx.progress(`photo_candidates:${photos.length}`);
  if (body.caption && photos.length) {
    const [first, ...rest] = photos;
    return { next: { url: first, action: "photo", data: { mode, tries, photos: rest } satisfies Locate } };
  }
  return { done: { found: false } };
}

/** The Page's photo links (newest first as the feed shows them), one per photo id, without tracking parameters. */
function photoLinks(sel: FacebookSelectors): string[] {
  const out: string[] = [];
  for (const a of document.querySelectorAll<HTMLAnchorElement>(sel.photoLink)) {
    const url = absUrl(a.getAttribute("href") ?? "");
    const id = /[?&]fbid=(\d+)/.exec(url)?.[1];
    if (!id || !isPlatformUrl(url, "facebook")) continue;
    const clean = `https://www.facebook.com/photo/?fbid=${id}`;
    if (!out.includes(clean)) out.push(clean);
  }
  return out;
}

/** On one photo's page: is this the caption? Yes → found; no → the next photo, or not found. Never posts. */
export async function photo(body: Publish, ctx: DriverCtx, data: Locate): Promise<StepResult> {
  facebookPage();
  const want = prefixOf(body.caption, 40);
  ctx.progress("photo_open");
  const shows = want
    ? await waitFor(() => (clean(document.querySelector<HTMLElement>('[role="main"]')?.innerText ?? document.body.innerText).includes(want) || pageText().includes(want) ? true : null), "the photo's caption", 10_000, ctx).catch(() => false)
    : false;
  const id = /[?&]fbid=(\d+)/.exec(location.href)?.[1];
  if (shows && id) {
    if (data.mode === "post") ctx.progress("posted");
    return { done: { found: true, url: `https://www.facebook.com/photo/?fbid=${id}`, postId: id } };
  }
  const [next, ...rest] = data.photos ?? [];
  if (next) return { next: { url: next, action: "photo", data: { ...data, photos: rest } satisfies Locate } };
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

/** The open "Post to" list: a visible listbox (live: role=listbox, aria-multiselectable=true) with account options
 *  that isn't the composer itself (the privacy rows are a role=grid, never matched). */
function openList(sel: FacebookSelectors, combo: HTMLElement | null): HTMLElement | null {
  const caption = captionBox(sel);
  return (
    findAll({ selector: sel.postToList }).find(
      (el) => !(combo && el.contains(combo)) && !(caption && el.contains(caption)) && !find(sel.publishButton, el) && !!el.querySelector(sel.postToOption),
    ) ?? null
  );
}

type Option = { el: HTMLElement; name: string; instagram: boolean; on: boolean };

/** Selected: aria-selected (live), else aria-checked. Neither → null (unknown shape). */
function isOn(el: HTMLElement): boolean | null {
  for (const a of ["aria-selected", "aria-checked"]) {
    const v = el.getAttribute(a);
    if (v === "true" || v === "false") return v === "true";
  }
  return null;
}

/** The list's options, or null when one has no selected state the driver can read. */
function optionsIn(sel: FacebookSelectors, list: HTMLElement): Option[] | null {
  const out: Option[] = [];
  for (const el of findAll({ selector: sel.postToOption }, list)) {
    const on = isOn(el);
    if (on === null) return null;
    const badges = [...el.querySelectorAll(sel.platformBadge)].map((x) => x.getAttribute("alt") || x.getAttribute("aria-label") || "");
    out.push({ el, name: clean(el.textContent) || ariaOf(el), instagram: badges.some((b) => sel.instagramMark.test(clean(b))), on });
  }
  return out;
}

/** The option for this Page: its name exactly, never an Instagram account. Two such options → unknown. */
function targetOf(options: Option[], name: string): Option | null {
  const named = options.filter((o) => !o.instagram && norm(o.name) === norm(name));
  return named.length === 1 ? named[0] : null;
}

/** Clicks an option and waits for its selected state to flip; one more click (on its text) if it didn't. */
async function toggle(sel: FacebookSelectors, combo: () => HTMLElement | null, o: Option, ctx: DriverCtx): Promise<void> {
  const want = !o.on;
  const now = () => {
    const list = openList(sel, combo());
    const opts = list ? optionsIn(sel, list) : null;
    return opts?.find((x) => x.name === o.name && x.instagram === o.instagram) ?? null;
  };
  for (let i = 0; i < 2; i++) {
    const cur = now();
    if (!cur) throw stop(`The “Post to” list closed while choosing (step: ${want ? "select" : "deselect"} “${o.name}”), so nothing was posted.`);
    if (cur.on === want) return;
    await ctx.pace();
    const label = i === 0 ? cur.el : ([...cur.el.querySelectorAll<HTMLElement>("div, span")].reverse().find((x) => clean(x.textContent) === cur.name) ?? cur.el);
    click(label);
    const until = Date.now() + 1_500;
    while (Date.now() < until) {
      if (now()?.on === want) return;
      await sleep(150);
    }
  }
  throw stop(`“${o.name}” didn't ${want ? "get selected" : "get deselected"} in “Post to” (step: ${want ? "select" : "deselect"} “${o.name}”), so nothing was posted.`);
}

async function closeList(sel: FacebookSelectors, combo: () => HTMLElement | null): Promise<void> {
  const esc = (el: EventTarget | null) => el?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
  const list = openList(sel, combo());
  if (!list) return;
  esc(document.activeElement ?? list);
  for (let i = 0; i < 10 && openList(sel, combo()); i++) await sleep(150);
  if (openList(sel, combo())) {
    esc(list);
    esc(document);
    await sleep(500);
  }
  if (openList(sel, combo()) && combo()) {
    click(combo()!);
    await sleep(500);
  }
}

/** Opens the list (if closed) and returns its options; stops with ui_changed when the shape is unknown. */
async function readList(sel: FacebookSelectors, combo: () => HTMLElement | null, name: string, ctx: DriverCtx): Promise<{ options: Option[]; target: Option }> {
  if (!openList(sel, combo())) {
    const c = combo();
    if (!c) throw stop("The “Post to” box went away while choosing the Page, so nothing was posted.");
    await ctx.pace();
    click(c);
    await waitFor(() => openList(sel, combo()), "the “Post to” account list (after opening “Post to”)", 10_000, ctx);
  }
  const options = optionsIn(sel, openList(sel, combo())!);
  if (!options?.length) throw stop("The “Post to” list showed no accounts the extension knows how to pick (step: read the “Post to” list), so nothing was posted.");
  const target = targetOf(options, name);
  if (!target) throw stop(`The “Post to” list didn't show the Facebook Page “${name}” once (step: find the Page in “Post to”), so nothing was posted.`);
  return { options, target };
}

const onlyTarget = (options: Option[], target: Option) => target.on && options.every((o) => o === target || !o.on);

/** Makes "Post to" exactly this Page: the Page selected, every other account (its Instagram too) deselected, the
 *  list closed (Escape), then the combobox must read the Page's name; when it doesn't, the reopened list's selection
 *  is the truth. An unknown list shape stops before anything is posted. */
async function choosePage(sel: FacebookSelectors, name: string, ctx: DriverCtx): Promise<void> {
  const combo = () => postToBox(sel);
  await waitFor(combo, "the “Post to” box", 20_000, ctx);
  if (showsOnly(combo(), name) && !openList(sel, combo())) return;
  for (let pass = 0; pass < 3; pass++) {
    const { options, target } = await readList(sel, combo, name, ctx);
    if (onlyTarget(options, target)) break;
    if (!target.on) await toggle(sel, combo, target, ctx);
    for (const o of options) if (o !== target && o.on) await toggle(sel, combo, o, ctx);
  }
  const { options, target } = await readList(sel, combo, name, ctx);
  if (!onlyTarget(options, target)) throw stop(`“Post to” didn't end up as only the Page “${name}” (step: deselect the other accounts), so nothing was posted.`);
  await closeList(sel, combo);
  await sleep(300);
  if (showsOnly(combo(), name)) return;
  // The combobox text didn't follow: the list's own selection decides.
  const again = await readList(sel, combo, name, ctx);
  const ok = onlyTarget(again.options, again.target);
  await closeList(sel, combo);
  if (!ok) throw stop(`“Post to” didn't end up as only the Page “${name}” (step: check “Post to”), so nothing was posted.`);
}

/** Attaches the files. Live 2026-12-21: "Add photo/video" makes a DETACHED file input and calls its click(), which
 *  only the page-world hook (runner/hook.ts) can see; it keeps the computer's file window closed and takes the files.
 *  Inputs that do enter the page (or a menu item "Upload from computer" first) still work. The computer's file window
 *  must never open: without the hook armed nothing is clicked, and if no input is caught within 5 s the post stops. */
async function addMedia(sel: FacebookSelectors, body: Publish, ctx: DriverCtx): Promise<void> {
  const files = await ctx.files();
  const before = new Set(document.querySelectorAll(sel.fileInput));
  let caught: HTMLInputElement | null = null;
  // Attached inputs clicked by a page event: the isolated world can cancel those clicks too.
  const guard = (e: Event) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type === "file") {
      e.preventDefault();
      caught = t;
    }
  };
  const hook = pickerHook();
  window.addEventListener("click", guard, true);
  let ok = false;
  try {
    const btn = await waitFor(() => find(sel.addMedia), "the “Add photo/video” button", 15_000, ctx);
    if (!(await hook.arm())) throw stop("The extension couldn't guard the computer's file window on this page (step: before “Add photo/video”), so nothing was posted.");
    await ctx.pace();
    click(btn);
    type Target = { via: "hook" } | { via: "dom"; input: HTMLInputElement };
    const look = (): Target | null => {
      if (hook.caught()) return { via: "hook" };
      if (caught) return { via: "dom", input: caught };
      const fresh = [...document.querySelectorAll<HTMLInputElement>(sel.fileInput)].find((i) => !before.has(i));
      return fresh ? { via: "dom", input: fresh } : null;
    };
    const what = "the photo/video picker (after “Add photo/video”)";
    let target = await waitFor(() => look() ?? (find(sel.uploadFromComputer) ? ({ via: "menu" } as const) : null), what, 5_000, ctx);
    if (target.via === "menu") {
      await ctx.pace();
      click(find(sel.uploadFromComputer)!);
      target = await waitFor(look, `${what} → “Upload from computer”`, 5_000, ctx);
    }
    ctx.progress(target.via === "hook" ? "picker_caught" : "picker_in_page");
    await ctx.pace();
    if (target.via === "hook") {
      const r = await hook.give(files);
      if (!r.answered) throw stop("The page didn't answer when the files were handed over (step: hand the files to the picker), so nothing was posted.");
      if (!r.caught) throw stop("The picker Facebook opened was gone when the files came (step: picker caught), so nothing was posted.");
      if (r.count < files.length) throw stop(`The picker took ${r.count} of ${files.length} files (step: files set; got ${String((r as { kinds?: unknown }).kinds ?? "?")}), so nothing was posted.`);
      ctx.progress("files_set");
      if (!r.changeSeen) throw stop("The picker didn't announce the files (step: change dispatched), so nothing was posted.");
      ctx.progress("change_sent");
    } else {
      setFiles(target.input, files);
      ctx.progress("files_set");
    }
    ok = true;
  } finally {
    // At once when the files are in; a little later otherwise, so a picker the page opens late is still kept closed.
    hook.disarm(ok ? 0 : 3_000);
    setTimeout(() => window.removeEventListener("click", guard, true), 2_000);
  }
  ctx.progress("uploading");
  const video = body.media.some((m) => m.kind === "video");
  await waitFor(() => {
    if (sel.uploadRejectedText.test(pageText())) throw new DriverError("upload_failed", "Facebook didn't take the file in Business Suite, so nothing was posted.");
    return mediaAdded(sel) >= files.length && !busy(sel);
  }, "the added photos/videos (step: success sign in Media)", video ? 240_000 : 90_000, ctx);
  ctx.progress("upload_seen");
  ctx.progress("upload_done");
}

/** The "Media" section: the nearest container of "Add photo/video" whose words start with "Media". */
function mediaSection(sel: FacebookSelectors): HTMLElement {
  let p: HTMLElement | null = find(sel.addMedia);
  for (let i = 0; p && i < 10; i++, p = p.parentElement) if (sel.mediaSectionLabel.test(clean(p.innerText ?? p.textContent))) return p;
  return document.querySelector<HTMLElement>('[role="main"]') ?? document.body;
}

/** How many files the Media section shows as added: the largest count of any one sign (per-file words, a size label,
 *  or a blob preview), so a file that shows two signs still counts once. */
function mediaAdded(sel: FacebookSelectors): number {
  const box = mediaSection(sel);
  const text = box.innerText ?? box.textContent ?? "";
  const labels = [...box.querySelectorAll("[aria-label]")].map((x) => x.getAttribute("aria-label") ?? "").join(" · ");
  const counts = sel.mediaAddedSigns.map((re) => Math.max(text.match(re)?.length ?? 0, labels.match(re)?.length ?? 0));
  counts.push(document.querySelectorAll(sel.mediaPreview).length);
  return Math.max(...counts);
}

/** A progress bar that is really on screen (Business Suite keeps a hidden, zero-size one). */
const busy = (sel: FacebookSelectors) => findAll({ selector: sel.uploadBusy }).some((el) => el.offsetWidth > 0 && el.offsetHeight > 0);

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
    throw new DriverError("account_not_found", `${BRAND.name} doesn't know this Page's Business Suite id yet. Look for your Pages again (Settings → Accounts → Find my Pages and accounts), then press Retry.`);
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
    // Trusted typing in debugger mode (round 7); the DOM way (which worked live on Business Suite) is the fallback.
    const target = editable(box);
    const how = await typeCaption(target, body.caption, ctx);
    if (!textShows(target, body.caption)) {
      if (how === "trusted" && !(target.innerText ?? "").trim()) await typeInto(target, body.caption, ctx);
      else throw stop("The caption box didn't take the caption (step: caption), so nothing was posted.");
    }
    ctx.progress(`caption_${how}`);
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
  if (!showsOnly(postToBox(sel), body.account.name)) {
    const c = () => postToBox(sel);
    const { options, target } = await readList(sel, c, body.account.name, ctx);
    const ok = onlyTarget(options, target);
    await closeList(sel, c);
    if (!ok) throw stop(`“Post to” no longer showed only the Page “${body.account.name}” (step: before Publish), so nothing was posted.`);
  }
  // Live 2026-12-22: after typing, Business Suite swaps the text box for a different element (the old one is gone) and
  // shows the text in its "Facebook Feed preview". So the caption counts as there when the box OR the preview shows it.
  const box = captionBox(sel);
  const inPreview = body.caption ? textShows(document.body, body.caption) : true;
  if (body.caption && !(box && textShows(box, body.caption)) && !inPreview) throw stop("The caption wasn't in the post any more (step: before Publish), so nothing was posted.");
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
    // Live round 9: after Publish, Business Suite may show "Are there more posts you want to …" over the composer.
    const after = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].some((d) => visible(d) && sel.afterPublishDialog.test(clean(d.innerText)));
    return sel.publishedText.test(t) || after || !captionBox(sel) || !location.pathname.includes("/composer");
  }, "a sign the post was published", video ? 300_000 : 120_000, ctx);
  ctx.progress("published");
  await sleep(1_500);
  // 8. Its link, from the public Page.
  return { next };
}
