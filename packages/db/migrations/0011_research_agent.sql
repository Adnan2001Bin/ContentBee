ALTER TABLE "research_competitors" ADD COLUMN "label" text DEFAULT 'estimated' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_competitors" ADD COLUMN "basis" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_competitors" ADD COLUMN "url" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_findings" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "research_findings" ADD COLUMN "basis" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_reports" ADD COLUMN "made_by" text DEFAULT 'stand-in' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_reports" ADD COLUMN "fallback" text;--> statement-breakpoint
ALTER TABLE "research_reports" ADD COLUMN "searches" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "research_reports" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "research_reports" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;