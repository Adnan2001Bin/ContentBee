ALTER TABLE "posts" ADD COLUMN "plan" jsonb;--> statement-breakpoint
ALTER TABLE "research_findings" ADD COLUMN "rejected" jsonb DEFAULT '[]'::jsonb NOT NULL;