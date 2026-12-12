import type { PlatformManifest } from "../types";

/* Coming soon. Values are a first sketch, not checked against the official docs yet (docsCheckedOn = ""). */
export const manifest: PlatformManifest = {
  id: "youtube",
  name: "YouTube",
  icon: "M2.5 17a24 24 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.6 49.6 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24 24 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.6 49.6 0 0 1-16.2 0A2 2 0 0 1 2.5 17 M10 15l5-3-5-3z",
  color: "#FF0033",
  status: "coming_soon",
  order: 40,
  accountTypes: ["channel"],
  accountLabel: "Channel",
  requirements: "A YouTube channel",
  formats: ["video", "reel"],
  text: { maxCaption: 5000, linksClickable: true, textOnlyPosts: false },
  media: { video: { ratios: ["16:9", "9:16"], minSec: 1, maxSec: 43200, maxMB: 262144 } },
  limits: { notes: "Uploads count against a daily API quota." },
  oauth: { scopes: ["youtube.upload"], reviewRequired: true },
  cost: { model: "free" },
  apiGaps: [],
  docsCheckedOn: "",
};
