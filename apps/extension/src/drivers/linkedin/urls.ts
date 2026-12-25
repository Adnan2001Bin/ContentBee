/* The LinkedIn pages the drivers open (no DOM: the service worker uses these too). An account is a Company Page (its
   number) or the person's own profile (`in:<public name>`); LinkedIn's admin view of a Page posts as that Page. */
const HOME = "https://www.linkedin.com";
const PROFILE = "in:";

export type LinkedInAccount = { id: string; handle: string };

export const FEED = `${HOME}/feed/`;
/** Sends the logged-in person to their own profile. */
export const ME = `${HOME}/in/me/`;

export const isProfile = (id: string) => id.startsWith(PROFILE);
export const profileId = (id: string) => `${PROFILE}${id}`;

/** The public name in the profile's address. */
const slugOf = (a: LinkedInAccount) => encodeURIComponent(a.handle || a.id.slice(PROFILE.length));

export const adminUrl = (page: string) => `${HOME}/company/${encodeURIComponent(page)}/admin/dashboard/`;
/** A Page's own address: for someone who manages it, LinkedIn sends it on to the Page's admin view (by number). */
export const pageUrl = (page: string) => (/^\d+$/.test(page) ? adminUrl(page) : `${HOME}/company/${encodeURIComponent(page)}/`);
const publishedUrl = (page: string) => `${HOME}/company/${encodeURIComponent(page)}/admin/page-posts/published/`;

/** Where a new post is written. The parameter asks LinkedIn to open the post window by itself (not documented; the
 *  driver presses "Start a post" when it doesn't). */
export const composerUrl = (a: LinkedInAccount) => (isProfile(a.id) ? `${FEED}?shareActive=true` : `${publishedUrl(a.id)}?share=true`);

/** Where the account's own newest posts are listed, best page first. */
export const postListUrls = (a: LinkedInAccount): string[] =>
  isProfile(a.id) ? [`${HOME}/in/${slugOf(a)}/recent-activity/all/`] : [publishedUrl(a.id), `${HOME}/company/${encodeURIComponent(a.id)}/posts/?feedView=all&viewAsMember=true`];

/** A post's own page, by its id. */
export const postUrl = (urn: string) => `${FEED}update/${urn}/`;

/** The same post page, opened as the Page when the account is one (LinkedIn's own links carry this; the driver still
 *  checks who a reply would go out as). */
export function asPage(url: string, a: LinkedInAccount): string {
  if (isProfile(a.id) || !/^\d+$/.test(a.id)) return url;
  const u = new URL(url);
  u.searchParams.set("actorCompanyId", a.id);
  return u.href;
}
