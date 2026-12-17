ALTER TABLE "ai_runs" ADD COLUMN "owner" text;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "lease_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "starts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "ai_runs_running_lease_idx" ON "ai_runs" USING btree ("lease_until") WHERE status = 'running';