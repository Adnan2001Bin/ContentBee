CREATE TABLE "brain_lessons" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"area" text NOT NULL,
	"text" text NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"effect" jsonb,
	"by" text NOT NULL,
	"undone" boolean DEFAULT false NOT NULL,
	"model" text,
	"prompt_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brain_lessons_ws_key" UNIQUE("workspace_id","key"),
	CONSTRAINT "brain_lessons_area_check" CHECK ("brain_lessons"."area" in ('caption', 'topic', 'timing', 'format', 'product', 'image', 'offer')),
	CONSTRAINT "brain_lessons_by_check" CHECK ("brain_lessons"."by" in ('ai', 'rules'))
);
--> statement-breakpoint
ALTER TABLE "brain_lessons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brain_signals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"post_id" uuid,
	"member_id" uuid,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"learned_at" timestamp with time zone,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brain_signals_kind_check" CHECK ("brain_signals"."kind" in ('edit', 'reject'))
);
--> statement-breakpoint
ALTER TABLE "brain_signals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "insights" ADD COLUMN "explanation" jsonb;--> statement-breakpoint
ALTER TABLE "brain_lessons" ADD CONSTRAINT "brain_lessons_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_signals" ADD CONSTRAINT "brain_signals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_signals" ADD CONSTRAINT "brain_signals_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brain_lessons_ws_created_idx" ON "brain_lessons" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "brain_signals_ws_at_idx" ON "brain_signals" USING btree ("workspace_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "brain_lessons" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "brain_signals" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- A9 security: RLS forced on the new workspace tables (as 0001 and 0006 did).
ALTER TABLE public.brain_signals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.brain_lessons FORCE ROW LEVEL SECURITY;
