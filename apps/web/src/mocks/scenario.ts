/* Scenario controls for the demo (dev panel): forced page states, delays and time controls.
   The mock API reads this store; the panel and tests change it. */
import { create } from "zustand";
import { mockControls } from "@contentbee/shared/platforms/mock/adapter";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { studioControls } from "./controls";
import { publishDuePosts, publishPostNow } from "./publishing";
import { addAudit, addNotification, commit, getDb, nowWall, resetDb, toInstant } from "./state";

export type ForcedState = "default" | "empty" | "loading" | "error";

type ScenarioState = {
  /** Applies to the current page's data (not the app shell). Cleared on navigation. */
  forced: ForcedState;
  /** Fake network delay range in ms. Tests set it to [0, 0]. */
  delay: [number, number];
  slowVideo: boolean;
  setForced: (s: ForcedState) => void;
  setDelay: (d: [number, number]) => void;
  setSlowVideo: (on: boolean) => void;
};

export const useScenario = create<ScenarioState>((set) => ({
  forced: "default",
  delay: [300, 1200],
  slowVideo: false,
  setForced: (forced) => set({ forced }),
  setDelay: (delay) => set({ delay }),
  setSlowVideo: (slowVideo) => {
    mockControls.processingMs = slowVideo ? 8000 : 0;
    set({ slowVideo });
  },
}));

export type ScenarioResult = { ok: boolean; message: string };

/** Moves the demo clock to the next publish and runs it (finishing anything publishing now first). */
export async function advanceToNextPublish(): Promise<ScenarioResult> {
  const db = getDb();
  const publishing = db.posts.filter((p) => p.status === "publishing");
  if (publishing.length) {
    const results = await Promise.all(publishing.map((p) => publishPostNow(p.id)));
    commit();
    return summarize(publishing.map((p) => p.title), results);
  }
  const next = db.posts
    .filter((p) => (p.status === "scheduled" || p.status === "approved") && toInstant(p.scheduledAt) > db.nowMs)
    .sort((a, b) => toInstant(a.scheduledAt) - toInstant(b.scheduledAt))[0];
  if (!next) return { ok: false, message: "Nothing else is scheduled." };
  db.nowMs = toInstant(next.scheduledAt);
  const results = await publishDuePosts();
  commit();
  return summarize(
    results.map((r) => r.title),
    results.map((r) => r.status),
  );
}

function summarize(titles: string[], statuses: string[]): ScenarioResult {
  const failed = statuses.filter((s) => s !== "published").length;
  const time = nowWall().slice(11);
  if (!titles.length) return { ok: true, message: `Moved to ${time}. Nothing was due.` };
  return failed
    ? { ok: false, message: `${time}: “${titles[0]}” did not publish.` }
    : { ok: true, message: `${time}: “${titles[0]}”${titles.length > 1 ? ` and ${titles.length - 1} more` : ""} published.` };
}

/** The next publish fails (on one platform, or any). */
export function failNextPublish(platform: PlatformId | "*" = "*"): ScenarioResult {
  mockControls.failNext.push(platform);
  return { ok: true, message: "The next publish will fail." };
}

/** (X1 round 9) The browser pressed Publish on the failed post but couldn't confirm it: the person has to check. */
export function unconfirmFailed(): ScenarioResult {
  const job = getDb().jobs.find((j) => j.state === "failed");
  if (!job) return { ok: false, message: "No failed post to mark." };
  job.needsCheck = true;
  commit();
  return { ok: true, message: `Publish was pressed on ${registry.manifest(job.platform).name} but not confirmed.` };
}

/** Ends a platform's access now: its account needs reconnecting and its upcoming posts wait. */
export function expireToken(platform: PlatformId): ScenarioResult {
  const db = getDb();
  const acc = db.accounts.find((a) => a.platform === platform);
  if (!acc) return { ok: false, message: "That platform isn't connected." };
  acc.health = "needs_reconnect";
  acc.tokenExpiresAt = nowWall();
  let waiting = 0;
  for (const p of db.posts) {
    if (p.platforms.includes(platform) && ["scheduled", "approved"].includes(p.status) && toInstant(p.scheduledAt) >= db.nowMs) {
      p.status = "reconnect";
      p.failReason = `${acc.name} access has ended. Reconnect so this post can go out.`;
      waiting++;
    }
  }
  addNotification("token_expiring", `${acc.name} needs reconnecting`);
  addAudit("ContentBee AI", "ai", `Paused ${waiting} posts: ${acc.name} access ended`);
  commit();
  return { ok: true, message: `${acc.name} access ended. ${waiting} posts are waiting.` };
}

/** The next video render in the studio fails. */
export function failNextRender(): ScenarioResult {
  studioControls.failNextRender = true;
  return { ok: true, message: "The next video render will fail." };
}

export function resetDemo(): void {
  mockControls.reset();
  studioControls.reset();
  registry.resetAdapters();
  useScenario.setState({ forced: "default", slowVideo: false });
  resetDb();
}
