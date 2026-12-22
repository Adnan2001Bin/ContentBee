CREATE TABLE "trend_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"on" boolean DEFAULT false NOT NULL,
	"picks" jsonb DEFAULT '{"competitors":[],"hashtags":[]}'::jsonb NOT NULL,
	"next_at" timestamp with time zone,
	"stops" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"resumed" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trend_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "trend_signals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"job_id" uuid,
	"platform" text NOT NULL,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"url" text NOT NULL,
	"format" text NOT NULL,
	"likes" bigint,
	"comments" bigint,
	"views" bigint,
	"snippet" text DEFAULT '' NOT NULL,
	"hook" text DEFAULT '' NOT NULL,
	"hashtags" text[] DEFAULT '{}'::text[] NOT NULL,
	"sound" text,
	"posted_at" timestamp with time zone,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "trend_signals_kind_check" CHECK ("trend_signals"."kind" in ('hashtag', 'explore', 'competitor'))
);
--> statement-breakpoint
ALTER TABLE "trend_signals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "browser_jobs" DROP CONSTRAINT "browser_jobs_kind_check";--> statement-breakpoint
ALTER TABLE "trend_settings" ADD CONSTRAINT "trend_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trend_signals" ADD CONSTRAINT "trend_signals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trend_signals_ws_read_idx" ON "trend_signals" USING btree ("workspace_id","read_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "trend_signals_ws_target_idx" ON "trend_signals" USING btree ("workspace_id","platform","kind","target");--> statement-breakpoint
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_kind_check" CHECK ("browser_jobs"."kind" in ('publish', 'readMetrics', 'listAccounts', 'ping', 'readTrends'));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "trend_settings" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "trend_signals" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- R1 security: RLS forced on the new workspace tables (as 0001 and 0006 did).
ALTER TABLE public.trend_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trend_signals FORCE ROW LEVEL SECURITY;
