/* The AI area in the mock (A1): demo usage numbers and website reading that finishes at once. The real API meters
   every call in ai_usage and checks the caps first; the mock never calls a model. */
import * as F from "@contentbee/shared/fixtures";
import { ApiError, authWrite, read } from "./core";
import { getDb, nowWall } from "../state";

export type AiJob = { id: string; task: string; status: "queued" | "running" | "done" | "failed"; progress: number; result: unknown; error: string | null };
export type AiUsage = { on: boolean; month: { key: string; spentMicros: number; capMicros: number }; day: { key: string; spentMicros: number; capMicros: number }; tasks: { task: string; calls: number; costMicros: number }[] };
export type WebsiteSuggestion = { url: string; about: string; audience: string; special: string[]; buyers: string[]; who: string | null; ages: string[]; tone: string | null; categories: string[] };

const jobs = new Map<string, AiJob>();
let seq = 0;

/** The demo's numbers: a little spent this month, well under the caps. */
function usage(): AiUsage {
  const wall = nowWall();
  return {
    on: true,
    month: { key: wall.slice(0, 7), spentMicros: 1_240_000, capMicros: 15_000_000 },
    day: { key: wall.slice(0, 10), spentMicros: 86_000, capMicros: 3_000_000 },
    tasks: [
      { task: "post.generate", calls: 148, costMicros: 610_000 },
      { task: "photo.read", calls: 64, costMicros: 420_000 },
      { task: "plan.week", calls: 9, costMicros: 150_000 },
      { task: "website.read", calls: 2, costMicros: 60_000 },
    ],
  };
}

export const aiApi = {
  usage: () => read("page", usage, () => ({ ...usage(), month: { ...usage().month, spentMicros: 0 }, day: { ...usage().day, spentMicros: 0 }, tasks: [] })),
  job: (id: string) =>
    read(
      "page",
      () => {
        const j = jobs.get(id);
        if (!j) throw new ApiError("That no longer exists.", "not_found");
        return { ...j };
      },
      () => {
        throw new ApiError("That no longer exists.", "not_found");
      },
    ),
};

/** Onboarding's "Read my website" (mock): a finished job whose suggestions come from the demo business. */
export function readWebsiteMock(url: string): Promise<AiJob> {
  return authWrite(() => {
    const clean = url.trim();
    if (!/^(https?:\/\/)?[^\s/]+\.[^\s]+/i.test(clean)) throw new ApiError("That doesn't look like a website address.", "invalid");
    const w = getDb().workspace ?? F.workspace;
    const result: WebsiteSuggestion = {
      url: /^https?:\/\//i.test(clean) ? clean : `https://${clean}`,
      about: w.about ?? "",
      audience: "",
      special: ["Fast delivery", "Easy returns"],
      buyers: ["Gift buyers"],
      who: F.onboarding.who[0] ?? null,
      ages: F.onboarding.ages.slice(2, 4),
      tone: F.onboarding.tones[0]?.key ?? null,
      categories: [],
    };
    const job: AiJob = { id: `ai-${++seq}`, task: "website.read", status: "done", progress: 100, result, error: null };
    jobs.set(job.id, job);
    return { ...job };
  }, "We couldn't read that website right now. Please try again.");
}
