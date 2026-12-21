-- Down for 0020_browser_route: the browser route (X1).
DROP TABLE IF EXISTS "browser_jobs";
DROP TABLE IF EXISTS "browser_pair_codes";
DROP TABLE IF EXISTS "browser_device_links";
DROP TABLE IF EXISTS "browser_devices";
DELETE FROM "post_metrics" WHERE "window" in ('2d', '3d', '4d', '5d', '6d');
ALTER TABLE "post_metrics" DROP CONSTRAINT IF EXISTS "post_metrics_window_check";
ALTER TABLE "post_metrics" ADD CONSTRAINT "post_metrics_window_check" CHECK ("post_metrics"."window" in ('1h', '24h', '7d', 'weekly'));
ALTER TABLE "post_metrics" DROP CONSTRAINT IF EXISTS "post_metrics_source_check";
ALTER TABLE "post_metrics" DROP COLUMN IF EXISTS "source";
ALTER TABLE "social_accounts" DROP CONSTRAINT IF EXISTS "social_accounts_link_check";
ALTER TABLE "social_accounts" DROP COLUMN IF EXISTS "link";
ALTER TABLE "social_accounts" DROP COLUMN IF EXISTS "avatar_url";
ALTER TABLE "workspaces" DROP CONSTRAINT IF EXISTS "workspaces_publish_route_check";
ALTER TABLE "workspaces" DROP COLUMN IF EXISTS "publish_route";
ALTER TABLE "workspaces" DROP COLUMN IF EXISTS "browser_ack_at";
ALTER TABLE "workspaces" DROP COLUMN IF EXISTS "browser_ack_by";
ALTER TABLE "workspaces" DROP COLUMN IF EXISTS "browser_paused";
