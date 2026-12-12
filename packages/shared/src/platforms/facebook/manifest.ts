import type { PlatformManifest } from "../types";

/* First release (Facebook Pages, Graph API). Values checked against Meta's developer docs on 2026-12-09.
   Not stated in the docs (kept as common values, re-check in Phase 3): post text up to 63,206 characters,
   up to 10 photos in a multi-photo post, and the size limit for ordinary Page videos. */
export const manifest: PlatformManifest = {
  id: "facebook",
  name: "Facebook",
  icon: "M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z",
  color: "#1877F2",
  status: "enabled",
  order: 10,
  accountTypes: ["page"],
  accountLabel: "Page",
  requirements: "A Facebook Page you manage",
  formats: ["text", "image", "carousel", "video", "reel", "story"],
  text: { maxCaption: 63206, hashtagsAdvised: 3, linksClickable: true, textOnlyPosts: true },
  media: {
    image: { ratios: ["9:16", "4:5", "1:1", "1.91:1"], maxMB: 10, types: ["jpeg", "png", "gif", "bmp", "tiff"] },
    carousel: { min: 2, max: 10 },
    video: { ratios: ["9:16"], minSec: 3, maxSec: 90, maxMB: 1024 },
  },
  limits: { notes: "Reels: 30 API posts per 24 hours. Scheduled posts must be 10 minutes to 30 days ahead. Stories: video 3–60 s." },
  oauth: { scopes: ["pages_show_list", "pages_read_engagement", "pages_manage_posts"], reviewRequired: true },
  cost: { model: "free", note: "No per-call fee. Needs App Review and Business Verification." },
  apiGaps: ["Editing posts made outside ContentBee", "Reusing media from an earlier post in a story", "Music from Facebook's library"],
  docsCheckedOn: "2026-12-09",
  docs: [
    "https://developers.facebook.com/docs/pages-api/posts",
    "https://developers.facebook.com/docs/graph-api/reference/page/photos/",
    "https://developers.facebook.com/docs/video-api/guides/reels-publishing",
    "https://developers.facebook.com/docs/page-stories-api",
  ],
};
