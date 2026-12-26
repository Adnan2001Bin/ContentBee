/* (R1) What every trend-reading driver shares (inside the platform's page). Read only: these drivers open pages and
   scroll; they never click, like, follow, comment or type. They keep only a post's link, its format, its counts, a short
   caption snippet (mentions removed), its hashtags, a sound name and its time: never who liked or commented, never
   comment text, never other people's profile data. Any check, warning, login page or block stops the read at once
   ("checkpoint"), and ContentBee stops trend reading on that platform until the owner resumes it. */
import { BRAND } from "@contentbee/shared/brand";
import { cleanSnippet, cleanSound, hashtagsIn, stopSign } from "@contentbee/shared/rules/trend-page";
import { DriverError, sleep } from "./common";

export type TrendFormat = "image" | "carousel" | "video" | "reel" | "text";
export type TrendItemOut = { url: string; format: TrendFormat; likes?: number; comments?: number; views?: number; snippet: string; hashtags: string[]; sound?: string; postedAt?: string };
export type TrendBody = { platform: "facebook" | "instagram"; target: { kind: "hashtag" | "explore" | "competitor"; value: string }; maxPages: number };
/** What one step hands the next (kept by the service worker between pages). */
export type TrendData = { queue?: string[]; items?: TrendItemOut[]; pages?: number };

export const MAX_ITEMS = 30;

/** The text of the page's dialogs and headings only (a post's caption never stops a read: `skip` names where the
 *  caption sits, e.g. Instagram's post h1). */
function stopText(skip?: string): string {
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], h1, h2, h3, [role="heading"]')]
    .filter((e) => !(skip && e.matches(skip)))
    .map((e) => {
      // a dialog holding a post (Instagram opens posts in one) counts only by its own headings, not its caption
      if (e.matches('[role="dialog"]') && e.querySelector("article, video, img[alt]")) return [...e.querySelectorAll("h2, h3")].map((h) => h.textContent ?? "").join(" ").slice(0, 300);
      return (e.textContent ?? "").slice(0, 300);
    })
    .join("\n");
}

/** Stops the read when the page is a check, warning, login page or block. */
export function checkStop(name: string, skip?: string): void {
  const sign = stopSign(location.pathname + location.search, stopText(skip));
  if (sign) throw new DriverError("checkpoint", `${name} showed a check, a warning or a login page, so ${BRAND.name} stopped reading trends there. Open ${name} in this browser, finish what it asks, then press Resume in ${BRAND.name} (Settings → Trend reading).`);
}

/** One post as kept (every field cleaned here, and again on the server). */
export function keepItem(i: { url: string; format: TrendFormat; likes?: number | null; comments?: number | null; views?: number | null; caption: string; sound?: string | null; postedAt?: string | null }): TrendItemOut {
  const out: TrendItemOut = { url: i.url, format: i.format, snippet: cleanSnippet(i.caption), hashtags: hashtagsIn(i.caption) };
  if (i.likes != null && i.likes >= 0) out.likes = i.likes;
  if (i.comments != null && i.comments >= 0) out.comments = i.comments;
  if (i.views != null && i.views >= 0) out.views = i.views;
  const sound = cleanSound(i.sound);
  if (sound) out.sound = sound;
  if (i.postedAt && !Number.isNaN(Date.parse(i.postedAt))) out.postedAt = new Date(i.postedAt).toISOString();
  return out;
}

/** A person scrolling down a little: a few screens, with pauses (no clicks). */
export async function scrollSome(times: number, pause: () => Promise<void>): Promise<void> {
  for (let i = 0; i < times; i++) {
    window.scrollBy({ top: Math.round(innerHeight * (0.6 + Math.random() * 0.5)), behavior: "smooth" });
    await pause();
    await sleep(200);
  }
}

/** A link as kept: https on the platform, no query except the ids a post link needs, no fragment. */
export function postLink(href: string, keepParams: string[] = []): string | null {
  try {
    const u = new URL(href, location.href);
    if (u.protocol !== "https:") return null;
    const params = new URLSearchParams();
    for (const k of keepParams) {
      const v = u.searchParams.get(k);
      if (v) params.set(k, v);
    }
    const q = params.toString();
    return `${u.origin}${u.pathname}${q ? `?${q}` : ""}`.slice(0, 500);
  } catch {
    return null;
  }
}
