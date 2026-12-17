-- Down for 0015_media_cutout: the owner's cut-out choice per product photo and a cut-out's measured edges (A7 browser test).
ALTER TABLE "media_assets" DROP CONSTRAINT IF EXISTS "media_assets_cutout_choice_check";
ALTER TABLE "media_assets" DROP COLUMN IF EXISTS "info";
ALTER TABLE "media_assets" DROP COLUMN IF EXISTS "cutout_choice";
