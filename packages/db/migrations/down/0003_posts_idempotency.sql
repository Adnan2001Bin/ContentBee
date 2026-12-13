-- Down for 0003_posts_idempotency.
DROP INDEX IF EXISTS "posts_ws_idempotency_key";
ALTER TABLE "posts" DROP COLUMN "idempotency_key";
