-- Down for 0021_browser_job_steps: the browser jobs' step history (X1 round 9).
ALTER TABLE "browser_jobs" DROP COLUMN IF EXISTS "steps";
