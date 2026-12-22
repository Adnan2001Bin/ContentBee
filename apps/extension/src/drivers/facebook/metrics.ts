/* Facebook post results: the numbers the post's page shows (reactions, comments, shares, views, people reached when
   Facebook shows them to the Page). Only numbers leave the page. */
import { countBy, parseCount } from "../../lib/numbers";
import { DriverError, pageText, waitFor, type DriverCtx, type StepResult } from "../common";
import { facebookPage } from "./page";

export const DRIVER_VERSION = "facebook.metrics@2";

export async function metrics(_body: unknown, ctx: DriverCtx): Promise<StepResult> {
  const sel = facebookPage();
  const postShown = () => document.querySelector(sel.article) ?? document.querySelector(sel.postActions);
  await waitFor(postShown, "the post", 20_000, ctx);
  await ctx.pace();
  const text = pageText();
  const reactEl = document.querySelector<HTMLElement>(sel.reactions);
  const likes = reactEl ? (parseCount(reactEl.textContent) ?? parseCount(reactEl.getAttribute("aria-label"))) : null;
  const out = {
    likes,
    comments: countBy(text, sel.commentsText),
    shares: countBy(text, sel.sharesText),
    views: countBy(text, sel.viewsText),
    reach: countBy(text, sel.reachText),
  };
  const data = Object.fromEntries(Object.entries(out).filter(([, v]) => v !== null));
  // A post with no reactions/comments shows no numbers at all: that's zeros, unless the post itself isn't there.
  if (!Object.keys(data).length && !postShown()) throw new DriverError("ui_changed", "The post's page looked different, so no numbers were read.");
  ctx.progress("read");
  return { done: data };
}
