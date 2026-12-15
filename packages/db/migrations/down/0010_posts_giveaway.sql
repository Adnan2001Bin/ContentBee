-- Down for 0010_posts_giveaway: the giveaway the owner set on a post (A3 browser-test fix).
ALTER TABLE "posts" DROP COLUMN IF EXISTS "giveaway";
