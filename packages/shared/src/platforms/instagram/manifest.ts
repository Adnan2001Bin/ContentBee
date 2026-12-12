import type { PlatformManifest } from "../types";

/* First release (Instagram API with Facebook Login). Values checked against Meta's developer docs on 2026-12-09.
   Not stated in the docs (kept as the common understanding): links in captions are not clickable; a carousel needs at least 2 items. */
export const manifest: PlatformManifest = {
  id: "instagram",
  name: "Instagram",
  icon: "M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5z M16 11.4A4 4 0 1 1 12.6 8 4 4 0 0 1 16 11.4z M17.5 6.5h.01",
  color: "#E1306C",
  iconBackground: "linear-gradient(45deg,#F9A825,#E1306C 50%,#7B3FE4)",
  status: "enabled",
  order: 20,
  accountTypes: ["business_profile"],
  accountLabel: "Professional account",
  requirements: "A Professional (Business or Creator) account linked to a Facebook Page",
  formats: ["image", "carousel", "reel", "story"],
  text: { maxCaption: 2200, maxHashtags: 30, hashtagsAdvised: 5, linksClickable: false, textOnlyPosts: false },
  media: {
    image: { ratios: ["4:5", "1:1", "1.91:1"], maxMB: 8, types: ["jpeg"] },
    carousel: { min: 2, max: 20 },
    video: { ratios: ["9:16"], minSec: 3, maxSec: 900, maxMB: 300 },
  },
  limits: {
    postsPer24h: 50,
    notes:
      "Meta's pages say 50 or 100 API posts per 24 hours; plan for 50 and read the live number from content_publishing_limit. Stories: video 3–60 s, 100 MB. Up to 400 media containers a day.",
  },
  oauth: { scopes: ["instagram_basic", "instagram_content_publish", "pages_read_engagement", "pages_show_list"], reviewRequired: true },
  cost: { model: "free", note: "No per-call fee. Needs App Review (Advanced Access) and Business Verification." },
  apiGaps: ["Shopping tags", "Filters", "Story stickers (link, poll, location)", "Music from Instagram's library"],
  docsCheckedOn: "2026-12-09",
  docs: [
    "https://developers.facebook.com/docs/instagram-platform/content-publishing",
    "https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media",
    "https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit",
    "https://developers.facebook.com/docs/instagram-platform/overview",
  ],
};
