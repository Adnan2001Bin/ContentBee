/* Checks every Facebook driver runs first: a UI language we have selectors for, someone logged in, no block or
   security check. */
import { DriverError, find, pageText, uiLang } from "../common";
import { FACEBOOK, type FacebookSelectors } from "./selectors";

export function facebookPage(): FacebookSelectors {
  const lang = uiLang();
  const sel = FACEBOOK[lang];
  if (!sel) throw new DriverError("unsupported_language", "Facebook is set to a language the extension can't read yet. Switch Facebook to English and try again.");
  if (sel.blockedUrl.test(location.pathname) || sel.blockedText.test(pageText())) {
    throw new DriverError("blocked_by_platform", "Facebook is asking for a security check or has limited this account. Open Facebook, finish what it asks, then try again.");
  }
  if (document.querySelector(sel.loginPassword)) throw new DriverError("not_logged_in", "You're not logged in to Facebook in this browser. Log in, then try again.");
  return sel;
}

/** Facebook asks some people to switch into their Page before posting as it. */
export function needsSwitch(sel: FacebookSelectors): boolean {
  return !!find(sel.switchToPage);
}

export function postIdOf(sel: FacebookSelectors, url: string): string {
  for (const re of sel.postId) {
    const m = re.exec(url);
    if (m) return m[1];
  }
  return url.slice(0, 200);
}
