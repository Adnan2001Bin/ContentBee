/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { ResearchReport } from "../types";

export const research: ResearchReport = {
  week: 15,
  updatedAt: "2026-04-06T08:00",
  region: "United States",
  top: {
    label: "verified",
    title: "Mother’s Day is in 5 weeks. Searches for “Mother’s Day dress” and “gift for mom” are up 2.6× in your region.",
    ideas: ["Gift guide carousel", "Mom-and-me styling reels", "Countdown stories"],
    source: "Google Trends (your region), last 7 days",
    trend: [12, 13, 12, 14, 16, 20, 25, 31]
  },
  findings: [
    {
      id: "r1",
      label: "verified",
      topic: "Seasonal",
      title: "Mother’s Day (10 May) drives gift searches",
      detail: "Searches for “Mother’s Day dress” and “gift for mom” rose 2.6× in the last 7 days.",
      source: "Google Trends · trends.example/mothers-day",
      confidence: "High",
      // (A4) The checked source the Why? drawer shows: link, title, date and the quoted text.
      sources: [{ kind: "web", title: "Mother’s Day searches", url: "https://trends.example/mothers-day", date: "2026-04-28", quote: "Searches for “Mother’s Day dress” and “gift for mom” rose 2.6× in the last 7 days.", check: "found" }],
      basis: "Quoted from trends.example: we opened the page and found these words, with the figure, on it."
    },
    {
      id: "r2",
      label: "estimated",
      topic: "Trends",
      title: "Linen and cotton are the fabrics people ask about",
      detail: "About 1 in 5 comments on similar shop pages ask “is it cotton?” or “is it linen?”.",
      source: "Sample of 400 public comments on 12 shop pages",
      confidence: "Medium"
    },
    {
      id: "r3",
      label: "ai",
      topic: "Trends",
      title: "Short \"3 ways to style\" reels fit your products",
      detail: "Styling reels with one product shown three ways suit scarves and wraps.",
      source: "AI suggestion from your best posts",
      confidence: "Try it"
    },
    {
      id: "r4",
      label: "verified",
      topic: "Audience",
      title: "Your audience is most active 20:00–22:00",
      detail: "From your own Instagram and Facebook insights (last 8 weeks).",
      source: "Your account insights",
      confidence: "High"
    },
    {
      id: "r5",
      label: "estimated",
      topic: "Competitors",
      title: "Competitors post 5–7 times a week, mostly reels",
      detail: "Three similar boutiques posted 18 reels and 9 carousels last week.",
      source: "Public profiles of 3 competitors",
      confidence: "Medium"
    },
    {
      id: "r6",
      label: "ai",
      topic: "Trends",
      title: "Show the price in the first line",
      detail: "Captions that show the price early get fewer “price?” comments.",
      source: "AI suggestion from 22 of your posts",
      confidence: "Try it"
    },
    {
      id: "r7",
      label: "verified",
      topic: "Seasonal",
      title: "Earth Day is 22 April",
      detail: "Natural fabrics (linen, cotton) fit the theme. Avoid green claims you can’t prove.",
      source: "International holiday calendar",
      confidence: "High"
    },
    {
      id: "r8",
      label: "estimated",
      topic: "Audience",
      title: "Most orders ship to your own state",
      detail: "Based on the shipping addresses of the last 30 days.",
      source: "Your shop orders (last 30 days, counted)",
      confidence: "Medium"
    }
  ],
  competitors: [
    {
      name: "Linen & Co",
      handle: "@linenandco.example",
      postsPerWeek: 7,
      formats: "Reels 60% · Carousels 30%",
      themes: "Office wear, new arrivals",
      followers: 42000,
      engagementRate: 3.1
    },
    {
      name: "Bloom Boutique",
      handle: "@bloomboutique.example",
      postsPerWeek: 5,
      formats: "Carousels 50% · Reels 40%",
      themes: "Gifts, discounts",
      followers: 27000,
      engagementRate: 2.4
    },
    {
      name: "Tunic Studio",
      handle: "@tunicstudio.example",
      postsPerWeek: 6,
      formats: "Images 50% · Reels 35%",
      themes: "Tops, customer photos",
      followers: 15000,
      engagementRate: 4
    }
  ],
  events: [
    {
      name: "Earth Day",
      date: "2026-04-22",
      idea: "Natural-fabric edit: linen and cotton",
      tone: "teal"
    },
    {
      name: "Mother’s Day",
      date: "2026-05-10",
      idea: "Mother’s Day Gift Edit (draft campaign)",
      tone: "danger",
      campaignId: "mothers"
    }
  ],
  mix: [
    {
      pillar: "Product",
      percent: 35
    },
    {
      pillar: "Styling",
      percent: 25
    },
    {
      pillar: "Campaign",
      percent: 20
    },
    {
      pillar: "Community",
      percent: 12
    },
    {
      pillar: "Trust",
      percent: 8
    }
  ]
};
