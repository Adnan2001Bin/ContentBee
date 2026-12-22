/* (X1) The browser route's rules, pure: which route a workspace uses, how an extension's answer maps to the publish
   engine's four error classes, which codes make a post wait for a browser, the daily metric windows, and the
   numbers the page showed mapped to the metrics tables. The engine, the API and the mock all use these. */
import { registry } from "../platforms/registry";
import type { PlatformId, PublishErrorClass, PublishRoute } from "../platforms/types";
import type { TelegramButton } from "../types";
import { ONLINE_MS, versionAtLeast, type ErrorCode, type MetricsData } from "./browser-protocol";
import { browserTexts, fill } from "./browser-texts";

/** The route a workspace publishes through: its own setting, else the server's default. */
export function routeOf(setting: string | null | undefined, serverDefault: PublishRoute): PublishRoute {
  return setting === "api" || setting === "browser" ? setting : serverDefault;
}

/** The route a platform actually uses in a workspace: the browser route only for plug-ins that have it. */
export function platformRoute(platform: string, workspaceRoute: PublishRoute): PublishRoute {
  if (workspaceRoute !== "browser" || !registry.has(platform)) return "api";
  return (registry.manifest(platform as PlatformId).routes ?? ["api"]).includes("browser") ? "browser" : "api";
}

/** Platforms with a browser route, in display order (from the registry). */
export function browserPlatforms(): PlatformId[] {
  return registry
    .list({ statuses: ["enabled", "beta"] })
    .filter((m) => (m.routes ?? []).includes("browser"))
    .map((m) => m.id);
}

/** The engine's codes for "no browser can take it right now": the job waits (no try used), and fails after the grace
 *  window with the code's sentence. */
export const WAIT_CODES = ["browser_offline", "account_not_in_browser", "browser_paused", "browser_off", "paused"] as const;
export type WaitCode = (typeof WAIT_CODES)[number];
export const isWaitCode = (c: string | null | undefined): c is WaitCode => !!c && (WAIT_CODES as readonly string[]).includes(c);
/** The daily cap: waits for room (never fails by the grace window: the post is not lost, it is paced). */
export const CAP_CODE = "daily_cap";
/** How often a waiting job looks for a browser again (a device coming online also wakes it at once). */
export const BROWSER_WAIT_POLL_MS = 60_000;

/** A device counts as online when its socket is open and it spoke within ONLINE_MS. */
export function deviceOnline(d: { connected: boolean; lastSeenAt: Date | string | null; revokedAt?: Date | string | null }, nowMs: number): boolean {
  if (!d.connected || d.revokedAt || !d.lastSeenAt) return false;
  return nowMs - new Date(d.lastSeenAt).getTime() <= ONLINE_MS;
}
export const deviceOutdated = (extVersion: string, min: string) => !versionAtLeast(extVersion || "0.0.0", min);

/** How an extension error ends the engine's step: its class (jobs.md §5) and the owner's sentence. After the post
 *  button (`after_submit`) we don't know whether it posted: `unknown` (the engine looks for the post first). */
export function errorOutcome(
  code: ErrorCode | string,
  stage: "before_submit" | "after_submit" | null | undefined,
  o: { platform: string; account: string; lang?: string | null },
): { cls: PublishErrorClass; reason: string; code: string } {
  const t = browserTexts(o.lang);
  const name = registry.has(o.platform) ? registry.manifest(o.platform as PlatformId).name : o.platform;
  const say = (k: string) => fill(t.errors[k] ?? t.errors.internal, { platform: name, account: o.account });
  if (stage === "after_submit") return { cls: "unknown", reason: say(code === "timeout" ? "timeout" : "after_submit"), code };
  switch (code) {
    case "upload_failed":
    case "window_hidden":
    case "busy":
    case "timeout":
    case "expired":
    case "cancelled":
    case "internal":
      return { cls: "transient", reason: say(code), code };
    case "daily_cap":
    case "paused":
      return { cls: "transient", reason: say(code), code };
    default:
      return { cls: "permanent", reason: say(code), code };
  }
}

/** The sentence for a waiting code (the post's note while it waits, and its fail reason after the grace window). */
export function waitText(code: WaitCode, o: { platform: string; account: string; lang?: string | null }): string {
  const t = browserTexts(o.lang);
  const name = registry.has(o.platform) ? registry.manifest(o.platform as PlatformId).name : o.platform;
  return fill(t.errors[code === "paused" ? "browser_paused" : code], { platform: name, account: o.account });
}

/** (R0) How long before a browser post's time ContentBee checks that a browser that can post it is online (and, if
 *  not, tells the team once). */
export const BROWSER_REMIND_BEFORE_MS = 60 * 60_000;
/** (R0) The wait codes a reminder is sent for: the computer or browser is off, or the online browser lacks the
 *  account. A paused or switched-off route is not something opening a browser fixes. */
export const REMIND_CODES = ["browser_offline", "account_not_in_browser"] as const;
export type RemindCode = (typeof REMIND_CODES)[number];
export const isRemindCode = (c: string | null | undefined): c is RemindCode => !!c && (REMIND_CODES as readonly string[]).includes(c);

const platformName = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);

/** (R0) The reminder's sentence: names from the registry, `time` already formatted for the workspace's region,
 *  `list` joins names in the workspace's language. */
export function reminderText(o: { code: RemindCode; platforms: string[]; account: string; time: string; lang?: string | null; list?: (names: string[]) => string }): string {
  const t = browserTexts(o.lang);
  const names = o.platforms.map(platformName);
  const platform = o.list ? o.list(names) : names.join(", ");
  return fill(o.code === "account_not_in_browser" ? t.reminder.account : t.reminder.offline, { platform, account: o.account, time: o.time });
}

/** (R0) The three choices after a browser post missed its time (Telegram's buttons; the app shows the same words). */
export function missedButtons(lang?: string | null): TelegramButton[] {
  const t = browserTexts(lang).missed;
  return [
    { label: `▶️ ${t.postNow}`, action: "missed_now" },
    { label: `🕒 ${t.nextTime}`, action: "missed_next" },
    { label: `⏭️ ${t.skip}`, action: "missed_skip" },
  ];
}

/** Daily windows for a browser post: the post's page is read once a day for a week (no 1-hour read: it would open a
 *  tab within the hour of every post). */
export const BROWSER_METRIC_WINDOWS = [
  { window: "24h", afterMs: 24 * 3600_000 },
  { window: "2d", afterMs: 2 * 24 * 3600_000 },
  { window: "3d", afterMs: 3 * 24 * 3600_000 },
  { window: "4d", afterMs: 4 * 24 * 3600_000 },
  { window: "5d", afterMs: 5 * 24 * 3600_000 },
  { window: "6d", afterMs: 6 * 24 * 3600_000 },
  { window: "7d", afterMs: 7 * 24 * 3600_000 },
] as const;
/** A browser post's page is read for this many days (the weekly pull of older posts is skipped on this route). */
export const BROWSER_METRIC_DAYS = 7;

/** What the page showed → the metric row. Reach is the page's reach, else its views (plays). Missing numbers are 0. */
export function metricsFromPage(d: MetricsData): { reach: number; likes: number; comments: number; shares: number; saves: number } {
  return { reach: d.reach ?? d.views ?? 0, likes: d.likes ?? 0, comments: d.comments ?? 0, shares: d.shares ?? 0, saves: d.saves ?? 0 };
}
