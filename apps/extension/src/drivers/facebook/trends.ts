/* (R1) Facebook trend reads, read only: a chosen competitor's public Page. One page; a person scrolls a few screens;
   from each post in the feed: its link, format, reactions/comments/shares-free counts (reactions, comments, views),
   a short snippet of the post's own text (mentions removed) and its hashtags. Comment threads inside a post (nested
   articles) are cut away before anything is read: never comment text, never who reacted or commented. */
import { parseCount } from "../../lib/numbers";
import { DriverError, uiLang, waitFor, type DriverCtx, type StepResult } from "../common";
import { checkStop, keepItem, MAX_ITEMS, postLink, scrollSome, type TrendFormat } from "../trend-common";
import { FACEBOOK, type FacebookSelectors } from "./selectors";
import { BRAND } from "@contentbee/shared/brand";

export const DRIVER_VERSION = "facebook.trends@3";

function trendPage(): FacebookSelectors {
  const sel = FACEBOOK[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "Facebook is set to a language the extension can't read yet. Switch Facebook to English and try again.");
  checkStop("Facebook");
  if (sel.blockedUrl.test(location.pathname)) throw new DriverError("checkpoint", `Facebook is asking for a security check, so ${BRAND.name} stopped reading trends there. Open Facebook, finish what it asks, then press Resume in ${BRAND.name}.`);
  if (document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", `You're not logged in to Facebook in this browser, so ${BRAND.name} stopped reading trends there. Log in, then press Resume in ${BRAND.name}.`);
  return sel;
}

const MESSAGE = '[data-ad-preview="message"], [data-ad-comet-preview="message"]';
/* Counts in a whole post's text: a number right before its word (no spaces inside the number, so the reactions count
   next to it is never read as part of it: "310 8 comments" is 8 comments). */
const COMMENTS = /(\d[\d.,]*\s?[KMB]?)\s+comments?\b/i;
const VIEWS = /(\d[\d.,]*\s?[KMB]?)\s+(?:views|plays)\b/i;

/** A post's own part: a copy without nested articles (comments), comment lists and comment forms. */
export function ownPart(article: HTMLElement): HTMLElement {
  const copy = article.cloneNode(true) as HTMLElement;
  for (const el of copy.querySelectorAll('[role="article"], ul, form, [contenteditable]')) el.remove();
  return copy;
}

/** A feed post: an article, or (new-style Pages, live R1 test) a feed unit marked only by `aria-posinset`. */
export const feedUnit = (sel: FacebookSelectors) => `${sel.article}, [aria-posinset]`;

export async function page(_body: unknown, ctx: DriverCtx): Promise<StepResult> {
  const sel = trendPage();
  const unit = feedUnit(sel);
  const top = () => [...document.querySelectorAll<HTMLElement>(unit)].filter((a) => !a.parentElement?.closest(unit));
  await waitFor(() => (top().length ? top() : null) || (checkStop("Facebook"), null), "the Page's posts", 20_000, ctx);
  await ctx.pace();
  await scrollSome(3, () => ctx.pace());
  checkStop("Facebook");
  const items = [];
  const seen = new Set<string>();
  for (const a of top()) {
    if (items.length >= Math.min(10, MAX_ITEMS)) break;
    const own = ownPart(a);
    const link = own.querySelector<HTMLAnchorElement>(sel.postLink);
    const url = link ? postLink(link.href || link.getAttribute("href") || "", ["fbid", "story_fbid", "id", "v"]) : null;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    // a long post's text ends with Facebook's own "See more" button (live R1 test): not part of the post
    const caption = (own.querySelector(MESSAGE)?.textContent ?? "").trim().replace(/(?:…|\.\.\.)?\s*See more$/i, "").trim();
    const text = (own.textContent ?? "").replace(/\s+/g, " ");
    const reactEl = own.querySelector<HTMLElement>('[aria-label^="All reactions"], [aria-label^="Like:"], [aria-label^="See who reacted"]');
    const likes = reactEl ? (parseCount(reactEl.getAttribute("aria-label")) ?? parseCount(reactEl.textContent)) : null;
    const comments = COMMENTS.exec(text);
    const views = VIEWS.exec(text);
    // the post's own media only: images inside its photo/media links (never the Page's profile picture, live R1 test)
    const imgs = own.querySelectorAll('a[href*="/photo"] img, a[href*="fbid="] img, img[data-visualcompletion="media-vc-image"]').length;
    const format: TrendFormat = /\/reel\//.test(url) ? "reel" : own.querySelector("video") || /\/videos\//.test(url) ? "video" : imgs > 1 ? "carousel" : imgs === 1 ? "image" : "text";
    items.push(keepItem({ url, format, likes, comments: comments ? parseCount(comments[1]) : null, views: views ? parseCount(views[1]) : null, caption }));
  }
  ctx.progress("read");
  return { done: { items, pages: 1 } };
}
