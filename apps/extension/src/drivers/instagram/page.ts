/* Checks every Instagram driver runs first (language, login, blocks) and the logged-in account's handle. */
import { DriverError, pageText, uiLang } from "../common";
import { INSTAGRAM, type InstagramSelectors } from "./selectors";

export function instagramPage(): InstagramSelectors {
  const sel = INSTAGRAM[uiLang()];
  if (!sel) throw new DriverError("unsupported_language", "Instagram is set to a language the extension can't read yet. Switch Instagram to English and try again.");
  if (sel.blockedUrl.test(location.pathname) || sel.blockedText.test(pageText())) {
    throw new DriverError("blocked_by_platform", "Instagram is asking for a security check or has limited this account. Open Instagram, finish what it asks, then try again.");
  }
  if (document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", "You're not logged in to Instagram in this browser. Log in, then try again.");
  return sel;
}

export const normHandle = (h: string) => h.trim().replace(/^@/, "").toLowerCase();

/** The logged-in account's handle from the nav's profile link (null when it isn't shown). */
export function loggedInHandle(sel: InstagramSelectors): { handle: string; avatar: string | null } | null {
  const img = document.querySelector<HTMLImageElement>(sel.profilePicture);
  const a = img?.closest("a");
  const m = a ? /^\/([\w.]+)\/?$/.exec(new URL(a.getAttribute("href") ?? "", location.href).pathname) : null;
  return m ? { handle: m[1], avatar: img?.src ?? null } : null;
}

export function postIdOf(sel: InstagramSelectors, url: string): string {
  for (const re of sel.postId) {
    const m = re.exec(url);
    if (m) return m[1];
  }
  return url.slice(0, 200);
}
