/* Instagram post (photo, carousel up to 10, Reel) through the web "New post" flow, then the post's link read from the
   profile; and "check" (is the newest post on the profile this caption?). Instagram shows no link after sharing, so
   the runner opens the profile next ("latest") and then each newest post ("verify") until the caption matches.
   Self-checks: right account → create dialog → files taken → caption shows → "has been shared" → URL read. */
import type { JobBody } from "@contentbee/shared/rules/browser-protocol";
import { onPlatform as isPlatformUrl } from "../../lib/hosts";
import { absUrl, click, DriverError, find, findAll, isEnabled, pageText, prefixOf, setFiles, sleep, textShows, typeInto, waitFor, type DriverCtx, type StepResult } from "../common";
import { instagramPage, loggedInHandle, normHandle, postIdOf } from "./page";

export const DRIVER_VERSION = "instagram.publish@1";

type Publish = Extract<JobBody, { kind: "publish" }>;
type Lookup = { mode: "post" | "check"; candidates?: string[] };

const profileUrl = (handle: string) => `https://www.instagram.com/${normHandle(handle)}/`;

export async function publish(body: Publish, ctx: DriverCtx): Promise<StepResult> {
  const sel = instagramPage();
  ctx.progress("page_open");
  const me = await waitFor(() => loggedInHandle(sel), "your profile link", 20_000, ctx);
  if (normHandle(me.handle) !== normHandle(body.account.handle || body.account.id)) {
    throw new DriverError("wrong_account", `Instagram in this browser is logged in as @${me.handle}, not @${normHandle(body.account.handle || body.account.id)}. Switch accounts in Instagram, then try again.`);
  }

  const icon = await waitFor(() => document.querySelector(sel.newPost), "the New post button", 20_000, ctx);
  const btn = icon.closest<HTMLElement>('a, [role="link"], [role="button"], button') ?? (icon as unknown as HTMLElement);
  await ctx.pace();
  click(btn);
  // Newer layouts open a small menu (Post / Live / AI) first.
  const dialog = await waitFor(() => {
    const d = findAll({ selector: sel.dialog }).find((x) => x.querySelector(sel.fileInput));
    if (d) return d;
    const item = find(sel.createMenuPost);
    if (item) click(item);
    return null;
  }, "the create-post window", 20_000, ctx);
  ctx.progress("composer_found");

  const files = await ctx.files();
  await ctx.pace();
  setFiles(dialog.querySelector<HTMLInputElement>(sel.fileInput)!, files);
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
  if (body.caption) await typeInto(box, body.caption, ctx);
  if (body.caption && !textShows(box, body.caption)) throw new DriverError("ui_changed", "The caption box didn't take the caption, so nothing was posted.");
  ctx.progress("caption_typed");

  const share = await waitFor(() => {
    const b = find(sel.share);
    return b && isEnabled(b) ? b : null;
  }, "the Share button", 20_000, ctx);
  await ctx.pace();
  ctx.submitted();
  ctx.progress("submitted");
  click(share);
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
  const shows = await waitFor(() => document.querySelector(sel.caption) || document.querySelector("article"), "the post", 20_000, ctx)
    .then(() => !want || pageText().includes(want))
    .catch(() => false);
  if (shows) return { done: { found: true, url: location.href.split("?")[0], postId: postIdOf(sel, location.href) } };
  const [next, ...rest] = data.candidates ?? [];
  if (next) return { next: { url: next, action: "verify", data: { mode: data.mode, candidates: rest } } };
  if (data.mode === "check") return { done: { found: false } };
  throw new DriverError("ui_changed", "The post was shared, but its link couldn't be found on the profile.", "after_submit");
}
