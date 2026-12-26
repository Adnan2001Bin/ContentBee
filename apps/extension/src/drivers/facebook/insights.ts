/* (R2) Facebook: the Page's OWN insights, read only. Up to three pages, each after a random pause (the service worker):
   1. Meta Business Suite → Insights → Results for the Page's asset id: metric cards (live 2026-12-23: Views, Viewers,
      Content interactions, Link clicks, Visits, Follows; Business Suite shows viewers, no longer reach, so "Viewers" is
      sent as reach with the note `viewers`), the period ("Last 30 days: …") and the content-type split when shown;
   2. Business Suite → Insights → Audience (`people?…&audience_tab=demographics`): the followers total ("Followers ·
      Lifetime"); below 100 followers who aren't friends Facebook shows no audience data ("You need 100 followers …"):
      the note `few_followers`, a normal outcome; Business Suite no longer shows a "most active times" chart here (read
      only if one ever shows);
   3. the public Page: the followers count and its own recent posts' numbers (the top posts).
   Without an asset id (an account found by an older scan) only the public Page is read. Never a follower's or a
   commenter's name or picture; comment threads are cut away like in the trend reader. The Business Suite URLs are
   UNVERIFIED against the live site (urls.ts); a page that shows nothing is skipped, and only a read where no page gave
   any number fails (`ui_changed`, which never stops reading). */
import { parseCount } from "../../lib/numbers";
import { DriverError, uiLang, waitFor, type DriverCtx, type StepResult } from "../common";
import { BRAND } from "@contentbee/shared/brand";
import { FEW_FOLLOWERS_TEXT } from "@contentbee/shared/rules/insights-page";
import { activeHoursOnPage, anyNumbers, answer, cardNumbers, formatSplitOnPage, labeledNumbers, merge, periodOnPage, softWait, type InsightsAcc, type InsightsBody, type OwnPost } from "../insights-common";
import { checkStop, postLink, scrollSome } from "../trend-common";
import { feedUnit, ownPart } from "./trends";
import { FACEBOOK, type FacebookSelectors } from "./selectors";
import { insightsUrl, pageUrl } from "./urls";

export const DRIVER_VERSION = "facebook.insights@1";

function insightsPage(): FacebookSelectors {
  const sel = FACEBOOK[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "Facebook is set to a language the extension can't read yet. Switch Facebook to English and try again.");
  checkStop("Facebook");
  if (sel.blockedUrl.test(location.pathname)) throw new DriverError("checkpoint", `Facebook is asking for a security check, so ${BRAND.name} stopped reading there. Open Facebook, finish what it asks, then press Resume in ${BRAND.name}.`);
  if (document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", `You're not logged in to Facebook in this browser, so ${BRAND.name} stopped reading there. Log in, then press Resume in ${BRAND.name}.`);
  return sel;
}

const start = (data: InsightsAcc | undefined): InsightsAcc => ({ ...(data ?? { pages: 0, sources: [] }), pages: (data?.pages ?? 0) + 1 });
const stop = () => checkStop("Facebook");

function finish(acc: InsightsAcc): StepResult {
  if (!anyNumbers(acc)) throw new DriverError("ui_changed", `Facebook's insights pages didn't show any numbers ${BRAND.name} knows, so nothing was read. Nothing was clicked or changed.`);
  return { done: answer(acc) };
}

/** The next page of the read, if the job still has a page left. */
function next(body: InsightsBody, acc: InsightsAcc, step: { url: string; action: string }): StepResult {
  if (acc.pages >= body.maxPages) return finish(acc);
  return { next: { ...step, data: acc } };
}

/** The page's numbers: the metric cards first, the generic label reader for what they didn't give. */
function pageNumbers(acc: InsightsAcc, source: "insights" | "audience"): InsightsAcc {
  const cards = cardNumbers();
  const generic = labeledNumbers();
  let next = merge(acc, { ...generic, ...cards.fields, periodDays: periodOnPage() }, source);
  if (cards.labels.reach && /viewers/.test(cards.labels.reach) && next.reach !== undefined) next = { ...next, notes: [...(next.notes ?? []), "viewers"] };
  return next;
}

/** 1. Business Suite → Insights → Results. */
export async function results(body: InsightsBody, ctx: DriverCtx, data?: InsightsAcc): Promise<StepResult> {
  insightsPage();
  let acc = start(data);
  // Business Suite draws its cards late: wait for a card with its total (soft: a page without one is just unread)
  await softWait(() => Object.keys(cardNumbers().fields).length > 0 || Object.keys(labeledNumbers()).length > 0, 25_000, ctx, stop);
  await ctx.pace();
  await scrollSome(1, () => ctx.pace());
  stop();
  acc = pageNumbers(acc, "insights");
  const split = formatSplitOnPage();
  if (split) acc = { ...acc, formats: split, sources: acc.sources.includes("insights") ? acc.sources : [...acc.sources, "insights"] };
  ctx.progress(`results_${acc.sources.includes("insights") ? "read" : "empty"}`);
  return next(body, acc, { url: insightsUrl(body.account.assetId!, "people"), action: "insightsAudience" });
}

// innerText keeps the gaps between blocks ("Age & gender" / "You need …"); textContent glues them
const fewFollowers = () => FEW_FOLLOWERS_TEXT.test((document.body?.innerText || document.body?.textContent || "").replace(/\s+/g, " "));

/** 2. Business Suite → Insights → Audience (demographics): the followers total, or "not enough followers yet". */
export async function audience(body: InsightsBody, ctx: DriverCtx, data?: InsightsAcc): Promise<StepResult> {
  insightsPage();
  let acc = start(data);
  await softWait(() => cardNumbers().fields.followers !== undefined || labeledNumbers().followers !== undefined || fewFollowers(), 25_000, ctx, stop);
  await ctx.pace();
  stop();
  acc = pageNumbers(acc, "audience");
  if (fewFollowers()) acc = { ...acc, notes: [...(acc.notes ?? []), "few_followers"], sources: acc.sources.includes("audience") ? acc.sources : [...acc.sources, "audience"] };
  // a "most active times" chart, if Business Suite ever shows one again
  const hours = activeHoursOnPage();
  if (hours) acc = { ...acc, activeHours: hours, sources: acc.sources.includes("audience") ? acc.sources : [...acc.sources, "audience"] };
  ctx.progress(`audience_${acc.sources.includes("audience") ? (acc.notes?.includes("few_followers") ? "few_followers" : "read") : "empty"}`);
  return next(body, acc, { url: pageUrl(body.account.id), action: "insightsFeed" });
}

const COMMENTS = /(\d[\d.,]*\s?[KMB]?)\s+comments?\b/i;
const SHARES = /(\d[\d.,]*\s?[KMB]?)\s+shares?\b/i;
const VIEWS = /(\d[\d.,]*\s?[KMB]?)\s+(?:views|plays)\b/i;
const FOLLOWERS = /(\d[\d.,]*\s?[KMB]?)\s+followers\b/i;

/** 3. The public Page: its followers count and its own recent posts' numbers. */
export async function feed(body: InsightsBody, ctx: DriverCtx, data?: InsightsAcc): Promise<StepResult> {
  const sel = insightsPage();
  let acc = start(data);
  const unit = feedUnit(sel);
  const top = () => [...document.querySelectorAll<HTMLElement>(unit)].filter((a) => !a.parentElement?.closest(unit));
  await waitFor(() => (top().length ? top() : null) || (stop(), null), "the Page's posts", 20_000, ctx);
  await ctx.pace();
  await scrollSome(2, () => ctx.pace());
  stop();
  // the followers count in the Page's header (the part above the feed), never inside a post
  const header = (document.querySelector(sel.main) ?? document.body).cloneNode(true) as HTMLElement;
  for (const el of header.querySelectorAll(unit)) el.remove();
  const f = FOLLOWERS.exec((header.textContent ?? "").replace(/\s+/g, " "));
  const followers = f ? parseCount(f[1]) : null;
  if (followers !== null) acc = merge(acc, { followers }, "profile");
  const posts: OwnPost[] = [];
  const seen = new Set<string>();
  for (const a of top()) {
    if (posts.length >= 6) break;
    const own = ownPart(a);
    const link = own.querySelector<HTMLAnchorElement>(sel.postLink);
    const url = link ? postLink(link.href || link.getAttribute("href") || "", ["fbid", "story_fbid", "id", "v"]) : null;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const text = (own.textContent ?? "").replace(/\s+/g, " ");
    const reactEl = own.querySelector<HTMLElement>('[aria-label^="All reactions"], [aria-label^="Like:"], [aria-label^="See who reacted"]');
    const likes = reactEl ? (parseCount(reactEl.getAttribute("aria-label")) ?? parseCount(reactEl.textContent)) : null;
    const reach = sel.reachText.exec(text);
    const imgs = own.querySelectorAll('a[href*="/photo"] img, a[href*="fbid="] img, img[data-visualcompletion="media-vc-image"]').length;
    const format: OwnPost["format"] = /\/reel\//.test(url) ? "reel" : own.querySelector("video") || /\/videos\//.test(url) ? "video" : imgs > 1 ? "carousel" : imgs === 1 ? "image" : "text";
    const p: OwnPost = { url, format };
    const num = (m: RegExpExecArray | null) => (m ? parseCount(m[1]) : null);
    const set = (k: "reach" | "likes" | "comments" | "shares" | "views", v: number | null) => {
      if (v !== null && v >= 0) p[k] = v;
    };
    set("reach", num(reach));
    set("likes", likes);
    set("comments", num(COMMENTS.exec(text)));
    set("shares", num(SHARES.exec(text)));
    set("views", num(VIEWS.exec(text)));
    posts.push(p);
  }
  if (posts.length) acc = { ...acc, topPosts: [...(acc.topPosts ?? []), ...posts], sources: acc.sources.includes("posts") ? acc.sources : [...acc.sources, "posts"] };
  ctx.progress("read");
  return finish(acc);
}
