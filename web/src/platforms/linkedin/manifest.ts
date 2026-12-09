import type { PlatformManifest } from "../types";

/* Coming soon. Values are a first sketch, not checked against the official docs yet (docsCheckedOn = ""). */
export const manifest: PlatformManifest = {
  id: "linkedin",
  name: "LinkedIn",
  icon: "M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z M2 9h4v12H2z M4 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4z",
  color: "#0A66C2",
  status: "coming_soon",
  order: 50,
  accountTypes: ["page", "profile"],
  accountLabel: "Company page",
  requirements: "A LinkedIn company page you administer",
  formats: ["text", "image", "carousel", "video"],
  text: { maxCaption: 3000, linksClickable: true, textOnlyPosts: true },
  media: { image: { ratios: ["1:1", "1.91:1", "4:5"], maxMB: 5, types: ["jpeg", "png"] }, carousel: { min: 2, max: 9 }, video: { ratios: ["16:9", "1:1", "9:16"], minSec: 3, maxSec: 1800, maxMB: 5120 } },
  limits: {},
  oauth: { scopes: ["w_organization_social"], reviewRequired: true },
  cost: { model: "free" },
  apiGaps: [],
  docsCheckedOn: "",
};
