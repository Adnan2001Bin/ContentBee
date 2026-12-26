/* (R1) Instagram trend reads, read only: a hashtag page's top posts, Explore, or a chosen competitor's profile. The
   grid page gives the post links; then up to `maxPages - 1` posts are opened one by one (the service worker waits a
   random pause between pages). From each post: its link, format, likes/comments/views, a short caption snippet
   (mentions removed), hashtags, the sound's name and its time. Never the comments, never who liked or commented. */
import { countBy, parseCount } from "../../lib/numbers";
import { absUrl, DriverError, uiLang, waitFor, type DriverCtx, type StepResult } from "../common";
import { checkStop, keepItem, MAX_ITEMS, postLink, scrollSome, type TrendBody, type TrendData, type TrendFormat } from "../trend-common";
import { INSTAGRAM, type InstagramSelectors } from "./selectors";
import { BRAND } from "@contentbee/shared/brand";

export const DRIVER_VERSION = "instagram.trends@1";

/** On a post page the caption is the h1: it never counts as a stop sign. */
const CAPTION_SKIP = "main h1, [role=dialog] h1";

function trendPage(): InstagramSelectors {
  const sel = INSTAGRAM[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "Instagram is set to a language the extension can't read yet. Switch Instagram to English and try again.");
  checkStop("Instagram", CAPTION_SKIP);
  if (sel.blockedUrl.test(location.pathname)) throw new DriverError("checkpoint", `Instagram is asking for a security check, so ${BRAND.name} stopped reading trends there. Open Instagram, finish what it asks, then press Resume in ${BRAND.name}.`);
  if (document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", `You're not logged in to Instagram in this browser, so ${BRAND.name} stopped reading trends there. Log in, then press Resume in ${BRAND.name}.`);
  return sel;
}

/** The grid (hashtag, Explore or a profile): the post links, top first. */
export async function grid(body: TrendBody, ctx: DriverCtx): Promise<StepResult> {
  const sel = trendPage();
  const links = () => [...document.querySelectorAll<HTMLAnchorElement>(sel.gridLink)];
  await waitFor(() => (links().length ? links() : null) || (checkStop("Instagram"), null), "the posts", 20_000, ctx);
  await ctx.pace();
  // a person looks a little further down (scrolling only)
  await scrollSome(1, () => ctx.pace());
  checkStop("Instagram");
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const a of links()) {
    const u = postLink(absUrl(a.getAttribute("href") ?? ""));
    if (!u || !/\/(p|reel)\/[\w-]+\/?$/.test(new URL(u).pathname) || seen.has(u)) continue;
    seen.add(u);
    urls.push(u);
  }
  ctx.progress(`grid_${Math.min(urls.length, 99)}`);
  const room = Math.max(0, Math.min(body.maxPages, 6) - 1);
  const queue = urls.slice(0, room);
  if (!queue.length) return { done: { items: [], pages: 1 } };
  return { next: { url: queue[0], action: "trendsPost", data: { queue: queue.slice(1), items: [], pages: 1 } satisfies TrendData } };
}

/** The post's own numbers and caption from its meta description ("1,234 likes, 56 comments - … : "caption""). */
function fromMeta(): { likes: number | null; comments: number | null; caption: string } {
  const d = document.querySelector<HTMLMetaElement>('meta[property="og:description"], meta[name="description"]')?.content ?? "";
  const likes = /([\d.,]+\s*[KMB]?)\s+likes?\b/i.exec(d);
  const comments = /([\d.,]+\s*[KMB]?)\s+comments?\b/i.exec(d);
  const cap = /:\s*[“"](.*)[”"]\.?\s*$/s.exec(d);
  return { likes: likes ? parseCount(likes[1]) : null, comments: comments ? parseCount(comments[1]) : null, caption: cap ? cap[1] : "" };
}

/** One post: its counts, caption snippet, format, sound and time. */
export async function post(body: TrendBody, ctx: DriverCtx, data: TrendData): Promise<StepResult> {
  const sel = trendPage();
  const panel = () => document.querySelector(sel.postPanel);
  await waitFor(() => document.querySelector(`${sel.postPanel} ${sel.caption}`) || document.querySelector('main video, main img[alt], [role="dialog"] img[alt]') || null, "the post", 20_000, ctx);
  await ctx.pace();
  checkStop("Instagram", CAPTION_SKIP);
  const url = postLink(location.href) ?? "";
  const meta = fromMeta();
  const root = panel() ?? document.body;
  // The post's own counts: the meta first; else the "N likes" line of the post's own action area (a <section>, never a
  // comment's "N likes", which sits in the comment list)
  const sections = [...root.querySelectorAll<HTMLElement>("section")].map((s) => (s.textContent ?? "").replace(/\s+/g, " "));
  const likes = meta.likes ?? sections.map((t) => countBy(t, sel.likesText)).find((n) => n != null) ?? null;
  const views = sections.map((t) => countBy(t, sel.viewsText)).find((n) => n != null) ?? null;
  const comments = meta.comments ?? countBy((root.textContent ?? "").replace(/\s+/g, " "), sel.commentsText);
  const caption = (root.querySelector(sel.caption)?.textContent ?? "").trim() || meta.caption;
  const isReel = /\/reel\//.test(location.pathname);
  const hasVideo = !!root.querySelector("video");
  const carousel = !!root.querySelector('button[aria-label="Next"], [aria-label="Next"][role="button"]') || root.querySelectorAll("ul li img").length > 1;
  const format: TrendFormat = isReel ? "reel" : hasVideo ? "video" : carousel ? "carousel" : "image";
  const sound = root.querySelector<HTMLElement>('a[href*="/reels/audio/"], a[href*="/audio/"]')?.textContent ?? null;
  // the post's own time: the <time> inside the link to this post (comments have their own times)
  const id = /\/(?:p|reel)\/([\w-]+)/.exec(location.pathname)?.[1] ?? "";
  const ownTime = [...root.querySelectorAll<HTMLTimeElement>("time[datetime]")].find((t) => id && (t.closest("a")?.getAttribute("href") ?? "").includes(id)) ?? root.querySelector<HTMLTimeElement>("time[datetime]");
  const items = [...(data.items ?? [])];
  if (url) items.push(keepItem({ url, format, likes, comments, views, caption, sound, postedAt: ownTime?.dateTime ?? null }));
  const pages = (data.pages ?? 1) + 1;
  ctx.progress("read");
  const queue = data.queue ?? [];
  if (queue.length && pages < Math.min(body.maxPages, 6) && items.length < MAX_ITEMS) return { next: { url: queue[0], action: "trendsPost", data: { queue: queue.slice(1), items, pages } satisfies TrendData } };
  return { done: { items, pages } };
}
