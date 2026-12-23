CREATE TABLE "account_insights" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"job_id" uuid,
	"platform" text NOT NULL,
	"source" text DEFAULT 'browser' NOT NULL,
	"period_days" integer,
	"reach" bigint,
	"engaged" bigint,
	"followers" bigint,
	"followers_change" bigint,
	"profile_visits" bigint,
	"active_hours" jsonb,
	"active_days" jsonb,
	"formats" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"top_posts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sources" text[] DEFAULT '{}'::text[] NOT NULL,
	"read_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_insights" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "browser_jobs" DROP CONSTRAINT "browser_jobs_kind_check";--> statement-breakpoint
ALTER TABLE "trend_settings" ADD COLUMN "insights_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "account_insights" ADD CONSTRAINT "account_insights_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_insights_ws_platform_read_idx" ON "account_insights" USING btree ("workspace_id","platform","read_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_kind_check" CHECK ("browser_jobs"."kind" in ('publish', 'readMetrics', 'listAccounts', 'ping', 'readTrends', 'readInsights'));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "account_insights" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- R2 security: RLS forced on the new workspace table (as 0001, 0006 and 0022 did).
ALTER TABLE public.account_insights FORCE ROW LEVEL SECURITY;
