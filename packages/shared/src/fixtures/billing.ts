/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import { OWN_VIDEO_FEATURE } from "../rules/own-video";
import type { Gate } from "../rules/billing";
import type { Billing, Invoice, Plan, TopupPack, Usage } from "../types";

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

/** (2026-12-24, owner) Plan cards updated: no "AI images" (ContentBee posts the owner's own photos, I1), no "Client
 *  approval links" (not built), new features listed. (B11a) `images` is gone from the limits; `gates` is what each
 *  plan unlocks (the source of plan gating, shared/rules/billing.ts).
 *  "{enabledPlatforms}" and "{captionLanguageCount}" are filled from the registries. (V1, 2026-12-20) No video quota:
 *  ContentBee doesn't make videos; every plan posts the owner's own videos (they cost about as little as a text post). */
const GROWTH_GATES: Gate[] = ["autopilot", "campaigns", "trend_check", "insights", "playbook", "learning_report"];

export const plans: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    month: 19,
    year: 190,
    for: "One shop getting started",
    posts: 30,
    workspaces: 1,
    seats: 2,
    gates: [],
    features: ["{enabledPlatforms}", "Posted from your own browser", OWN_VIDEO_FEATURE, "Captions in {captionLanguageCount} languages", "Weekly AI research (web + platform trends)", "Telegram approvals", "Comment replies you approve"]
  },
  {
    id: "growth",
    name: "Growth",
    month: 49,
    year: 490,
    for: "Shops posting every day",
    posts: 90,
    workspaces: 1,
    seats: 5,
    gates: GROWTH_GATES,
    popular: true,
    features: [
      "Everything in Starter",
      OWN_VIDEO_FEATURE,
      "Autopilot with rules",
      "Campaigns",
      "Trend check twice a week, with extra post ideas",
      "Your Page's insights and followers' online hours",
      "Reach playbook + weekly A/B test",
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
    workspaces: 5,
    seats: 15,
    gates: [...GROWTH_GATES, "clients"],
    features: ["Everything in Growth", OWN_VIDEO_FEATURE, "5 client workspaces", "All-clients overview"]
  }
];

/** (B11a) One-time packs of extra posts (used after the plan's posts; unused ones carry over). Priced well above the AI
 *  cost of a post (about $0.04, ai/providers.md §6). */
export const topups: TopupPack[] = [
  { id: "posts-10", posts: 10, price: 5 },
  { id: "posts-30", posts: 30, price: 12 },
];

export const usage: Usage[] = [
  {
    key: "Posts",
    used: 56,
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
