/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { Analytics, WeeklyReport } from "../types";

export const analytics: Analytics = {
  kpis: [
    {
      key: "reach",
      label: "Reach",
      value: 48200,
      unit: "count",
      delta: {
        value: 18,
        unit: "percent"
      },
      up: true,
      spark: [28, 31, 30, 34, 39, 37, 42, 48]
    },
    {
      key: "engagement_rate",
      label: "Engagement rate",
      value: 4.6,
      unit: "percent",
      delta: {
        value: 0.8,
        unit: "points"
      },
      up: true,
      spark: [3.6, 3.7, 3.9, 3.8, 4.1, 4.2, 4.4, 4.6]
    },
    {
      key: "link_clicks",
      label: "Link clicks",
      value: 1240,
      unit: "count",
      delta: {
        value: 9,
        unit: "percent"
      },
      up: true,
      spark: [800, 860, 910, 940, 1010, 1100, 1180, 1240]
    },
    {
      key: "followers_gained",
      label: "Followers gained",
      value: 312,
      unit: "signed",
      delta: {
        value: 24,
        unit: "percent"
      },
      up: true,
      spark: [180, 210, 190, 240, 260, 250, 290, 312]
    },
    {
      key: "posts_published",
      label: "Posts published",
      value: 22,
      unit: "count",
      delta: {
        value: -2,
        unit: "count"
      },
      up: false,
      spark: [24, 23, 25, 24, 22, 23, 24, 22]
    }
  ],
  weeks: [
    "2026-02-09",
    "2026-02-16",
    "2026-02-23",
    "2026-03-02",
    "2026-03-09",
    "2026-03-16",
    "2026-03-23",
    "2026-03-30"
  ],
  reach: {
    facebook: [7.1, 7.6, 7.4, 8, 8.9, 8.5, 9.4, 10.2],
    instagram: [6.2, 6.8, 7, 7.9, 9.3, 9.1, 10.6, 12.4]
  },
  engagement: {
    facebook: [3, 3.1, 3.2, 3.2, 3.4, 3.5, 3.7, 3.9],
    instagram: [4.1, 4.2, 4.5, 4.4, 4.8, 4.9, 5.1, 5.3]
  },
  markers: [
    {
      index: 4,
      label: "Spring Clearance"
    },
    {
      index: 7,
      label: "Summer teaser"
    }
  ],
  byFormat: [
    {
      key: "Reels",
      value: 2.1
    },
    {
      key: "Carousels",
      value: 1.4
    },
    {
      key: "Images",
      value: 0.9
    },
    {
      key: "Stories",
      value: 0.7
    },
    {
      key: "Text",
      value: 0.5
    }
  ],
  byPillar: [
    {
      key: "Styling",
      value: 1.8
    },
    {
      key: "Product",
      value: 1.2
    },
    {
      key: "Campaign",
      value: 1.1
    },
    {
      key: "Community",
      value: 0.9
    },
    {
      key: "Trust",
      value: 0.6
    }
  ],
  insights: [
    {
      label: "verified",
      title: "Styling reels get 2.1× your average reach",
      evidence: "6 styling reels in 8 weeks · average 4,610 reach vs 2,190",
      change: "Added 2 styling reels to next week",
      key: "format:reel",
      explanation: { text: "Your styling reels reached about twice as many people as your average post. With 6 of them over 8 weeks, that is a steady pattern, not one lucky post.", by: "ai" }
    },
    {
      label: "verified",
      title: "Posts at 20:00 beat posts at 13:00",
      evidence: "13:00 posts reach 40% fewer people (18 posts compared)",
      change: "Moved 3 posts from 13:00 to 20:00",
      key: "hour:20:13",
      explanation: { text: "Across 18 posts, the ones at 13:00 reached 40% fewer people than the ones at 20:00, so evening slots are the safer pick for now.", by: "ai" }
    },
    {
      label: "estimated",
      title: "Showing the price early cuts \"price?\" comments",
      evidence: "About 60% fewer price questions on 9 posts with price in line 1",
      change: "Captions now start with the price",
      key: "price:first",
      explanation: { text: "Posts that named the price in the first line got fewer price questions in the comments. There are only 9 such posts, so treat it as a hint and keep watching.", by: "ai" }
    },
    {
      label: "ai",
      title: "Try a weekly \"customer favourite\" post",
      evidence: "Social-proof posts did well for similar shops",
      change: "Suggested for Thursdays",
      key: "idea:favourite",
      explanation: { text: "This is an AI suggestion, not one of your own results yet: try it and your numbers will show whether it works for you.", by: "rules" }
    }
  ],
  lessons: [
    {
      id: "lesson-shorter",
      area: "caption",
      text: "Write shorter captions: the team cut the AI's captions down.",
      summary: "2 captions cut down by the team",
      by: "rules",
      undone: false,
      createdAt: "2026-04-03T16:20",
      effect: null,
      evidence: [
        { kind: "edit", postId: "p3", title: "Linen midi dress in sage", at: "2026-04-02T10:15", detail: "Edited the AI's caption: shortened from 214 to 98 characters", before: "Meet the linen midi dress in sage: light, breathable and made for long spring days. Pair it with sandals for the market or with a denim jacket for cool evenings. Which way would you wear it? Tell us below!", after: "The linen midi dress in sage: light and made for spring days. How would you wear it?" },
        { kind: "edit", postId: "p6", title: "Weekend outfit ideas", at: "2026-04-03T16:05", detail: "Edited the AI's caption: shortened from 188 to 92 characters", before: "Weekend plans? Here are three easy outfits from the new collection: a breezy dress for brunch, wide-leg trousers for a gallery visit and a soft knit for the evening. Save this for later!", after: "Three easy weekend outfits from the new collection. Save this for later!" }
      ]
    },
    {
      id: "lesson-tone",
      area: "caption",
      text: "Keep captions closer to the brand's tone: the team rejected posts for their tone.",
      summary: "2 posts rejected for “Tone”",
      by: "rules",
      undone: false,
      createdAt: "2026-04-05T09:40",
      effect: null,
      evidence: [
        { kind: "reject", postId: "p9", title: "Flash sale teaser", at: "2026-04-04T12:30", detail: "Rejected: Tone · “too salesy for us”" },
        { kind: "reject", postId: "p11", title: "New arrivals countdown", at: "2026-04-05T09:35", detail: "Rejected: Tone" }
      ]
    }
  ],
  bestTime: {
    instagram: [
      [3, 2, 2, 2, 8, 7, 6, 5, 14, 13, 13, 19, 31, 48, 38, 24, 17, 16, 22, 40, 64, 71, 61, 35],
      [7, 6, 5, 4, 3, 2, 2, 2, 18, 17, 17, 23, 35, 43, 33, 19, 12, 20, 26, 44, 68, 75, 56, 30],
      [2, 2, 2, 8, 7, 6, 5, 4, 13, 12, 12, 18, 39, 47, 37, 23, 16, 15, 21, 39, 63, 79, 60, 34],
      [6, 5, 4, 3, 2, 2, 2, 8, 17, 16, 16, 22, 34, 42, 32, 18, 20, 19, 25, 43, 67, 74, 55, 29],
      [2, 2, 8, 7, 6, 5, 4, 3, 12, 11, 11, 26, 38, 46, 36, 22, 15, 14, 20, 38, 71, 78, 59, 33],
      [5, 4, 3, 2, 2, 2, 8, 7, 17, 16, 17, 23, 36, 45, 34, 28, 20, 19, 26, 45, 71, 79, 59, 31],
      [2, 7, 6, 5, 4, 3, 2, 2, 8, 7, 16, 20, 42, 51, 40, 24, 16, 15, 22, 51, 79, 87, 66, 37]
    ],
    facebook: [
      [7, 6, 5, 4, 3, 2, 2, 2, 18, 17, 17, 23, 35, 43, 34, 19, 13, 26, 42, 67, 77, 60, 34, 18],
      [2, 2, 2, 8, 7, 6, 5, 4, 13, 12, 12, 18, 39, 47, 38, 23, 17, 21, 37, 62, 72, 64, 38, 22],
      [6, 5, 4, 3, 2, 2, 2, 8, 17, 16, 16, 22, 34, 42, 33, 18, 21, 25, 41, 66, 76, 59, 33, 17],
      [2, 2, 8, 7, 6, 5, 4, 3, 12, 11, 11, 26, 38, 46, 37, 22, 16, 20, 36, 61, 80, 63, 37, 21],
      [5, 4, 3, 2, 2, 2, 8, 7, 16, 15, 15, 21, 33, 41, 32, 26, 20, 24, 40, 65, 75, 58, 32, 16],
      [2, 8, 7, 6, 5, 4, 3, 2, 12, 11, 21, 27, 40, 49, 38, 23, 16, 20, 38, 74, 85, 67, 38, 21],
      [3, 2, 2, 2, 2, 7, 6, 5, 12, 11, 11, 15, 37, 46, 44, 28, 21, 26, 44, 72, 84, 65, 35, 26]
    ]
  }
};

export const weeklyReport: WeeklyReport = {
  title: "Your week (30 Mar – 5 Apr)",
  lines: [
    "📣 22 posts published, 1 failed (fixed)",
    "👀 48.2K people reached (+18%)",
    "💬 Best post: “Scarf colours of the week” (13.1% engagement)",
    "💡 Learned: styling reels get 2.1× reach, so next week has 2 more",
    "🔎 Why: Your styling reels reached about twice as many people as your average post. With 6 of them over 8 weeks, that is a steady pattern, not one lucky post.",
    "📝 From your edits and rejections: Write shorter captions: the team cut the AI's captions down.",
    "🧪 This week's experiment: Open the caption with a question to the reader, to see if questions get more comments (“Weekend outfit ideas”).",
    "⏭️ Next week: Summer Collection showcase + Mother’s Day gift guide teaser"
  ]
};
