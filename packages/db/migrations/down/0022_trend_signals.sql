-- Down for 0022_trend_signals: trend reading (R1).
DROP TABLE IF EXISTS "trend_signals";
DROP TABLE IF EXISTS "trend_settings";
DELETE FROM "browser_jobs" WHERE "kind" = 'readTrends';
ALTER TABLE "browser_jobs" DROP CONSTRAINT IF EXISTS "browser_jobs_kind_check";
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_kind_check" CHECK ("browser_jobs"."kind" in ('publish', 'readMetrics', 'listAccounts', 'ping'));
