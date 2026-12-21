/* Which page a job's first step opens and which driver action runs there (the service worker uses it; no DOM). */
import type { BrowserPlatform, JobBody } from "@contentbee/shared/rules/browser-protocol";

export type Step = { platform: BrowserPlatform; url: string; action: string; data?: unknown };

/** The most pages one job may open in a row (Instagram: post → profile → up to 4 posts). */
export const MAX_STEPS = 7;

const IG_HOME = "https://www.instagram.com/";
const FB_PAGES = "https://www.facebook.com/pages/?category=your_pages";

export function firstStep(body: Exclude<JobBody, { kind: "ping" | "listAccounts" }>): Step {
  if (body.kind === "readMetrics") return { platform: body.platform, url: body.url, action: "metrics" };
  if (body.platform === "facebook") return { platform: "facebook", url: `https://www.facebook.com/${encodeURIComponent(body.account.id)}`, action: "publish" };
  if (body.mode === "check") return { platform: "instagram", url: `https://www.instagram.com/${encodeURIComponent((body.account.handle || body.account.id).replace(/^@/, ""))}/`, action: "latest", data: { mode: "check" } };
  return { platform: "instagram", url: IG_HOME, action: "publish" };
}

export function accountsStep(platform: BrowserPlatform): Step {
  return platform === "facebook" ? { platform, url: FB_PAGES, action: "accounts" } : { platform, url: IG_HOME, action: "accounts" };
}
