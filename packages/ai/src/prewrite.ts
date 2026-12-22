/* ContentBee writes idea posts ahead of time (A2; R0 for Approval mode): idea posts due within PREWRITE_HOURS, never
   written yet and with no words a person typed, get a `post.generate` job as ContentBee (no member). The job writes
   and reviews (A3) each draft, then hands it on (post-text.ts):
   - a post with a platform on Autopilot (A2): scheduled by Autopilot when the quality gate passes on every platform
     (the AI reviewer included), otherwise sent for approval with the reason and a notice (`handOn`);
   - (R0, owner decision 2026-12-22) a post whose platforms are all on Approval: sent for approval as a finished post,
     with the usual approval notice in the app and on Telegram (Approve / Edit / Reject), and an audit line that
     ContentBee wrote it ahead of time (`handOnAhead`).
   Each job is metered and capped like any other; a reached cap leaves the simple version. A paused workspace is left
   out by the query. The cross-workspace read returns ids only (systemRepo.prewriteIdeas). */
import { systemRepo, withSystem, type Db } from "@contentbee/db";
import { startJob } from "./jobs";
import type { AiRuntime } from "./runtime";

export const PREWRITE_HOURS = 48;

export async function prewriteSweep(rt: AiRuntime, systemDb: Db, opts: { limit?: number } = {}): Promise<{ started: number; autopilot: number; approval: number }> {
  const now = rt.clock.now();
  const until = new Date(now.getTime() + PREWRITE_HOURS * 3_600_000);
  const due = await withSystem(systemDb, (s) => systemRepo.prewriteIdeas(s, now, until, opts.limit ?? 100));
  let autopilot = 0;
  let approval = 0;
  for (const d of due) {
    // the same job (and idempotency key per input) for one post: a second sweep while it runs joins it
    const input = d.autopilot ? { postId: d.postId, via: "autopilot" } : { postId: d.postId, via: "ai", ahead: true };
    await startJob(rt, { workspaceId: d.workspaceId, memberId: null }, "post.generate", input, d.postId);
    if (d.autopilot) autopilot++;
    else approval++;
  }
  return { started: autopilot + approval, autopilot, approval };
}
