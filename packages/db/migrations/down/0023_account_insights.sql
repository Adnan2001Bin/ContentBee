-- Down for 0023_account_insights: the page's own insights (R2).
DROP TABLE IF EXISTS "account_insights";
ALTER TABLE "trend_settings" DROP COLUMN IF EXISTS "insights_on";
DELETE FROM "browser_jobs" WHERE "kind" = 'readInsights';
ALTER TABLE "browser_jobs" DROP CONSTRAINT IF EXISTS "browser_jobs_kind_check";
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_kind_check" CHECK ("browser_jobs"."kind" in ('publish', 'readMetrics', 'listAccounts', 'ping', 'readTrends'));
