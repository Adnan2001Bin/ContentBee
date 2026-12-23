CREATE TABLE "trend_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"window" text NOT NULL,
	"outcome" text DEFAULT 'running' NOT NULL,
	"skip" text,
	"text" text DEFAULT '' NOT NULL,
	"by" text DEFAULT 'rules' NOT NULL,
	"trend" jsonb,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"post_id" uuid,
	"run_id" uuid,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "trend_checks_outcome_check" CHECK ("trend_checks"."outcome" in ('running', 'suggested', 'none'))
);
--> statement-breakpoint
ALTER TABLE "trend_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "trend_settings" ADD COLUMN "check_on" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "trend_checks" ADD CONSTRAINT "trend_checks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trend_checks_ws_window_key" ON "trend_checks" USING btree ("workspace_id","window");--> statement-breakpoint
CREATE INDEX "trend_checks_ws_at_idx" ON "trend_checks" USING btree ("workspace_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "trend_checks" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- R3 security: RLS forced on the new workspace table (as 0001, 0006, 0022 and 0023 did).
ALTER TABLE public.trend_checks FORCE ROW LEVEL SECURITY;
