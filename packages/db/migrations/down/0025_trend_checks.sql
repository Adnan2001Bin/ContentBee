-- Down for 0025_trend_checks (R3): drop the trend checks and the trend-check switch.
DROP TABLE IF EXISTS "trend_checks";
ALTER TABLE "trend_settings" DROP COLUMN IF EXISTS "check_on";
