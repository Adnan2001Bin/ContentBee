/* LinkedIn post results: the numbers the post's own page shows (reactions, comments, reposts, and impressions when
   LinkedIn shows them to the account). When the post's page has no impressions, one more own page is opened for them:
   the Page's list of its posts (admin view), or the analytics page the post links to. Only numbers leave the page, read
   inside our own post, never in its comments. A deleted post says so (post_gone). */
import { parseCount } from "../../lib/numbers";
import { onPlatform } from "../../lib/hosts";
import { absUrl, deepAll, visible, waitFor, type DriverCtx, type StepResult } from "../common";
import { squash } from "../comments-common";
import { checkGone, linkedinPage, postCards, urnIn, type Account, type Card } from "./page";
import type { LinkedInSelectors } from "./selectors";
import { isProfile, postListUrls } from "./urls";

export const DRIVER_VERSION = "linkedin.metrics@2";

type Body = { account: Account; url: string };
type Numbers = { likes?: number; comments?: number; shares?: number; views?: number };
type Data = { read: Numbers; urn: string };

/** The post the page is about: the card with the id in the address, else the first one. */
export function mainCard(sel: LinkedInSelectors, urn: string): Card | null {
  const cards = postCards(sel);
  return cards.find((c) => c.urn === urn) ?? cards[0] ?? null;
}
/** The post is on the page: its card, or the page's main part with the post's own Like and Comment buttons (the newer
 *  page, 2026-12, has no card marks and labels its Like button "Reaction button state: …"). */
export function postRoot(sel: LinkedInSelectors, url: string): HTMLElement | null {
  const card = mainCard(sel, urnIn(sel, url));
  if (card) return card.el;
  const main = document.querySelector<HTMLElement>('main, [role="main"]');
  const buttons = main ? [...main.querySelectorAll<HTMLElement>('button, [role="button"]')].filter((b) => visible(b)).map((b) => squash(b.getAttribute("aria-label") || b.textContent)) : [];
  return main && buttons.some((t) => /^(?:(?:react )?like\b|reaction button\b)/i.test(t)) && buttons.some((t) => /^comment\b/i.test(t)) ? main : null;
}

/** A count the post says by itself, in a label or a short text of its own ("12 reactions"), outside its comments. */
function count(sel: LinkedInSelectors, root: HTMLElement, patterns: RegExp[]): number | undefined {
  const els = [root, ...root.querySelectorAll<HTMLElement>("*")].filter((e) => !e.closest(sel.comment));
  for (const re of patterns) {
    for (const el of els) {
      for (const t of [squash(el.getAttribute("aria-label")), el.childElementCount <= 4 ? squash(el.textContent) : ""]) {
        if (!t || t.length > 80) continue;
        const n = parseCount(re.exec(t)?.[1]);
        if (n !== null) return n;
      }
    }
  }
  return undefined;
}

function read(sel: LinkedInSelectors, root: HTMLElement): Numbers {
  const others = count(sel, root, [sel.reactionsOthers]);
  const out: Numbers = {
    likes: count(sel, root, sel.reactions) ?? (others === undefined ? undefined : others + 1),
    comments: count(sel, root, sel.comments),
    shares: count(sel, root, sel.reposts),
    views: count(sel, root, sel.impressions),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

export async function metrics(body: Body, ctx: DriverCtx): Promise<StepResult> {
  const sel = linkedinPage();
  const root = await waitFor(
    () => {
      checkGone(sel);
      return postRoot(sel, body.url);
    },
    "the post",
    20_000,
    ctx,
  );
  await ctx.pace();
  const now = read(sel, root);
  ctx.progress(now.views === undefined ? "read_no_impressions" : "read");
  if (now.views !== undefined) return { done: now };
  const urn = mainCard(sel, urnIn(sel, body.url))?.urn || urnIn(sel, body.url);
  const link = deepAll<HTMLAnchorElement>(sel.analyticsLink).map((a) => absUrl(a.getAttribute("href") ?? "")).find((u) => onPlatform(u, "linkedin"));
  const url = isProfile(body.account.id) ? link : postListUrls(body.account)[0];
  return url ? { next: { url, action: "metricsViews", data: { read: now, urn } satisfies Data } } : { done: now };
}

/** The post's impressions on the Page's own list of posts, or on the post's analytics page. Missing = not shown: the
 *  other numbers still count. */
export async function views(body: Body, ctx: DriverCtx, data: Data): Promise<StepResult> {
  const sel = linkedinPage();
  const at = () => {
    if (isProfile(body.account.id)) return document.querySelector<HTMLElement>('main, [role="main"]');
    return postCards(sel).find((c) => c.urn === data.urn)?.el ?? null;
  };
  const n = await waitFor(
    () => {
      const root = at();
      const v = root ? count(sel, root, sel.impressions) : undefined;
      return v === undefined ? null : { v };
    },
    "the post's impressions",
    12_000,
    ctx,
  ).catch(() => null);
  ctx.progress(n ? "impressions_read" : "impressions_not_shown");
  return { done: { ...data.read, ...(n ? { views: n.v } : {}) } };
}
