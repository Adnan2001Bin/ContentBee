/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { AutomationRules } from "../types";

export const automation: AutomationRules = {
  formats: {
    text: true,
    image: true,
    carousel: true,
    reel: false,
    story: true,
    video: false
  },
  minScore: 90,
  alwaysAsk: ["Price or discount claims", "New products", "Giveaways", "Holidays, religion or politics"],
  maxPerDay: 3,
  quietHours: ["23:00", "08:00"],
  report: "Daily at 21:00 on Telegram",
  projected: {
    auto: 5,
    ask: 5,
    total: 10
  },
  planNextWeek: true
};
