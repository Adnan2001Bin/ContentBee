/* Facebook page addresses the drivers and the job plan use (no DOM: the service worker imports this too). */

/** The public Page. New-Pages-experience Pages live at profile.php?id=<profile id>; a classic Page's numeric id works
 *  there too. A Page name in the address is used as it is. */
export const pageUrl = (id: string) => (/^\d+$/.test(id) ? `https://www.facebook.com/profile.php?id=${id}` : `https://www.facebook.com/${encodeURIComponent(id)}`);

/** Meta Business Suite's composer for one Page (its asset id): it posts as the Page with no profile switching. */
export const composerUrl = (assetId: string) => `https://business.facebook.com/latest/composer/?asset_id=${encodeURIComponent(assetId)}`;

/** Facebook's "Pages you manage" list. */
export const PAGES_LIST = "https://www.facebook.com/pages/?category=your_pages";

/** (R2) Meta Business Suite's insights for one Page (its asset id; a page id shows "this content isn't available").
 *  Live 2026-12-23: Results `latest/insights/results?asset_id=…` (Views, Viewers, Content interactions, Link clicks,
 *  Visits, Follows); the audience lives at `latest/insights/people?asset_id=…&audience_tab=demographics` (Followers ·
 *  Lifetime; demographics only from 100 followers) — `latest/insights/audience` redirects to the home page. Facebook adds
 *  `business_id` by itself. */
export const insightsUrl = (assetId: string, view: "results" | "people") =>
  view === "results" ? `https://business.facebook.com/latest/insights/results?asset_id=${encodeURIComponent(assetId)}` : `https://business.facebook.com/latest/insights/people?asset_id=${encodeURIComponent(assetId)}&audience_tab=demographics`;

/** (R4 fix 1) Meta Business Suite's inbox, Facebook comments view, for one Page (its asset id): a reply typed there goes
 *  out as the Page with no profile switching (the post page itself acts as the person's own profile). UNVERIFIED path
 *  until the live re-test; the driver stops before typing when the view or the Page can't be confirmed. */
export const commentsInboxUrl = (assetId: string) => `https://business.facebook.com/latest/inbox/facebook?asset_id=${encodeURIComponent(assetId)}`;
