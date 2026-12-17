import type { PlatformManifest } from "../types";

/* Coming soon. Values are a first sketch, not checked against the official docs yet (docsCheckedOn = ""). */
export const manifest: PlatformManifest = {
  id: "tiktok",
  name: "TikTok",
  icon: "M9 18V5l12-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  color: "#111111",
  status: "coming_soon",
  order: 30,
  accountTypes: ["profile"],
  accountLabel: "Account",
  requirements: "A TikTok account (posting needs TikTok's Content Posting API audit)",
  formats: ["video"],
  text: { maxCaption: 2200, linksClickable: false, textOnlyPosts: false },
  media: { video: { ratios: ["9:16"], minSec: 3, maxSec: 600, maxMB: 4096, safe: { top: 0.09, bottom: 0.17, right: 0.13 } } },
  limits: { notes: "Before the API audit, posts can only be private." },
  oauth: { scopes: ["video.publish"], reviewRequired: true },
  cost: { model: "free" },
  apiGaps: [],
  docsCheckedOn: "",
};
