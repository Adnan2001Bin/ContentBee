/* Which page a job's first step opens and which driver action runs there (the service worker uses it; no DOM). One
   planner per platform; a kind a platform has no planner for is refused before a tab opens (lib/guards.ts). */
import type { BrowserPlatform, JobBody } from "@contentbee/shared/rules/browser-protocol";
import { composerUrl, insightsUrl, pageUrl, PAGES_LIST } from "./facebook/urls";
import { asPage, composerUrl as linkedinComposer, FEED, postListUrls } from "./linkedin/urls";

export type Step = { platform: BrowserPlatform; url: string; action: string; data?: unknown };
type Next = Omit<Step, "platform">;
type Body<K extends JobBody["kind"]> = Extract<JobBody, { kind: K }>;

type Plan = {
  publish(b: Body<"publish">): Next;
  reply(b: Body<"postReply">): Next;
  accounts(): Next;
  /** (R1) A trend read's first page. */
  trends?(b: Body<"readTrends">): Next;
  /** (R2) An own-insights read's first page. */
  insights?(b: Body<"readInsights">): Next;
};

/** The most pages one job may open in a row (Instagram: post → profile → up to 4 posts; Facebook: composer → the
 *  Page twice → up to 3 photo pages; LinkedIn: post → its two lists of posts, twice). */
export const MAX_STEPS = 7;
/** The most pages one look for a platform's accounts may open (LinkedIn: home → the profile → up to 5 Pages). */
export const MAX_ACCOUNT_STEPS = 8;

const IG_HOME = "https://www.instagram.com/";
const igProfile = (a: { handle: string; id: string }) => `${IG_HOME}${encodeURIComponent((a.handle || a.id).replace(/^@/, ""))}/`;

const PLANS: Record<BrowserPlatform, Plan> = {
  facebook: {
    // "check" looks at the public Page; a post goes through the Business Suite composer, which needs the Page's asset
    // id (without it the driver stops at once on the Pages list and asks to look for the Pages again).
    publish: (b) => (b.mode === "check" ? { url: pageUrl(b.account.id), action: "locate", data: { mode: "check" } } : { url: b.account.assetId ? composerUrl(b.account.assetId) : PAGES_LIST, action: "publish" }),
    reply: (b) => ({ url: b.url, action: "reply" }),
    accounts: () => ({ url: PAGES_LIST, action: "accounts" }),
    trends: (b) => ({ url: `https://www.facebook.com/${target(b)}`, action: "trendsPage" }),
    // Business Suite insights for the Page's asset id, else the public Page
    insights: (b) => (b.account.assetId ? { url: insightsUrl(b.account.assetId, "results"), action: "insightsResults" } : { url: pageUrl(b.account.id), action: "insightsFeed" }),
  },
  instagram: {
    publish: (b) => (b.mode === "check" ? { url: igProfile(b.account), action: "latest", data: { mode: "check" } } : { url: IG_HOME, action: "publish" }),
    reply: (b) => ({ url: b.url, action: "reply" }),
    accounts: () => ({ url: IG_HOME, action: "accounts" }),
    // the hashtag page, Explore or a profile (then its posts)
    trends: (b) => ({ url: b.target.kind === "hashtag" ? `${IG_HOME}explore/tags/${target(b)}/` : b.target.kind === "explore" ? `${IG_HOME}explore/` : `${IG_HOME}${target(b)}/`, action: "trendsGrid" }),
    // the own profile (the driver checks it is the logged-in account's own)
    insights: (b) => ({ url: igProfile(b.account), action: "insightsProfile" }),
  },
  // (LI1) a Company Page posts from its admin view, a profile from the home page; no trend or insights reads
  linkedin: {
    publish: (b) => (b.mode === "check" ? { url: postListUrls(b.account)[0], action: "latest", data: { mode: "check", since: null, i: 0, look: 1 } } : { url: linkedinComposer(b.account), action: "publish" }),
    // a Page answers from its admin list of posts: LinkedIn's newer post page (2026-12) has no way to comment as the
    // Page, the admin list still has its "switching identity" menu; a profile answers on the post's own page
    reply: (b) => ({ url: /^\d+$/.test(b.account.id) ? postListUrls(b.account)[0] : asPage(b.url, b.account), action: "reply" }),
    accounts: () => ({ url: FEED, action: "accounts" }),
  },
};

const target = (b: Body<"readTrends">) => encodeURIComponent(b.target.value.replace(/^[@#]/, ""));

/** Whether this extension has a driver for this kind of job on its platform. */
export function canRun(b: JobBody): boolean {
  if (b.kind === "readTrends") return !!PLANS[b.platform].trends;
  if (b.kind === "readInsights") return !!PLANS[b.platform].insights;
  return true;
}

export function firstStep(body: Exclude<JobBody, { kind: "ping" | "listAccounts" }>): Step {
  const { platform } = body;
  const plan = PLANS[platform];
  switch (body.kind) {
    case "readMetrics":
      return { platform, url: body.url, action: "metrics" };
    // (R4) the own posts' comments, one post page after the other; an approved reply on our own post's page
    case "readComments":
      return { platform, url: body.posts[0].url, action: "comments" };
    case "postReply":
      return { platform, ...plan.reply(body) };
    case "readTrends":
      if (!plan.trends) throw new Error(`no trend reads on ${platform}`);
      return { platform, ...plan.trends(body) };
    case "readInsights":
      if (!plan.insights) throw new Error(`no insights reads on ${platform}`);
      return { platform, ...plan.insights(body) };
    case "publish":
      return { platform, ...plan.publish(body) };
  }
}

export const accountsStep = (platform: BrowserPlatform): Step => ({ platform, ...PLANS[platform].accounts() });
