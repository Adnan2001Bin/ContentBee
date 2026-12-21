/* Instagram post results: the numbers the post's page shows (likes, views/plays on a Reel, "View all N comments").
   Only numbers leave the page. */
import { countBy } from "../../lib/numbers";
import { pageText, waitFor, type DriverCtx, type StepResult } from "../common";
import { instagramPage } from "./page";

export const DRIVER_VERSION = "instagram.metrics@1";

export async function metrics(_body: unknown, ctx: DriverCtx): Promise<StepResult> {
  const sel = instagramPage();
  await waitFor(() => document.querySelector(sel.caption) || document.querySelector("article"), "the post", 20_000, ctx);
  await ctx.pace();
  const text = pageText();
  const out = { likes: countBy(text, sel.likesText), views: countBy(text, sel.viewsText), comments: countBy(text, sel.commentsText) };
  ctx.progress("read");
  return { done: Object.fromEntries(Object.entries(out).filter(([, v]) => v !== null)) };
}
