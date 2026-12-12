/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { PublishJob } from "../types";

export const jobs: PublishJob[] = [
  {
    id: "job-c07-instagram",
    postId: "c07",
    platform: "instagram",
    state: "publishing",
    step: 3,
    attempts: [],
    startedAt: "2026-04-06T10:00",
    note: "Instagram is processing the reel (about 1 min)"
  },
  {
    id: "job-c07-facebook",
    postId: "c07",
    platform: "facebook",
    state: "publishing",
    step: 4,
    attempts: [],
    startedAt: "2026-04-06T10:00",
    note: "Publishing to the Page"
  },
  {
    id: "job-c04-instagram",
    postId: "c04",
    platform: "instagram",
    state: "failed",
    step: 3,
    attempts: [
      {
        n: 1,
        at: "2026-04-04T18:00",
        result: "Processing timed out after 5 min"
      },
      {
        n: 2,
        at: "2026-04-04T18:10",
        result: "Processing timed out after 5 min"
      },
      {
        n: 3,
        at: "2026-04-04T18:40",
        result: "Stopped. We will not retry by ourselves."
      }
    ]
  },
  {
    id: "job-c15-instagram",
    postId: "c15",
    platform: "instagram",
    state: "reconnect",
    step: 0,
    attempts: []
  },
  {
    id: "job-c06-facebook",
    postId: "c06",
    platform: "facebook",
    state: "published",
    step: 6,
    attempts: [],
    url: "https://facebook.com/fashionstore.example/posts/1042",
    firstResults: "980 reach · 64 reactions"
  },
  {
    id: "job-c05-instagram",
    postId: "c05",
    platform: "instagram",
    state: "published",
    step: 6,
    attempts: [],
    url: "https://instagram.com/p/Cx7Fs3B",
    firstResults: "3,880 reach · 402 likes"
  },
  {
    id: "job-c05-facebook",
    postId: "c05",
    platform: "facebook",
    state: "published",
    step: 6,
    attempts: [],
    url: "https://facebook.com/fashionstore.example/posts/1039",
    firstResults: "2,330 reach · 138 reactions"
  }
];
