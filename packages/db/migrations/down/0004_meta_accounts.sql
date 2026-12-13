-- Down for 0004_meta_accounts.
DROP TABLE IF EXISTS "platform_data_requests";
DROP INDEX IF EXISTS "social_accounts_platform_user_idx";
ALTER TABLE "social_accounts" DROP COLUMN IF EXISTS "platform_user_id";
