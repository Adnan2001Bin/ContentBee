/* Scenario controls for the demo (dev panel): forced page states, delays and time controls.
   The mock API reads this store; the panel and tests change it. */
import { create } from "zustand";
import { BRAND } from "@contentbee/shared/brand";
import { mockControls } from "@contentbee/shared/platforms/mock/adapter";
import { registry } from "@contentbee/shared/platforms/registry";
import { reminderText, waitText } from "@contentbee/shared/rules/browser-route";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { studioControls } from "./controls";
import { demoNewComment, demoRhythmDrop } from "./api/comments";
import { demoMediaAsk, demoTallPhoto } from "./api/approvals";
import { demoInsightsCheckpoint, demoNextCheckWindow, demoReadInsights, demoReadTrends, demoTrendCheckpoint, runDemoCheck } from "./api/trends";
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

/** (R0) No browser was online through the failed post's grace window: it offers Post now / next good time / Skip. */
export function missFailedForBrowser(): ScenarioResult {
  const db = getDb();
  const post = db.posts.find((p) => p.status === "failed");
  const jobs = post ? db.jobs.filter((j) => j.postId === post.id && j.state === "failed") : [];
  if (!post || !jobs.length) return { ok: false, message: "No failed post to mark." };
  for (const j of jobs) {
    j.browserMissed = true;
    delete j.needsCheck;
  }
  post.failReason = waitText("browser_offline", { platform: jobs[0].platform, account: "" });
  addNotification("publish_failed", `“${post.title}” didn't post: no browser was online`);
  commit();
  return { ok: true, message: `“${post.title}” missed its time: no browser was online.` };
}

/** (R0) The notice about 1 hour before a browser post when no browser is online (the server sends it by itself). */
export function remindBrowserOffline(): ScenarioResult {
  const db = getDb();
  const next = db.posts.filter((p) => ["scheduled", "approved"].includes(p.status) && p.scheduledAt > nowWall()).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0];
  if (!next) return { ok: false, message: "No scheduled post." };
  const time = new Intl.DateTimeFormat(db.workspace.region.locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`${next.scheduledAt}:00Z`));
  const text = reminderText({ code: "browser_offline", platforms: next.platforms, account: "", time, lang: db.workspace.languages.default, list: (n) => new Intl.ListFormat(db.workspace.region.locale, { type: "conjunction" }).format(n) });
  addNotification("publishing", text);
  commit();
  return { ok: true, message: text };
}

/** (R1) The demo browser reads the next due trend page (made-up public counts; the Research page shows them). */
export function readTrendPage(): ScenarioResult {
  const r = demoReadTrends();
  commit();
  return r;
}

/** (R1) The next trend read hits a checkpoint: reading stops on that platform with a notice, until Resume. */
export function stopTrendsCheckpoint(): ScenarioResult {
  const r = demoTrendCheckpoint();
  commit();
  return r;
}

/** (R2) The demo browser reads the next due own account's insights (made-up totals; Analytics shows "Your audience"). */
export function readInsightsNow(): ScenarioResult {
  const r = demoReadInsights();
  commit();
  return r;
}

/** (R2) The next insights read hits a checkpoint: reading stops on that platform (trends too), until Resume. */
export function stopInsightsCheckpoint(): ScenarioResult {
  const r = demoInsightsCheckpoint();
  commit();
  return r;
}

/** (R3) The twice-weekly trend check runs now in a new window (the demo clock stands still): one extra post for
 *  approval when a strong, fresh trend fits (read two trend pages first), otherwise why not. */
export function runTrendCheckNow(): ScenarioResult {
  demoNextCheckWindow();
  const r = runDemoCheck();
  commit();
  return r;
}

/** (R4) A new comment arrives on one of the demo's own published posts: a suggested reply (or a flag) in Approvals →
 *  Comments and in the Telegram chat. */
export function newCommentArrives(): ScenarioResult {
  const r = demoNewComment();
  commit();
  return r;
}

/** (R4) The posting rhythm dropped: the warning in the app and on Telegram (once a week). */
export function rhythmDrops(): ScenarioResult {
  const r = demoRhythmDrop();
  commit();
  return r;
}

/** (I1) A post waiting for approval has no photo: ContentBee asks for it (the bell and Telegram), with "Approve as
 *  text post" where a platform takes text-only posts. */
export function postNeedsPhoto(): ScenarioResult {
  const r = demoMediaAsk();
  commit();
  return r;
}

/** (I1) A post's photo is a tall 9:16 one: each platform's photo rule warns (never changed automatically). */
export function photoWrongShape(): ScenarioResult {
  const r = demoTallPhoto();
  commit();
  return r;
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
  addAudit(BRAND.ai, "ai", `Paused ${waiting} posts: ${acc.name} access ended`);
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
