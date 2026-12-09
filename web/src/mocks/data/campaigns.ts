/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { Campaign } from "../types";

export const campaigns: Campaign[] = [
  {
    id: "summer",
    name: "Summer Collection",
    status: "active",
    start: "2026-04-05",
    end: "2026-04-19",
    goal: "Sell the new summer dresses and tunics",
    platforms: ["facebook", "instagram"],
    productIds: ["p1", "p2", "p5", "p8", "p12"],
    slots: 10,
    published: 2,
    reach: 21400,
    clicks: 612,
    coverProductId: "p1",
    sequence: [
      "Teaser",
      "Launch",
      "Showcase",
      "Showcase",
      "Showcase",
      "Reminder",
      "Showcase",
      "Reminder",
      "Last chance",
      "Last chance"
    ]
  },
  {
    id: "mothers",
    name: "Mother’s Day Gift Edit",
    status: "draft",
    start: "2026-04-12",
    end: "2026-05-10",
    goal: "Dresses and scarves people buy as gifts",
    platforms: ["facebook", "instagram"],
    productIds: ["p7", "p1", "p3"],
    slots: 5,
    published: 0,
    reach: 0,
    clicks: 0,
    coverProductId: "p7",
    sequence: ["Teaser", "Launch", "Showcase", "Reminder", "Last chance"]
  },
  {
    id: "spring",
    name: "Spring Clearance",
    status: "finished",
    start: "2026-03-10",
    end: "2026-03-20",
    goal: "Clear winter and spring stock",
    platforms: ["facebook", "instagram"],
    productIds: ["p10", "p6", "p7"],
    slots: 8,
    published: 8,
    reach: 38900,
    clicks: 1180,
    coverProductId: "p10",
    sequence: ["Teaser", "Launch", "Showcase", "Showcase", "Reminder", "Showcase", "Reminder", "Last chance"]
  }
];
