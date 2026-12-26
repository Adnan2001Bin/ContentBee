import type { PlatformManifest } from "../types";
import { BRAND } from "../../brand";

/* (LI1, 2026-12-25) LinkedIn: a Company Page the person administers, or their own profile. Its only route is the
   customer's own browser with the ContentBee extension (DECISIONS 2026-12-25); the official API is a later route
   through this same plug-in, so `routes` has no "api" yet and `oauth` only notes what that route will need.
   Values checked on 2026-12-25 against LinkedIn's own help pages (`docs`). Where they disagree or differ between a
   member and a Page, the stricter one is used: a video on a Page is 3 seconds to 10 minutes (a member's is up to 15),
   and the Page rules refuse MOV files while another page lists them. A photo is 5 MB at most; LinkedIn crops the ones
   outside 4:5 to 3:1 itself (`crops`: a warning, since ContentBee never changes a photo).
   Not stated by LinkedIn (kept as the common understanding): about 140 characters show before "…more" on a phone, and
   up to 3 hashtags are enough. Documents (PDF carousels) come later. */
export const manifest: PlatformManifest = {
  id: "linkedin",
  name: "LinkedIn",
  icon: "M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z M2 9h4v12H2z M4 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4z",
  color: "#0A66C2",
  status: "enabled",
  order: 50,
  accountTypes: ["page", "profile"],
  accountLabel: "Company Page or profile",
  accountLabels: { page: "Company Page", profile: "Personal profile" },
  optIn: true,
  requirements: "A LinkedIn Company Page you manage, or your own profile",
  formats: ["text", "image", "carousel", "video"],
  text: { maxCaption: 3000, hashtagsAdvised: 3, linksClickable: true, textOnlyPosts: true, hookChars: 140 },
  writing: {
    tone: "professional and helpful, the way an expert explains something to a colleague: one clear point, why it matters to the reader, and the concrete details from the facts that show it. Plain words, no slang, no sales shouting, at most one emoji (none is fine).",
    chars: { min: 500, max: 1300 },
  },
  // people read it around their working hours; days off keep a late morning
  startingHours: { workdays: [9, 12, 16], daysOff: [10, 11, 17] },
  media: {
    image: { ratios: ["4:5", "1:1", "1.91:1", "3:1"], maxMB: 5, types: ["jpeg", "png", "gif", "webp"], minWidth: 552, crops: true },
    carousel: { min: 2, max: 20 },
    video: { ratios: ["9:16", "4:5", "1:1", "16:9"], minSec: 3, maxSec: 600, maxMB: 5120 },
    videoFormats: {
      video: { ratios: ["1:2.4", "2.4:1"], minSec: 3, maxSec: 600, maxMB: 5120, containers: ["mp4", "webm"], codecs: ["h264", "vp9", "vp8"] },
    },
  },
  limits: { notes: `LinkedIn may limit how many posts a member or a Page makes in a period; it doesn't say how many. Posts from the browser follow ${BRAND.name}'s own daily limit per account.` },
  oauth: { scopes: ["w_organization_social"], reviewRequired: true },
  cost: { model: "free" },
  apiGaps: ["Documents (PDF carousels)", "Polls", "Tagging people and Pages", "Articles and newsletters", "Events"],
  docsCheckedOn: "2026-12-25",
  // the browser route only: what the extension's drivers post (apps/extension/src/drivers/linkedin)
  routes: ["browser"],
  browser: { formats: ["text", "image", "carousel", "video"], homeUrl: "https://www.linkedin.com/feed/", comments: true, notice: true, rulesUrl: "https://www.linkedin.com/help/linkedin/answer/a1341387" },
  docs: [
    "https://www.linkedin.com/help/linkedin/answer/a528176",
    "https://www.linkedin.com/help/linkedin/answer/a527229",
    "https://www.linkedin.com/help/linkedin/answer/a1311816",
    "https://www.linkedin.com/help/linkedin/answer/a564109",
    "https://www.linkedin.com/help/linkedin/answer/a1660869",
    "https://www.linkedin.com/help/linkedin/answer/a700698",
    "https://www.linkedin.com/help/linkedin/answer/a1341387",
    "https://www.linkedin.com/legal/user-agreement",
  ],
};
