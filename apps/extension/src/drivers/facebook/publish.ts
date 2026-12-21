/* Facebook Page post (text, photos, video/Reel) through the Page's own composer, and "check" (does a post with this
   caption already exist on the Page?). Self-checks: composer found → caption shows → upload done → posted, URL read. */
import type { JobBody } from "@contentbee/shared/rules/browser-protocol";
import { onPlatform as isPlatformUrl } from "../../lib/hosts";
import { absUrl, click, DriverError, find, findAll, isEnabled, prefixOf, setFiles, typeInto, visible, waitFor, type DriverCtx, type StepResult } from "../common";
import { facebookPage, needsSwitch, postIdOf } from "./page";
import type { FacebookSelectors } from "./selectors";

export const DRIVER_VERSION = "facebook.publish@1";

type Publish = Extract<JobBody, { kind: "publish" }>;

/** The newest post on the page whose text starts like the caption (FB shows the Page's feed newest first). */
function findPost(sel: FacebookSelectors, caption: string): { url: string; postId: string } | null {
  const want = prefixOf(caption, 40);
  for (const art of document.querySelectorAll<HTMLElement>(sel.article)) {
    if (!visible(art)) continue;
    const text = (art.innerText ?? "").replace(/\s+/g, " ");
    if (want && !text.includes(want)) continue;
    const link = art.querySelector<HTMLAnchorElement>(sel.postLink);
    const url = link ? absUrl(link.getAttribute("href") ?? "") : "";
    if (url && isPlatformUrl(url, "facebook")) return { url, postId: postIdOf(sel, url) };
  }
  return null;
}

export async function publish(body: Publish, ctx: DriverCtx): Promise<StepResult> {
  const sel = facebookPage();
  ctx.progress("page_open");

  if (body.mode === "check") {
    // The feed loads in parts: look for a while before saying "not there".
    const until = Date.now() + 15_000 * ctx.scale;
    while (Date.now() < until) {
      const hit = findPost(sel, body.caption);
      if (hit) return { done: { found: true, ...hit } };
      await new Promise((r) => setTimeout(r, 300));
    }
    return { done: { found: false } };
  }

  if (needsSwitch(sel)) throw new DriverError("wrong_account", "Facebook wants you to switch into your Page first. Open your Page on Facebook, choose Switch, then try again.");

  const trigger = await waitFor(() => find(sel.composerTrigger), "the post box", 20_000, ctx);
  await ctx.pace();
  click(trigger);
  const dialog = await waitFor(() => findAll({ selector: sel.dialog }).find((d) => d.querySelector(sel.composerBox)), "the composer", 20_000, ctx);
  const box = dialog.querySelector<HTMLElement>(sel.composerBox)!;
  ctx.progress("composer_found");

  if (body.caption) await typeInto(box, body.caption, ctx);
  ctx.progress("caption_typed");

  if (body.media.length) {
    let input = dialog.querySelector<HTMLInputElement>(sel.fileInput);
    if (!input) {
      const btn = await waitFor(() => find(sel.photoVideo, dialog), "the Photo/video button", 10_000, ctx);
      await ctx.pace();
      click(btn);
      input = await waitFor(() => dialog.querySelector<HTMLInputElement>(sel.fileInput), "the file picker", 10_000, ctx);
    }
    const files = await ctx.files();
    await ctx.pace();
    setFiles(input, files);
    ctx.progress("uploading");
    const video = body.media.some((m) => m.kind === "video");
    await waitFor(() => dialog.querySelectorAll(sel.mediaPreview).length >= files.length && !dialog.querySelector(sel.uploadBusy), "the upload finishing", (video ? 240_000 : 90_000), ctx);
    ctx.progress("upload_done");
  }

  const post = await waitFor(() => {
    const b = find(sel.postButton, dialog);
    return b && isEnabled(b) ? b : null;
  }, "an active Post button", 30_000, ctx);
  await ctx.pace();
  ctx.submitted();
  ctx.progress("submitted");
  click(post);

  await waitFor(() => !dialog.isConnected || !visible(dialog), "the composer closing after Post", 120_000, ctx);
  const hit = await waitFor(() => findPost(sel, body.caption), "the new post on the Page", 60_000, ctx);
  ctx.progress("posted");
  return { done: { found: true, ...hit } };
}
