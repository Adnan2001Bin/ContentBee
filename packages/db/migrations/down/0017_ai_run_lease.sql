-- Down for 0017_ai_run_lease: AI runs' lease and owner (A8 fix: stuck jobs).
DROP INDEX IF EXISTS "ai_runs_running_lease_idx";
ALTER TABLE "ai_runs" DROP COLUMN IF EXISTS "starts";
ALTER TABLE "ai_runs" DROP COLUMN IF EXISTS "lease_until";
ALTER TABLE "ai_runs" DROP COLUMN IF EXISTS "owner";
