/* Autopilot writes idea posts ahead of time (A2, ROADMAP A2): idea posts due within PREWRITE_HOURS, on a platform the
   workspace runs on Autopilot, never written yet, get a `post.generate` job as ContentBee (no member; the audit says
   Autopilot). The job writes, reviews (A3) and hands each draft on: scheduled by Autopilot when the quality gate passes
   on every platform (the AI reviewer included), otherwise sent for approval with the reason and a notice (post-text.ts
   `handOn`). Each job is metered and capped like any other; a reached cap leaves the simple version. The cross-workspace read returns ids only (systemRepo.autopilotIdeas). */
import { systemRepo, withSystem, type Db } from "@contentbee/db";
import { startJob } from "./jobs";
import type { AiRuntime } from "./runtime";

export const PREWRITE_HOURS = 48;

export async function prewriteSweep(rt: AiRuntime, systemDb: Db, opts: { limit?: number } = {}): Promise<{ started: number }> {
  const now = rt.clock.now();
  const until = new Date(now.getTime() + PREWRITE_HOURS * 3_600_000);
  const due = await withSystem(systemDb, (s) => systemRepo.autopilotIdeas(s, now, until, opts.limit ?? 100));
  let started = 0;
  for (const d of due) {
    await startJob(rt, { workspaceId: d.workspaceId, memberId: null }, "post.generate", { postId: d.postId, via: "autopilot" }, d.postId);
    started++;
  }
  return { started };
}
