/* Facebook page addresses the drivers and the job plan use (no DOM: the service worker imports this too). */

/** The public Page. New-Pages-experience Pages live at profile.php?id=<profile id>; a classic Page's numeric id works
 *  there too. A Page name in the address is used as it is. */
export const pageUrl = (id: string) => (/^\d+$/.test(id) ? `https://www.facebook.com/profile.php?id=${id}` : `https://www.facebook.com/${encodeURIComponent(id)}`);

/** Meta Business Suite's composer for one Page (its asset id): it posts as the Page with no profile switching. */
export const composerUrl = (assetId: string) => `https://business.facebook.com/latest/composer/?asset_id=${encodeURIComponent(assetId)}`;

/** Facebook's "Pages you manage" list. */
export const PAGES_LIST = "https://www.facebook.com/pages/?category=your_pages";
