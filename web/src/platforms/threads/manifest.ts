import type { PlatformManifest } from "../types";

/* Coming soon. Values are a first sketch, not checked against the official docs yet (docsCheckedOn = ""). */
export const manifest: PlatformManifest = {
  id: "threads",
  name: "Threads",
  icon: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8",
  color: "#101010",
  status: "coming_soon",
  order: 60,
  accountTypes: ["profile"],
  accountLabel: "Profile",
  requirements: "A Threads profile",
  formats: ["text", "image", "carousel", "video"],
  text: { maxCaption: 500, linksClickable: true, textOnlyPosts: true },
  media: {
    image: { ratios: ["1:1", "4:5", "9:16", "1.91:1"], maxMB: 8, types: ["jpeg", "png"] },
    carousel: { min: 2, max: 20 },
    video: { ratios: ["9:16", "1:1", "16:9"], minSec: 1, maxSec: 300, maxMB: 1024 },
  },
  limits: {},
  oauth: { scopes: ["threads_basic", "threads_content_publish"], reviewRequired: true },
  cost: { model: "free" },
  apiGaps: [],
  docsCheckedOn: "",
};
