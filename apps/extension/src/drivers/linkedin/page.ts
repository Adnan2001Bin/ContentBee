/* What every LinkedIn driver uses: the checks that run first (a UI language we have words for, someone logged in, no
   security check or restriction), names as LinkedIn shows them, and posts by their id. */
import { deepAll, DriverError, uiLang, visible, type Matcher } from "../common";
import { squash } from "../comments-common";
import { LINKEDIN, type LinkedInSelectors } from "./selectors";
import { isProfile } from "./urls";

export type Account = { id: string; name: string; handle: string };

/** The words of the page's headings and alert dialogs (never a post's or comment's text). */
const headings = () => [...document.querySelectorAll<HTMLElement>('h1, h2, [role="heading"], [role="alertdialog"]')].filter((e) => visible(e)).map((e) => squash(e.textContent).slice(0, 200)).join("\n");

export function linkedinPage(): LinkedInSelectors {
  const sel = LINKEDIN[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "LinkedIn is set to a language the extension can't read yet. Switch LinkedIn to English and try again.");
  if (sel.loginUrl.test(location.pathname) || document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", "You're not logged in to LinkedIn in this browser. Log in, then try again.");
  if (sel.blockedUrl.test(location.pathname) || sel.blockedText.test(headings())) {
    throw new DriverError("blocked_by_platform", "LinkedIn is asking for a security check or has limited this account. Open LinkedIn, finish what it asks, then try again.");
  }
  return sel;
}

/** Throws post_gone when LinkedIn says the post isn't there (deleted, or not visible to this account). */
export function checkGone(sel: LinkedInSelectors): void {
  if (sel.goneText.test(headings()) || (!postCards(sel).length && sel.goneText.test(squash(document.querySelector<HTMLElement>('main, [role="main"]')?.innerText).slice(0, 400)))) {
    throw new DriverError("post_gone", "LinkedIn says this post isn't available any more (deleted or hidden), so nothing was read.");
  }
}

/** What a control says, its parts apart ("Start a post" and the line under it) and each only once (LinkedIn repeats
 *  some words for screen readers). */
export function wordsOf(el: Element): string {
  const parts = new Set<string>();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (squash(n.textContent)) parts.add(squash(n.textContent));
  return [...parts].join(" ");
}
/** The visible controls with this label or these words, also inside shadow roots. */
export const controls = (m: Matcher, root: ParentNode = document): HTMLElement[] =>
  deepAll(m.selector, root).filter((el) => {
    if (!visible(el)) return false;
    const label = squash(el.getAttribute("aria-label"));
    return (!!m.aria && !!label && m.aria.test(label)) || (!!m.text && [squash(el.textContent), wordsOf(el)].some((t) => !!t && m.text!.test(t)));
  });

/** Drawn on the page with a real size (LinkedIn keeps empty lists and notices around). */
export function drawn(el: HTMLElement, min = 2): boolean {
  if (!visible(el)) return false;
  const r = el.getBoundingClientRect();
  return r.width >= min && r.height >= min;
}

export const lower = (s: string | null | undefined) => squash(s).toLowerCase();
/** The same name, whatever the case and spacing. */
export const same = (a: string | null | undefined, b: string | null | undefined) => !!lower(a) && lower(a) === lower(b);
/** Whether something in here shows exactly this name by itself (an element or its own text), never as part of a longer
 *  one: "Acme" is not "Acme Test". */
export function showsName(root: HTMLElement, name: string, skip?: HTMLElement): boolean {
  for (const el of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
    if (skip?.contains(el)) continue;
    if (el.childElementCount <= 3 && same(el.textContent, name)) return true;
    if ([...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && same(n.textContent, name))) return true;
  }
  return false;
}

/** The name in the tab's title ("(3) Jane Doe | LinkedIn"; on a Page's admin view "Acme: Page Admin | LinkedIn"). */
export const titleName = (sel: LinkedInSelectors, admin = false) => {
  const t = sel.titleNoise.reduce((v, re) => v.replace(re, ""), document.title);
  return squash(admin ? t.replace(sel.adminTitleNoise, "") : t);
};
/** The name in a picture's description ("Photo of Jane Doe", "Acme logo"). */
export const pictureName = (sel: LinkedInSelectors, alt: string | null | undefined) => squash(sel.pictureNoise.reduce((t, re) => t.replace(re, ""), squash(alt)));

/** Whether a link leads to this account (its profile or its Page, by number or by public name). */
export function linksTo(a: Account, href: string | null | undefined): boolean {
  const m = /\/(in|company|showcase|school)\/([^/?#]+)/.exec(href ?? "");
  if (!m) return false;
  let slug = m[2];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    /* kept as it is */
  }
  if (isProfile(a.id)) return m[1] === "in" && !!a.handle && same(slug, a.handle);
  return m[1] !== "in" && (slug === a.id || (!!a.handle && same(slug, a.handle)));
}

/* ---------- posts ---------- */

/** "urn:li:share:123" from an attribute or a link, "" when there is none. */
export function urnIn(sel: LinkedInSelectors, value: string | null | undefined): string {
  let v = value ?? "";
  try {
    v = decodeURIComponent(v);
  } catch {
    /* kept as it is */
  }
  const m = sel.postUrn.map((re) => re.exec(v)).find(Boolean);
  return m ? `urn:li:${m[1]}:${m[2]}` : "";
}
/** The number of a post's id. */
export const urnNumber = (urn: string) => /(\d+)$/.exec(urn)?.[1] ?? "";

/** When LinkedIn made this id (its numbers carry the time), in milliseconds; null when it can't be read. */
export function idTime(id: string): number | null {
  if (!/^\d{10,30}$/.test(id)) return null;
  const ms = Number(BigInt(id) >> 22n);
  return ms > Date.UTC(2010, 0, 1) && ms < Date.UTC(2100, 0, 1) ? ms : null;
}

export type Card = { el: HTMLElement; urn: string };

/** The posts the page shows, in page order: the containers that carry a post's id, else the parts of the page around a
 *  link to a post. */
export function postCards(sel: LinkedInSelectors): Card[] {
  const own = (el: HTMLElement) => {
    for (const a of sel.urnAttributes) {
      const v = el.getAttribute(a) ?? "";
      if (!v.includes("comment")) {
        const urn = urnIn(sel, v);
        if (urn) return urn;
      }
    }
    return "";
  };
  const marked = deepAll(sel.urnAttributes.map((a) => `[${a}*="urn:li:"]`).join(", "));
  const cards: Card[] = [];
  for (const el of marked) {
    const urn = own(el);
    if (urn && !cards.some((c) => c.el.contains(el))) cards.push({ el, urn });
  }
  if (cards.length) return cards;
  for (const a of deepAll<HTMLAnchorElement>(sel.postLink)) {
    const urn = urnIn(sel, a.getAttribute("href"));
    if (!urn) continue;
    const el = a.closest<HTMLElement>('[role="article"], article, [role="listitem"], li, [role="row"], tr') ?? a.parentElement?.parentElement ?? a;
    if (!cards.some((c) => c.el === el || c.el.contains(el))) cards.push({ el, urn });
  }
  return cards;
}
