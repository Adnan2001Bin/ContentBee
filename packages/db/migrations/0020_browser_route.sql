CREATE TABLE "browser_device_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "browser_device_links_ws_id_key" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
ALTER TABLE "browser_device_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "browser_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"browser" text DEFAULT 'other' NOT NULL,
	"ext_version" text DEFAULT '' NOT NULL,
	"token_hash" text NOT NULL,
	"prev_token_hash" text,
	"token_rotated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_user_id" text,
	"last_seen_at" timestamp with time zone,
	"connected" boolean DEFAULT false NOT NULL,
	"connected_at" timestamp with time zone,
	"accounts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"logged_in" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"accounts_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "browser_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"platform" text,
	"social_account_id" uuid,
	"device_id" uuid,
	"body" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"result" jsonb,
	"error_code" text,
	"error_message" text,
	"error_stage" text,
	"step" text,
	"expires_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "browser_jobs_ws_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "browser_jobs_kind_check" CHECK ("browser_jobs"."kind" in ('publish', 'readMetrics', 'listAccounts', 'ping')),
	CONSTRAINT "browser_jobs_state_check" CHECK ("browser_jobs"."state" in ('pending', 'sent', 'done', 'failed', 'expired', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "browser_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "browser_pair_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "browser_pair_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "post_metrics" DROP CONSTRAINT "post_metrics_window_check";--> statement-breakpoint
ALTER TABLE "post_metrics" ADD COLUMN "source" text DEFAULT 'api' NOT NULL;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "link" text DEFAULT 'oauth' NOT NULL;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "avatar_url" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "publish_route" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "browser_ack_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "browser_ack_by" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "browser_paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "browser_device_links" ADD CONSTRAINT "browser_device_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_device_links" ADD CONSTRAINT "browser_device_links_device_id_browser_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."browser_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_device_links" ADD CONSTRAINT "browser_device_links_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_devices" ADD CONSTRAINT "browser_devices_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_device_id_browser_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."browser_devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_pair_codes" ADD CONSTRAINT "browser_pair_codes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_pair_codes" ADD CONSTRAINT "browser_pair_codes_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "browser_device_links_live_key" ON "browser_device_links" USING btree ("workspace_id","device_id") WHERE revoked_at is null;--> statement-breakpoint
CREATE INDEX "browser_device_links_device_idx" ON "browser_device_links" USING btree ("device_id");--> statement-breakpoint
CREATE UNIQUE INDEX "browser_devices_token_key" ON "browser_devices" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "browser_devices_prev_token_idx" ON "browser_devices" USING btree ("prev_token_hash") WHERE prev_token_hash is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "browser_jobs_ws_kind_key" ON "browser_jobs" USING btree ("workspace_id","kind","key");--> statement-breakpoint
CREATE INDEX "browser_jobs_state_idx" ON "browser_jobs" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "browser_pair_codes_ws_idx" ON "browser_pair_codes" USING btree ("workspace_id","expires_at");--> statement-breakpoint
ALTER TABLE "post_metrics" ADD CONSTRAINT "post_metrics_source_check" CHECK ("post_metrics"."source" in ('api', 'browser'));--> statement-breakpoint
ALTER TABLE "post_metrics" ADD CONSTRAINT "post_metrics_window_check" CHECK ("post_metrics"."window" in ('1h', '24h', '2d', '3d', '4d', '5d', '6d', '7d', 'weekly'));--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_link_check" CHECK ("social_accounts"."link" in ('oauth', 'browser'));--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_publish_route_check" CHECK ("workspaces"."publish_route" in ('api', 'browser'));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "browser_device_links" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "browser_jobs" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "browser_pair_codes" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- X1 security: RLS forced on the new workspace tables (as 0001 and 0006 did). browser_devices is global (one browser
-- can serve several workspaces); only the API's socket gateway and pairing read it, as cb_system.
ALTER TABLE public.browser_device_links FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.browser_pair_codes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.browser_jobs FORCE ROW LEVEL SECURITY;
