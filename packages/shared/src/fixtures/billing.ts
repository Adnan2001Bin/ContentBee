/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import { OWN_VIDEO_FEATURE } from "../rules/own-video";
import type { Billing, Invoice, Plan, Usage } from "../types";

/** ContentBee's own prices, in the billing currency (mock until the billing decision). */
export const billing: Billing = {
  currency: "USD",
  locale: "en-US",
  method: {
    kind: "card",
    label: "Visa ending 4242",
    exp: "08/28"
  },
  provider: "Card payments (provider to choose)",
  taxNote: "Sales tax or VAT is added where it applies (mock).",
  localNote: "Local currencies and payment methods come with market packs."
};

/** "{enabledPlatforms}" and "{captionLanguageCount}" are filled from the registries. (V1, 2026-12-20) No video quota:
 *  ContentBee doesn't make videos; every plan posts the owner's own videos (they cost about as little as a text post). */
export const plans: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    month: 19,
    year: 190,
    for: "One shop getting started",
    posts: 30,
    images: 30,
    workspaces: 1,
    seats: 2,
    features: ["{enabledPlatforms}", "Captions in {captionLanguageCount} languages", OWN_VIDEO_FEATURE, "Telegram approvals", "Weekly research"]
  },
  {
    id: "growth",
    name: "Growth",
    month: 49,
    year: 490,
    for: "Shops posting every day",
    posts: 90,
    images: 90,
    workspaces: 1,
    seats: 5,
    popular: true,
    features: [
      "Everything in Starter",
      OWN_VIDEO_FEATURE,
      "Autopilot with rules",
      "Campaigns",
      "Best-time scheduling",
      "Weekly learning report"
    ]
  },
  {
    id: "agency",
    name: "Agency",
    month: 129,
    year: 1290,
    for: "Agencies and multi-brand owners",
    posts: 300,
    images: 300,
    workspaces: 5,
    seats: 15,
    features: ["Everything in Growth", OWN_VIDEO_FEATURE, "5 client workspaces", "All-clients overview", "Client approval links"]
  }
];

export const usage: Usage[] = [
  {
    key: "Posts",
    used: 56,
    of: 90
  },
  {
    key: "AI images",
    used: 41,
    of: 90
  },
  {
    key: "Team seats",
    used: 4,
    of: 5
  }
];

export const invoices: Invoice[] = [
  {
    id: "INV-2026-0406",
    date: "2026-04-06",
    amount: 49,
    status: "paid"
  },
  {
    id: "INV-2026-0306",
    date: "2026-03-06",
    amount: 49,
    status: "paid"
  },
  {
    id: "INV-2026-0206",
    date: "2026-02-06",
    amount: 49,
    status: "paid"
  },
  {
    id: "INV-2026-0106",
    date: "2026-01-06",
    amount: 49,
    status: "paid"
  },
  {
    id: "INV-2025-1206",
    date: "2025-12-06",
    amount: 19,
    status: "paid"
  },
  {
    id: "INV-2025-1106",
    date: "2025-11-06",
    amount: 19,
    status: "paid"
  }
];
