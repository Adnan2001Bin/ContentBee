import type { PlatformManifest } from "../types";

/* First release (Instagram API with Facebook Login, Graph v27.0). Values checked against Meta's developer docs on
   2026-12-09 and again for B8 on 2026-12-13. Meta's own pages disagree on two values, so the safe one is used:
   the daily limit (50 or 100: plan 50, the live content_publishing_limit decides) and the carousel size (the guide
   says up to 20, its error 2207028 says 2 to 10: plan 10). Images: JPEG only, up to 8 MB, 4:5 to 1.91:1.
   Not stated in the docs (kept as the common understanding): links in captions are not clickable.
   `instagram_manage_insights` is needed for media insights (reach, saves). */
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
  text: { maxCaption: 2200, maxHashtags: 30, hashtagsAdvised: 5, linksClickable: false, textOnlyPosts: false, hookChars: 125 },
  media: {
    // (I1) a photo narrower than 320 px is scaled up by Instagram (it may look blurry); wider than 1440 px is scaled down
    image: { ratios: ["4:5", "1:1", "1.91:1"], maxMB: 8, types: ["jpeg"], minWidth: 320, safe: { top: 0.14, bottom: 0.2, side: 0.06 } },
    carousel: { min: 2, max: 10 },
    video: { ratios: ["9:16"], minSec: 3, maxSec: 900, maxMB: 300, safe: { top: 0.09, bottom: 0.15, right: 0.12, rightFrom: 0.45 } },
    // (V1) the owner's own video per placement (content publishing guide): MOV or MP4, H.264 or HEVC; Reels 3 s to
    // 15 min, up to 300 MB, any shape from 0.01:1 to 10:1 but 9:16 fills the screen (others are cropped or get bars);
    // stories 3–60 s, up to 100 MB. Re-check before App Review (B12).
    videoFormats: {
      reel: { ratios: ["1:100", "10:1"], advised: ["9:16"], minSec: 3, maxSec: 900, maxMB: 300, containers: ["mp4", "mov"], codecs: ["h264", "hevc"] },
      story: { ratios: ["1:100", "10:1"], advised: ["9:16"], minSec: 3, maxSec: 60, maxMB: 100, containers: ["mp4", "mov"], codecs: ["h264", "hevc"] },
    },
  },
  limits: {
    postsPer24h: 50,
    notes:
      "Meta's pages say 50 or 100 API posts per 24 hours; plan for 50 and read the live number from content_publishing_limit. Stories: video 3–60 s, 100 MB. Up to 400 media containers a day.",
  },
  oauth: { scopes: ["instagram_basic", "instagram_content_publish", "instagram_manage_insights", "pages_read_engagement", "pages_show_list"], reviewRequired: true },
  cost: { model: "free", note: "No per-call fee. Needs App Review (Advanced Access) and Business Verification." },
  apiGaps: ["Shopping tags", "Filters", "Story stickers (link, poll, location)", "Music from Instagram's library"],
  docsCheckedOn: "2026-12-13",
  // (X1) the browser route: what the extension's drivers post (apps/extension/src/drivers/instagram)
  routes: ["api", "browser"],
  browser: { formats: ["image", "carousel", "reel"], homeUrl: "https://www.instagram.com/", trends: ["hashtag", "explore", "competitor"], insights: true, comments: true },
  docs: [
    "https://developers.facebook.com/docs/instagram-platform/content-publishing",
    "https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media",
    "https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit",
    "https://developers.facebook.com/docs/instagram-platform/overview",
    "https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights",
    "https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes",
  ],
};
