-- Down for 0013_telegram_queue: the Telegram webhook's hand-off to the `telegram` queue (A6 fix).
ALTER TABLE "telegram_updates" DROP COLUMN IF EXISTS "payload";
ALTER TABLE "telegram_updates" DROP COLUMN IF EXISTS "state";
ALTER TABLE "telegram_updates" DROP COLUMN IF EXISTS "stage";
ALTER TABLE "telegram_updates" DROP COLUMN IF EXISTS "attempts";
ALTER TABLE "telegram_updates" DROP COLUMN IF EXISTS "done_at";
