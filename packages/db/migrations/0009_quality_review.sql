ALTER TABLE "products" ADD COLUMN "color_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_runs" ADD COLUMN "needs_person" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_runs" ADD COLUMN "review" jsonb;