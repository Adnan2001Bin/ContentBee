import type { PlatformManifest } from "../types";

/* Coming soon. Values are a first sketch, not checked against the official docs yet (docsCheckedOn = ""). */
export const manifest: PlatformManifest = {
  id: "pinterest",
  name: "Pinterest",
  icon: "M12 17v5 M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9A2 2 0 0 1 15 10.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
  color: "#E60023",
  status: "coming_soon",
  order: 70,
  accountTypes: ["board"],
  accountLabel: "Board",
  requirements: "A Pinterest business account",
  formats: ["image", "video"],
  text: { maxCaption: 500, linksClickable: true, textOnlyPosts: false },
  media: { image: { ratios: ["2:3", "1:1"], maxMB: 20, types: ["jpeg", "png"] }, video: { ratios: ["2:3", "9:16", "1:1"], minSec: 4, maxSec: 900, maxMB: 2048 } },
  limits: {},
  oauth: { scopes: ["pins:write", "boards:read"], reviewRequired: true },
  cost: { model: "free" },
  apiGaps: [],
  docsCheckedOn: "",
};
