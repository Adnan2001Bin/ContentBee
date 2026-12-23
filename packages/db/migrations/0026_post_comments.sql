CREATE TABLE "post_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"post_id" uuid,
	"platform" text NOT NULL,
	"post_url" text NOT NULL,
	"key" text NOT NULL,
	"external_id" text NOT NULL,
	"author" text NOT NULL,
	"text" text NOT NULL,
	"commented_at" timestamp with time zone,
	"read_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"kind" text,
	"flag" text,
	"suggestion" text,
	"by" text,
	"reply" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"job_key" text,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"replied_at" timestamp with time zone,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_comments_status_check" CHECK ("post_comments"."status" in ('new', 'suggested', 'flagged', 'approved', 'posting', 'replied', 'failed', 'skipped'))
);
--> statement-breakpoint
ALTER TABLE "post_comments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "browser_jobs" DROP CONSTRAINT "browser_jobs_kind_check";--> statement-breakpoint
ALTER TABLE "trend_settings" ADD COLUMN "comments_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "post_comments" ADD CONSTRAINT "post_comments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "post_comments_ws_key" ON "post_comments" USING btree ("workspace_id","key");--> statement-breakpoint
CREATE INDEX "post_comments_ws_status_idx" ON "post_comments" USING btree ("workspace_id","status","read_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "post_comments_read_idx" ON "post_comments" USING btree ("read_at");--> statement-breakpoint
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_kind_check" CHECK ("browser_jobs"."kind" in ('publish', 'readMetrics', 'listAccounts', 'ping', 'readTrends', 'readInsights', 'readComments', 'postReply'));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "post_comments" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);-- R4 security: RLS forced on the new workspace table (as 0001, 0006, 0022 and 0023 did).
ALTER TABLE public.post_comments FORCE ROW LEVEL SECURITY;
