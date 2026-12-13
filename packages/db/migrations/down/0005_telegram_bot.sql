-- Down for 0005_telegram_bot.
DROP INDEX IF EXISTS "telegram_messages_chat_at_idx";
ALTER TABLE "telegram_links" DROP COLUMN IF EXISTS "reports_sent";
