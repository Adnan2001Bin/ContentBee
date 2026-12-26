import type { PlatformManifest } from "../types";
import { BRAND } from "../../brand";

/* First release (Facebook Pages, Graph API v27.0). Values checked against Meta's developer docs on 2026-12-09 and
   again for B8 on 2026-12-13 (Pages API posts/photos/videos, Reels publishing, Page stories, Page post insights).
   Not stated in the docs (kept as common values): post text up to 63,206 characters, up to 10 photos in a multi-photo
   post, and the size limit for ordinary Page videos. `read_insights` is needed for the post insights (reach). */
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
  text: { maxCaption: 63206, hashtagsAdvised: 3, linksClickable: true, textOnlyPosts: true, hookChars: 125 },
  media: {
    image: { ratios: ["9:16", "4:5", "1:1", "1.91:1"], maxMB: 10, types: ["jpeg", "png", "gif", "bmp", "tiff"], safe: { top: 0.14, bottom: 0.2, side: 0.06 } },
    carousel: { min: 2, max: 10 },
    video: { ratios: ["9:16"], minSec: 3, maxSec: 90, maxMB: 1024, safe: { top: 0.09, bottom: 0.15, right: 0.12, rightFrom: 0.45 } },
    // (V1) the owner's own video per placement. Reels: 9:16, 3–90 s (Reels publishing guide); feed videos: up to
    // 240 minutes and 10 GB, any shape from 9:16 to 16:9; stories: 9:16, 3–60 s. The story file size is not stated
    // (kept as the Reels one). Re-check before App Review (B12).
    videoFormats: {
      reel: { ratios: ["9:16"], minSec: 3, maxSec: 90, maxMB: 1024, containers: ["mp4", "mov"], codecs: ["h264", "hevc", "vp9", "av1"] },
      video: { ratios: ["9:16", "16:9"], minSec: 1, maxSec: 14400, maxMB: 10240, containers: ["mp4", "mov"], codecs: ["h264", "hevc", "vp9", "av1"] },
      story: { ratios: ["9:16"], minSec: 3, maxSec: 60, maxMB: 1024, containers: ["mp4", "mov"], codecs: ["h264", "hevc"] },
    },
  },
  limits: { notes: "Reels: 30 API posts per 24 hours. Scheduled posts must be 10 minutes to 30 days ahead. Stories: video 3–60 s." },
  oauth: { scopes: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "read_insights"], reviewRequired: true },
  cost: { model: "free", note: "No per-call fee. Needs App Review and Business Verification." },
  apiGaps: [`Editing posts made outside ${BRAND.name}`, "Reusing media from an earlier post in a story", "Music from Facebook's library"],
  docsCheckedOn: "2026-12-13",
  // (X1) the browser route: what the extension's drivers post (apps/extension/src/drivers/facebook)
  routes: ["api", "browser"],
  browser: { formats: ["text", "image", "carousel", "video", "reel"], homeUrl: "https://www.facebook.com/", trends: ["competitor"], insights: true, comments: true },
  docs: [
    "https://developers.facebook.com/docs/pages-api/posts",
    "https://developers.facebook.com/docs/graph-api/reference/page/photos/",
    "https://developers.facebook.com/docs/video-api/guides/reels-publishing",
    "https://developers.facebook.com/docs/page-stories-api",
    "https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow",
    "https://developers.facebook.com/docs/graph-api/reference/v27.0/insights",
  ],
};
