import type { PlatformManifest } from "../types";

/* Dev/test only: a fake platform the contract tests and demos can use. Never shown to owners. */
export const manifest: PlatformManifest = {
  id: "mock",
  name: "Mock",
  icon: "M12 2l8.66 5v10L12 22l-8.66-5V7z",
  color: "#7C5CFA",
  status: "enabled",
  order: 999,
  accountTypes: ["page"],
  accountLabel: "Test page",
  requirements: "Nothing: this platform is fake",
  formats: ["text", "image", "carousel", "video", "reel", "story"],
  text: { maxCaption: 500, maxHashtags: 10, hashtagsAdvised: 3, linksClickable: true, textOnlyPosts: true },
  media: {
    image: { ratios: ["1:1", "4:5", "9:16"], maxMB: 8, types: ["jpeg", "png"] },
    carousel: { min: 2, max: 10 },
    video: { ratios: ["9:16"], minSec: 3, maxSec: 90, maxMB: 100, safe: { top: 0.09, bottom: 0.15, right: 0.12 } },
  },
  limits: { postsPer24h: 50 },
  oauth: { scopes: ["mock.publish"], reviewRequired: false },
  cost: { model: "free" },
  apiGaps: ["Music (assisted posting only)"],
  docsCheckedOn: "2026-12-09",
};
