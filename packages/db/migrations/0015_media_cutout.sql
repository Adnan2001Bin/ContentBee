ALTER TABLE "media_assets" ADD COLUMN "cutout_choice" text;--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "info" jsonb;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_cutout_choice_check" CHECK ("media_assets"."cutout_choice" is null or "media_assets"."cutout_choice" in ('cutout', 'framed'));