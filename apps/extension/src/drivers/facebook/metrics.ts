/* Facebook post results: the numbers the post's page shows (reactions, comments, shares, views, people reached when
   Facebook shows them to the Page). Only numbers leave the page.
   (R3 follow-up, live 2026-12-23: a TEST Page post stopped with ui_changed, no article on the page) The post counts as
   shown by an article, a new-style feed unit (aria-posinset) or the post's own buttons in either layout; numbers are
   read only inside that post (its unit, else the main column holding its buttons), never from other posts on the page.
   A deleted post says so (post_gone) instead of "the page changed". */
import { countBy, parseCount } from "../../lib/numbers";
import { DriverError, pageText, waitFor, type DriverCtx, type StepResult } from "../common";
import { facebookPage } from "./page";
import type { FacebookSelectors } from "./selectors";

export const DRIVER_VERSION = "facebook.metrics@3";

/** The post's own part of the page: its article or feed unit, else the main column (or dialog) holding its buttons. */
export function postRoot(sel: FacebookSelectors): HTMLElement | null {
  const unit = [...document.querySelectorAll<HTMLElement>(`${sel.article}, ${sel.feedUnit}`)].find((e) => !e.matches(sel.comment) && !e.parentElement?.closest(sel.comment));
  if (unit) return unit;
  const action = document.querySelector<HTMLElement>(sel.postActions);
  return action ? (action.closest<HTMLElement>('[role="dialog"], [role="main"]') ?? document.body) : null;
}

/** Throws post_gone when Facebook says the post isn't there (deleted, or not visible to this account). */
export function checkGone(sel: FacebookSelectors): void {
  const heads = [...document.querySelectorAll<HTMLElement>('h1, h2, [role="heading"], [role="main"] span')].map((e) => (e.textContent ?? "").slice(0, 120)).join("\n");
  if (sel.goneText.test(heads)) throw new DriverError("post_gone", "Facebook says this post isn't available any more (deleted or hidden), so nothing was read.");
}

/** A count from the post's own small labels first ("34 comments" alone in its element), so a number next to it (a
 *  time, another count) is never taken for it; else from the post's text. */
function countIn(root: HTMLElement, text: string, re: RegExp): number | null {
  for (const el of root.querySelectorAll<HTMLElement>("span, div, a")) {
    if (el.children.length) continue;
    const t = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 40) continue;
    const m = re.exec(t);
    if (m && m.index === 0) return parseCount(m[1]);
  }
  return countBy(text, re);
}

export async function metrics(_body: unknown, ctx: DriverCtx): Promise<StepResult> {
  const sel = facebookPage();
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
  const root = postRoot(sel);
  if (!root) throw new DriverError("ui_changed", "The post's page looked different, so no numbers were read.");
  const text = root === document.body ? pageText() : (root.innerText ?? root.textContent ?? "").replace(/\s+/g, " ");
  const reactEl = root.querySelector<HTMLElement>(sel.reactions);
  const likes = reactEl ? (parseCount(reactEl.textContent) ?? parseCount(reactEl.getAttribute("aria-label"))) : null;
  const out = {
    likes,
    comments: countIn(root, text, sel.commentsText),
    shares: countIn(root, text, sel.sharesText),
    views: countIn(root, text, sel.viewsText),
    reach: countIn(root, text, sel.reachText),
  };
  // A post with no reactions/comments shows no numbers at all: that's zeros (the post itself was seen above).
  const data = Object.fromEntries(Object.entries(out).filter(([, v]) => v !== null));
  ctx.progress("read");
  return { done: data };
}
