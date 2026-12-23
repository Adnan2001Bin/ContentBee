-- Down for 0026_post_comments: the comment helper (R4).
DROP TABLE IF EXISTS "post_comments";
ALTER TABLE "trend_settings" DROP COLUMN IF EXISTS "comments_on";
DELETE FROM "browser_jobs" WHERE "kind" IN ('readComments', 'postReply');
ALTER TABLE "browser_jobs" DROP CONSTRAINT IF EXISTS "browser_jobs_kind_check";
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_kind_check" CHECK ("browser_jobs"."kind" in ('publish', 'readMetrics', 'listAccounts', 'ping', 'readTrends', 'readInsights'));
