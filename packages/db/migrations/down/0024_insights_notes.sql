-- Down for 0024_insights_notes (R2 fix): drop the insights notes column.
ALTER TABLE "account_insights" DROP COLUMN IF EXISTS "notes";
