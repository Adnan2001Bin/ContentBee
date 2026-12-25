/* The driver actions per platform (inside the page). Each module is versioned (DRIVER_VERSION). */
import type { DriverCtx, StepResult } from "./common";
import { accounts as fbAccounts, DRIVER_VERSION as FB_ACCOUNTS } from "./facebook/accounts";
import { metrics as fbMetrics, DRIVER_VERSION as FB_METRICS } from "./facebook/metrics";
import { comments as fbComments, reply as fbReply, replyInbox as fbReplyInbox, DRIVER_VERSION as FB_COMMENTS } from "./facebook/comments";
import { comments as igComments, reply as igReply, DRIVER_VERSION as IG_COMMENTS } from "./instagram/comments";
import { page as fbTrendsPage, DRIVER_VERSION as FB_TRENDS } from "./facebook/trends";
import { audience as fbInsightsAudience, feed as fbInsightsFeed, results as fbInsightsResults, DRIVER_VERSION as FB_INSIGHTS } from "./facebook/insights";
import { account as igInsightsAccount, post as igInsightsPost, profile as igInsightsProfile, DRIVER_VERSION as IG_INSIGHTS } from "./instagram/insights";
import { grid as igTrendsGrid, post as igTrendsPost, DRIVER_VERSION as IG_TRENDS } from "./instagram/trends";
import { locate as fbLocate, photo as fbPhoto, publish as fbPublish, DRIVER_VERSION as FB_PUBLISH } from "./facebook/publish";
import { accounts as igAccounts, DRIVER_VERSION as IG_ACCOUNTS } from "./instagram/accounts";
import { metrics as igMetrics, DRIVER_VERSION as IG_METRICS } from "./instagram/metrics";
import { accounts as liAccounts, accountsMe as liAccountsMe, accountsPage as liAccountsPage, DRIVER_VERSION as LI_ACCOUNTS } from "./linkedin/accounts";
import { comments as liComments, reply as liReply, DRIVER_VERSION as LI_COMMENTS } from "./linkedin/comments";
import { metrics as liMetrics, views as liViews, DRIVER_VERSION as LI_METRICS } from "./linkedin/metrics";
import { latest as liLatest, publish as liPublish, DRIVER_VERSION as LI_PUBLISH } from "./linkedin/publish";
import { latest as igLatest, publish as igPublish, verify as igVerify, DRIVER_VERSION as IG_PUBLISH } from "./instagram/publish";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Action = (body: any, ctx: DriverCtx, data: any) => Promise<StepResult>;

export const ACTIONS: Record<string, Record<string, Action>> = {
  facebook: { publish: fbPublish, locate: fbLocate, photo: fbPhoto, metrics: fbMetrics, accounts: fbAccounts, trendsPage: fbTrendsPage, insightsResults: fbInsightsResults, insightsAudience: fbInsightsAudience, insightsFeed: fbInsightsFeed, comments: fbComments, reply: fbReply, replyInbox: fbReplyInbox },
  instagram: { publish: igPublish, latest: igLatest, verify: igVerify, metrics: igMetrics, accounts: igAccounts, trendsGrid: igTrendsGrid, trendsPost: igTrendsPost, insightsProfile: igInsightsProfile, insightsAccount: igInsightsAccount, insightsPost: igInsightsPost, comments: igComments, reply: igReply },
  linkedin: { publish: liPublish, latest: liLatest, metrics: liMetrics, metricsViews: liViews, accounts: liAccounts, accountsMe: liAccountsMe, accountsPage: liAccountsPage, comments: liComments, reply: liReply },
};

export const DRIVER_VERSIONS = [FB_PUBLISH, FB_METRICS, FB_ACCOUNTS, FB_TRENDS, FB_INSIGHTS, IG_PUBLISH, IG_METRICS, IG_ACCOUNTS, IG_TRENDS, IG_INSIGHTS, FB_COMMENTS, IG_COMMENTS, LI_PUBLISH, LI_METRICS, LI_ACCOUNTS, LI_COMMENTS];
