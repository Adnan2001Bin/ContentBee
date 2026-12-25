/* The accounts the logged-in person can post as on LinkedIn: the Company Pages they manage and their own profile.
   Three kinds of pages, one after the other: the home page (its side list, its "Manage" box and the "Me" menu link to
   each Page), the person's own profile (its address and name), and each Page's admin view (its number, exact name and
   picture; LinkedIn sends anyone who doesn't manage it away). Nothing else on those pages is read. */
import { avatarOk } from "../../lib/hosts";
import { click, deepAll, visible, waitFor, type DriverCtx, type StepResult } from "../common";
import { madeId, squash } from "../comments-common";
import { controls, linkedinPage, pictureName, same, showsName, titleName } from "./page";
import type { LinkedInSelectors } from "./selectors";
import { ME, pageUrl, profileId } from "./urls";

export const DRIVER_VERSION = "linkedin.accounts@2";

type Page = { id: string; name: string };
type Found = { platform: "linkedin"; id: string; name: string; handle: string; type: "page" | "profile"; avatarUrl?: string };
type Data = { pages: Page[]; found: Found[]; i: number };

/** The most Pages opened in one look; any more are listed with the name LinkedIn's own menu shows. */
const MAX_PAGES = 5;
/** Titles that say nothing about whose page it is. */
const NO_NAME = /^(?:linkedin|profile|feed|home|page|loading\W*)?$/i;

/** In the home page's "Manage" box: its first line is the box's heading (a few levels up from the link). */
function inManageBox(sel: LinkedInSelectors, a: Element): boolean {
  let e: Element | null = a.parentElement;
  for (let i = 0; e && i < 8; i++, e = e.parentElement) {
    // the first words in it (its first leaf with text), so it works without layout too
    const leaf = [...e.querySelectorAll<HTMLElement>("*")].find((c) => !c.childElementCount && squash(c.textContent));
    const first = squash(leaf?.textContent);
    if (sel.manageHeading.test(first)) return true;
  }
  return false;
}

/** The Pages the page links to (their admin view, or their own address in the "Manage" box), with the name next to
 *  the link when it has one. */
function managed(sel: LinkedInSelectors): Page[] {
  const out = new Map<string, string>();
  for (const a of deepAll<HTMLAnchorElement>('a[href*="/company/"]')) {
    // never from a post or an ad in the feed
    if (a.closest('[data-urn], [data-id], [role="article"], article')) continue;
    const href = a.getAttribute("href") ?? "";
    const id = sel.adminHref.exec(href)?.[1] ?? (inManageBox(sel, a) ? sel.pageHref.exec(href)?.[1] : undefined);
    if (!id) continue;
    const words = [squash(a.textContent), ...[...a.querySelectorAll<HTMLElement>("*")].filter((e) => !e.childElementCount).map((e) => squash(e.textContent)), pictureName(sel, a.querySelector("img[alt]")?.getAttribute("alt"))];
    const name = words.map((w) => w.replace(sel.pagePrefix, "")).find((w) => w && w.length <= 100 && !sel.notAName.test(w)) ?? "";
    out.set(id, out.get(id) || name);
  }
  return [...out].map(([id, name]) => ({ id, name }));
}

export async function accounts(_body: unknown, ctx: DriverCtx): Promise<StepResult> {
  const sel = linkedinPage();
  await waitFor(() => document.querySelector('main, [role="main"]'), "your LinkedIn home page", 20_000, ctx);
  await ctx.pace();
  const seen = managed(sel);
  // the "Me" menu lists every Page the person manages; the side list may show only some
  const me = controls(sel.meMenu)[0];
  if (me) {
    const before = seen.length;
    click(me);
    await waitFor(() => managed(sel).length > before, "the Pages in the Me menu", 3_000, ctx).catch(() => false);
    for (const p of managed(sel)) {
      const have = seen.find((s) => s.id === p.id);
      if (!have) seen.push(p);
      else if (!have.name) have.name = p.name;
    }
    click(me);
  }
  ctx.progress(`pages_listed:${seen.length}`);
  return { next: { url: ME, action: "accountsMe", data: { pages: seen.slice(0, 50), found: [], i: 0 } satisfies Data } };
}

const pictureOf = (sel: LinkedInSelectors, name: string): { avatarUrl?: string } => {
  const img = deepAll<HTMLImageElement>("img[src][alt]").find((i) => same(pictureName(sel, i.alt), name) && avatarOk(i.src));
  return img ? { avatarUrl: img.src.slice(0, 1000) } : {};
};

/** The next Page's admin view, or the whole answer after the last one. */
function next(data: Data): StepResult {
  if (data.i < Math.min(data.pages.length, MAX_PAGES)) return { next: { url: pageUrl(data.pages[data.i].id), action: "accountsPage", data } };
  const rest = data.pages.slice(MAX_PAGES).filter((p) => p.name && /^\d+$/.test(p.id)).map((p): Found => ({ platform: "linkedin", id: p.id, name: p.name, handle: "", type: "page" }));
  // Pages first: a business posts as its Page more often than as a person
  const found = [...data.found.filter((f) => f.type === "page"), ...rest, ...data.found.filter((f) => f.type === "profile")];
  return { done: { accounts: found, loggedIn: { linkedin: true } } };
}

/** /in/me/ leads to the person's own profile: its public name is in the address. */
export async function accountsMe(_body: unknown, ctx: DriverCtx, data: Data): Promise<StepResult> {
  const sel = linkedinPage();
  const slugOf = () => {
    const m = /^\/in\/([^/]+)/.exec(location.pathname);
    if (!m || m[1].toLowerCase() === "me") return "";
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return m[1];
    }
  };
  const nameOf = () => {
    const title = titleName(sel);
    if (NO_NAME.test(title)) return "";
    // a heading the title starts with is the exact name (a title may go on with a headline)
    const heads = [...document.querySelectorAll<HTMLElement>("h1, h2")].filter((h) => visible(h)).map((h) => squash(h.textContent));
    return heads.find((h) => h && title.toLowerCase().startsWith(h.toLowerCase())) ?? title;
  };
  const me = await waitFor(() => (slugOf() && nameOf() ? { slug: slugOf(), name: nameOf() } : null), "your own profile", 20_000, ctx).catch(() => null);
  const found = [...data.found];
  if (me) {
    // a public name in another script can't be an id: a short number made from it stands in (the handle keeps it)
    const id = profileId(/^[\w.-]{1,90}$/.test(me.slug) ? me.slug : madeId(me.slug, me.slug));
    found.push({ platform: "linkedin", id, name: me.name.slice(0, 200), handle: me.slug.slice(0, 100), type: "profile", ...pictureOf(sel, me.name) });
  }
  ctx.progress(me ? "profile_read" : "profile_unknown");
  await ctx.pace();
  return next({ ...data, found });
}

/** One Page's admin view: only someone who manages the Page gets to see it. */
export async function accountsPage(_body: unknown, ctx: DriverCtx, data: Data): Promise<StepResult> {
  const sel = linkedinPage();
  const want = data.pages[data.i];
  const idHere = () => sel.adminHref.exec(location.pathname)?.[1] ?? "";
  const nameOf = () => {
    const title = titleName(sel, true);
    if (!NO_NAME.test(title) && showsName(document.body, title)) return title;
    return want.name && showsName(document.body, want.name) ? want.name : "";
  };
  const page = await waitFor(() => (idHere() && nameOf() ? { id: idHere(), name: nameOf() } : null), "the Page's admin view", 12_000, ctx).catch(() => null);
  const found = [...data.found];
  if (page) {
    // the Page's number, also when LinkedIn shows its public name in the address
    const number = /^\d+$/.test(page.id) ? page.id : (deepAll<HTMLAnchorElement>('a[href*="/company/"]').map((a) => sel.adminHref.exec(a.getAttribute("href") ?? "")?.[1] ?? "").find((id) => /^\d+$/.test(id)) ?? page.id);
    const pub = /\/company\/([^/?#]+)/.exec(document.querySelector<HTMLAnchorElement>(sel.memberView)?.getAttribute("href") ?? "")?.[1] ?? "";
    const handle = /^\d*$/.test(pub) ? (/^\d+$/.test(page.id) ? (/^\d+$/.test(want.id) ? "" : want.id) : page.id) : pub;
    if (!found.some((f) => f.id === number)) found.push({ platform: "linkedin", id: number, name: page.name.slice(0, 200), handle: handle.slice(0, 100), type: "page", ...pictureOf(sel, page.name) });
  }
  ctx.progress(page ? `page_read_${data.i + 1}` : `page_not_managed_${data.i + 1}`);
  await ctx.pace();
  return next({ ...data, found, i: data.i + 1 });
}
