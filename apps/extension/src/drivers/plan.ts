/* Which page a job's first step opens and which driver action runs there (the service worker uses it; no DOM). */
import type { BrowserPlatform, JobBody } from "@contentbee/shared/rules/browser-protocol";
import { composerUrl, pageUrl, PAGES_LIST } from "./facebook/urls";

export type Step = { platform: BrowserPlatform; url: string; action: string; data?: unknown };

/** The most pages one job may open in a row (Instagram: post → profile → up to 4 posts; Facebook: composer → the
 *  Page twice → up to 3 photo pages). */
export const MAX_STEPS = 7;

const IG_HOME = "https://www.instagram.com/";

export function firstStep(body: Exclude<JobBody, { kind: "ping" | "listAccounts" }>): Step {
  if (body.kind === "readMetrics") return { platform: body.platform, url: body.url, action: "metrics" };
  if (body.platform === "facebook") {
    // "check" looks at the public Page; a post goes through the Business Suite composer, which needs the Page's asset
    // id (without it the driver stops at once on the Pages list and asks to look for the Pages again).
    if (body.mode === "check") return { platform: "facebook", url: pageUrl(body.account.id), action: "locate", data: { mode: "check" } };
    return { platform: "facebook", url: body.account.assetId ? composerUrl(body.account.assetId) : PAGES_LIST, action: "publish" };
  }
  if (body.mode === "check") return { platform: "instagram", url: `https://www.instagram.com/${encodeURIComponent((body.account.handle || body.account.id).replace(/^@/, ""))}/`, action: "latest", data: { mode: "check" } };
  return { platform: "instagram", url: IG_HOME, action: "publish" };
}

export function accountsStep(platform: BrowserPlatform): Step {
  return platform === "facebook" ? { platform, url: PAGES_LIST, action: "accounts" } : { platform, url: IG_HOME, action: "accounts" };
}
