import type { PlatformManifest } from "../types";

/* Coming soon. Values are a first sketch, not checked against the official docs yet (docsCheckedOn = ""). */
export const manifest: PlatformManifest = {
  id: "x",
  name: "X",
  icon: "M18 6 6 18 M6 6l12 12",
  color: "#0F0F0F",
  status: "coming_soon",
  order: 80,
  accountTypes: ["profile"],
  accountLabel: "Profile",
  requirements: "An X account",
  formats: ["text", "image", "video"],
  text: { maxCaption: 280, linksClickable: true, textOnlyPosts: true },
  media: { image: { ratios: ["16:9", "1:1"], maxMB: 5, types: ["jpeg", "png", "gif"] }, video: { ratios: ["16:9", "1:1"], minSec: 1, maxSec: 140, maxMB: 512 } },
  limits: {},
  oauth: { scopes: ["tweet.write"], reviewRequired: false },
  cost: { model: "per_post", note: "Paid pay-per-use API (about $0.015 a post, checked 2026-12-07)." },
  apiGaps: [],
  docsCheckedOn: "",
};
