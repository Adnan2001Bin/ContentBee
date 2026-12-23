/* Which page a job's first step opens and which driver action runs there (the service worker uses it; no DOM). */
import type { BrowserPlatform, JobBody } from "@contentbee/shared/rules/browser-protocol";
import { composerUrl, insightsUrl, pageUrl, PAGES_LIST } from "./facebook/urls";

export type Step = { platform: BrowserPlatform; url: string; action: string; data?: unknown };

/** The most pages one job may open in a row (Instagram: post → profile → up to 4 posts; Facebook: composer → the
 *  Page twice → up to 3 photo pages). */
export const MAX_STEPS = 7;

const IG_HOME = "https://www.instagram.com/";

export function firstStep(body: Exclude<JobBody, { kind: "ping" | "listAccounts" }>): Step {
  if (body.kind === "readMetrics") return { platform: body.platform, url: body.url, action: "metrics" };
  if (body.kind === "readTrends") return trendStep(body);
  if (body.kind === "readInsights") return insightsStep(body);
  // (R4) the own posts' comments, one post page after the other; an approved reply on our own post's page
  if (body.kind === "readComments") return { platform: body.platform, url: body.posts[0].url, action: "comments" };
  if (body.kind === "postReply") return { platform: body.platform, url: body.url, action: "reply" };
  if (body.platform === "facebook") {
    // "check" looks at the public Page; a post goes through the Business Suite composer, which needs the Page's asset
    // id (without it the driver stops at once on the Pages list and asks to look for the Pages again).
    if (body.mode === "check") return { platform: "facebook", url: pageUrl(body.account.id), action: "locate", data: { mode: "check" } };
    return { platform: "facebook", url: body.account.assetId ? composerUrl(body.account.assetId) : PAGES_LIST, action: "publish" };
  }
  if (body.mode === "check") return { platform: "instagram", url: `https://www.instagram.com/${encodeURIComponent((body.account.handle || body.account.id).replace(/^@/, ""))}/`, action: "latest", data: { mode: "check" } };
  return { platform: "instagram", url: IG_HOME, action: "publish" };
}

/** (R1) A trend read's first page: Instagram's hashtag page, Explore or a profile (then its posts); a Facebook Page. */
export function trendStep(body: Extract<JobBody, { kind: "readTrends" }>): Step {
  const v = encodeURIComponent(body.target.value.replace(/^[@#]/, ""));
  if (body.platform === "facebook") return { platform: "facebook", url: `https://www.facebook.com/${v}`, action: "trendsPage" };
  const url = body.target.kind === "hashtag" ? `${IG_HOME}explore/tags/${v}/` : body.target.kind === "explore" ? `${IG_HOME}explore/` : `${IG_HOME}${v}/`;
  return { platform: "instagram", url, action: "trendsGrid" };
}

/** (R2) An own-insights read's first page: Facebook's Business Suite insights for the Page's asset id (else the public
 *  Page); Instagram's own profile (the driver checks it is the logged-in account's own). */
export function insightsStep(body: Extract<JobBody, { kind: "readInsights" }>): Step {
  if (body.platform === "facebook") return body.account.assetId ? { platform: "facebook", url: insightsUrl(body.account.assetId, "results"), action: "insightsResults" } : { platform: "facebook", url: pageUrl(body.account.id), action: "insightsFeed" };
  return { platform: "instagram", url: `${IG_HOME}${encodeURIComponent((body.account.handle || body.account.id).replace(/^@/, ""))}/`, action: "insightsProfile" };
}

export function accountsStep(platform: BrowserPlatform): Step {
  return platform === "facebook" ? { platform, url: PAGES_LIST, action: "accounts" } : { platform, url: IG_HOME, action: "accounts" };
}
