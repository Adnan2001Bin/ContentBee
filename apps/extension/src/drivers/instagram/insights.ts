/* (R2) Instagram: the account's OWN insights, read only. Pages, each after a random pause (the service worker):
   1. the account's own profile: it must be the logged-in account's own profile (its "Edit profile" link), else the read
      stops with `wrong_account` and nothing is read; the followers count; its own recent post links; the link of its
      "Professional dashboard" / insights when the profile shows one (read from the page, never clicked);
   2. that insights page (else `INSIGHTS_URL`): accounts reached / engaged, followers and their change, the period,
      the "Most active times" chart and the content-type split, whatever it shows;
   3. its own recent posts, one by one while the job has pages left: likes, comments, views (never the comments).
   Never a follower's or commenter's name or picture. `INSIGHTS_URL` is UNVERIFIED against the live site; a page that
   shows nothing is skipped, and only a read where no page gave any number fails (`ui_changed`, never a stop). */
import { countBy } from "../../lib/numbers";
import { absUrl, DriverError, findAll, uiLang, waitFor, type DriverCtx, type StepResult } from "../common";
import { activeHoursOnPage, anyNumbers, answer, formatSplitOnPage, labeledNumbers, merge, periodOnPage, softWait, type InsightsAcc, type InsightsBody, type OwnPost } from "../insights-common";
import { checkStop, postLink, scrollSome } from "../trend-common";
import { INSTAGRAM, type InstagramSelectors } from "./selectors";
import { BRAND } from "@contentbee/shared/brand";

export const DRIVER_VERSION = "instagram.insights@1";

/** The account insights page when the profile shows no link to it (UNVERIFIED: the live test confirms or fixes it). */
export const INSIGHTS_URL = "https://www.instagram.com/accounts/insights/?timeframe=30";
const CAPTION_SKIP = "main h1, [role=dialog] h1";
const OWN_POSTS = 3;

function insightsPage(skip?: string): InstagramSelectors {
  const sel = INSTAGRAM[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "Instagram is set to a language the extension can't read yet. Switch Instagram to English and try again.");
  checkStop("Instagram", skip);
  if (sel.blockedUrl.test(location.pathname)) throw new DriverError("checkpoint", `Instagram is asking for a security check, so ${BRAND.name} stopped reading there. Open Instagram, finish what it asks, then press Resume in ${BRAND.name}.`);
  if (document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", `You're not logged in to Instagram in this browser, so ${BRAND.name} stopped reading there. Log in, then press Resume in ${BRAND.name}.`);
  return sel;
}

const start = (data: InsightsAcc | undefined): InsightsAcc => ({ ...(data ?? { pages: 0, sources: [] }), pages: (data?.pages ?? 0) + 1 });
const stop = () => checkStop("Instagram");

function finish(acc: InsightsAcc): StepResult {
  if (!anyNumbers(acc)) throw new DriverError("ui_changed", `Instagram's insights pages didn't show any numbers ${BRAND.name} knows, so nothing was read. Nothing was clicked or changed.`);
  return { done: answer(acc) };
}

/** After a page: the fixed next page first (the insights page), then the own posts, while the job has pages left. */
function onward(body: InsightsBody, acc: InsightsAcc): StepResult {
  if (acc.pages >= body.maxPages) return finish(acc);
  if (acc.then) return { next: { url: acc.then.url, action: acc.then.action, data: { ...acc, then: null } } };
  const queue = acc.queue ?? [];
  if (queue.length) return { next: { url: queue[0], action: "insightsPost", data: { ...acc, queue: queue.slice(1) } } };
  return finish(acc);
}

/** 1. The own profile. */
export async function profile(body: InsightsBody, ctx: DriverCtx, data?: InsightsAcc): Promise<StepResult> {
  const sel = insightsPage();
  let acc = start(data);
  await waitFor(() => document.querySelector("header") || document.querySelector(sel.gridLink) || (stop(), null), "the profile", 20_000, ctx);
  await ctx.pace();
  stop();
  // only the logged-in account's own profile has "Edit profile": another account's insights are never read
  const own = !!document.querySelector('a[href^="/accounts/edit"], a[href*="instagram.com/accounts/edit"]') || findAll({ selector: 'a, [role="button"], button', text: /^(edit profile|view professional dashboard|professional dashboard)$/i }).length > 0;
  if (!own) throw new DriverError("wrong_account", `This browser is logged in to another Instagram account than @${body.account.handle || body.account.id}, so ${BRAND.name} read nothing. Log in to Instagram as @${body.account.handle || body.account.id} in this browser.`);
  // the followers count: the page's own description ("1,234 Followers, 56 Following, …"), else the header's link
  const meta = document.querySelector<HTMLMetaElement>('meta[property="og:description"], meta[name="description"]')?.content ?? "";
  const headerLink = document.querySelector<HTMLElement>('header a[href$="/followers/"], header a[href*="/followers"]');
  const followers = countBy(meta, /([\d.,]+\s*[KMB]?)\s+followers\b/i) ?? countBy((headerLink?.textContent ?? "").replace(/\s+/g, " "), /([\d.,]+\s*[KMB]?)\s+followers\b/i) ?? (headerLink?.getAttribute("title") ? countBy(headerLink.getAttribute("title")!, /([\d.,]+)/) : null);
  if (followers !== null) acc = merge(acc, { followers }, "profile");
  // the insights page: the profile's own link to it when there is one (read, never clicked)
  const dash = findAll({ selector: "a[href]", text: /^(view )?(professional dashboard|insights)$/i, aria: /^(view )?(professional dashboard|insights)$/i })[0];
  const dashUrl = dash ? postLink(absUrl(dash.getAttribute("href") ?? ""), ["timeframe"]) : null;
  const insightsAt = dashUrl && new URL(dashUrl).hostname === "www.instagram.com" ? dashUrl : INSIGHTS_URL;
  // its own recent posts
  const seen = new Set<string>();
  const queue: string[] = [];
  for (const a of document.querySelectorAll<HTMLAnchorElement>(sel.gridLink)) {
    const u = postLink(absUrl(a.getAttribute("href") ?? ""));
    if (!u || !/\/(p|reel)\/[\w-]+\/?$/.test(new URL(u).pathname) || seen.has(u)) continue;
    seen.add(u);
    queue.push(u);
    if (queue.length >= OWN_POSTS) break;
  }
  ctx.progress(`profile_${queue.length}`);
  return onward(body, { ...acc, queue, then: { url: insightsAt, action: "insightsAccount" } });
}

/** 2. The account's insights page. */
export async function account(body: InsightsBody, ctx: DriverCtx, data?: InsightsAcc): Promise<StepResult> {
  insightsPage();
  let acc = start(data);
  await softWait(() => Object.keys(labeledNumbers()).length > 0 || activeHoursOnPage() !== null, 25_000, ctx, stop);
  await ctx.pace();
  await scrollSome(2, () => ctx.pace());
  stop();
  acc = merge(acc, { ...labeledNumbers(), periodDays: periodOnPage() }, "insights");
  const hours = activeHoursOnPage();
  if (hours) acc = { ...acc, activeHours: hours, sources: acc.sources.includes("audience") ? acc.sources : [...acc.sources, "audience"] };
  const split = formatSplitOnPage();
  if (split) acc = { ...acc, formats: split, sources: acc.sources.includes("insights") ? acc.sources : [...acc.sources, "insights"] };
  ctx.progress(`insights_${acc.sources.includes("insights") || hours ? "read" : "empty"}`);
  return onward(body, acc);
}

/** 3. One own post: its numbers (never its comments). */
export async function post(body: InsightsBody, ctx: DriverCtx, data?: InsightsAcc): Promise<StepResult> {
  const sel = insightsPage(CAPTION_SKIP);
  let acc = start(data);
  await waitFor(() => document.querySelector(`${sel.postPanel} ${sel.caption}`) || document.querySelector('main video, main img[alt], [role="dialog"] img[alt]') || null, "the post", 20_000, ctx);
  await ctx.pace();
  checkStop("Instagram", CAPTION_SKIP);
  const url = postLink(location.href) ?? "";
  const root = document.querySelector<HTMLElement>(sel.postPanel) ?? document.body;
  const meta = document.querySelector<HTMLMetaElement>('meta[property="og:description"], meta[name="description"]')?.content ?? "";
  // the post's own action area (a <section>), never a comment's "N likes"
  const sections = [...root.querySelectorAll<HTMLElement>("section")].map((s) => (s.textContent ?? "").replace(/\s+/g, " "));
  const likes = countBy(meta, /([\d.,]+\s*[KMB]?)\s+likes?\b/i) ?? sections.map((t) => countBy(t, sel.likesText)).find((n) => n != null) ?? null;
  const comments = countBy(meta, /([\d.,]+\s*[KMB]?)\s+comments?\b/i) ?? countBy((root.textContent ?? "").replace(/\s+/g, " "), sel.commentsText);
  const views = sections.map((t) => countBy(t, sel.viewsText)).find((n) => n != null) ?? null;
  const isReel = /\/reel\//.test(location.pathname);
  const carousel = !!root.querySelector('button[aria-label="Next"], [aria-label="Next"][role="button"]') || root.querySelectorAll("ul li img").length > 1;
  const format: OwnPost["format"] = isReel ? "reel" : root.querySelector("video") ? "video" : carousel ? "carousel" : "image";
  if (url && /^https:\/\/www\.instagram\.com\//.test(url)) {
    const p: OwnPost = { url, format };
    if (likes !== null) p.likes = likes;
    if (comments !== null) p.comments = comments;
    if (views !== null) p.views = views;
    acc = { ...acc, topPosts: [...(acc.topPosts ?? []), p], sources: acc.sources.includes("posts") ? acc.sources : [...acc.sources, "posts"] };
  }
  ctx.progress("read");
  return onward(body, acc);
}
