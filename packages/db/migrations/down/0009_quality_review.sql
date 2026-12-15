-- Down for 0009_quality_review: the A3 review columns and the product's colour in words.
ALTER TABLE "quality_runs" DROP COLUMN IF EXISTS "review";
ALTER TABLE "quality_runs" DROP COLUMN IF EXISTS "needs_person";
ALTER TABLE "products" DROP COLUMN IF EXISTS "color_name";
