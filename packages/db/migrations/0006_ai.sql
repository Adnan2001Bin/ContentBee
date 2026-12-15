CREATE TABLE "ai_cache" (
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_cache_workspace_id_key_pk" PRIMARY KEY("workspace_id","key")
);
--> statement-breakpoint
ALTER TABLE "ai_cache" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"member_id" uuid,
	"task" text NOT NULL,
	"prompt_version" text DEFAULT '' NOT NULL,
	"provider" text DEFAULT '' NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"input_hash" text DEFAULT '' NOT NULL,
	"idem_key" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"input" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output" jsonb,
	"error" text,
	"progress" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "ai_runs_status_check" CHECK ("ai_runs"."status" in ('queued', 'running', 'done', 'failed')),
	CONSTRAINT "ai_runs_progress_check" CHECK ("ai_runs"."progress" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "ai_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_spend_global" (
	"period" text PRIMARY KEY NOT NULL,
	"micros" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_spend_global_micros_check" CHECK ("ai_spend_global"."micros" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ai_usage" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"member_id" uuid,
	"task" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" text DEFAULT 'reserved' NOT NULL,
	"estimate_micros" bigint DEFAULT 0 NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"searches" integer DEFAULT 0 NOT NULL,
	"images" integer DEFAULT 0 NOT NULL,
	"renders" integer DEFAULT 0 NOT NULL,
	"run_id" uuid,
	"job_id" text,
	"request_id" text,
	"global_period" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_at" timestamp with time zone,
	CONSTRAINT "ai_usage_status_check" CHECK ("ai_usage"."status" in ('reserved', 'recorded', 'released')),
	CONSTRAINT "ai_usage_money_check" CHECK ("ai_usage"."estimate_micros" >= 0 and "ai_usage"."cost_micros" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ai_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "brain_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_cache" ADD CONSTRAINT "ai_cache_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."members"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_runs_ws_created_idx" ON "ai_runs" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "ai_runs_ws_idem_active_key" ON "ai_runs" USING btree ("workspace_id","idem_key") WHERE idem_key is not null and status in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "ai_usage_ws_at_idx" ON "ai_usage" USING btree ("workspace_id","at");--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "ai_cache" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "ai_runs" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "ai_usage" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- A1 security: RLS forced on the new workspace tables (as 0001 did for the first ones).
ALTER TABLE public.ai_usage FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_cache FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The usage meter is never deleted by the app (a reservation is recorded or released, not removed).
REVOKE DELETE ON TABLE public.ai_usage FROM cb_app;
--> statement-breakpoint
-- The global spend total: sums only; the app reads and adjusts it, never deletes it.
REVOKE DELETE ON TABLE public.ai_spend_global FROM cb_app;
--> statement-breakpoint
-- Brain version (architecture.md §6): goes up when what the AI knows about the business changes.
CREATE OR REPLACE FUNCTION public.cb_brain_version_on_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.brain_version = OLD.brain_version AND
     ROW(NEW.name, NEW.category, NEW.about, NEW.audience, NEW.website, NEW.city, NEW.phone, NEW.opening_hours, NEW.delivery,
         NEW.orders_by_inbox, NEW.caption_languages, NEW.default_language, NEW.currency, NEW.locale, NEW.timezone,
         NEW.region_country, NEW.region_market, NEW.markets)
     IS DISTINCT FROM
     ROW(OLD.name, OLD.category, OLD.about, OLD.audience, OLD.website, OLD.city, OLD.phone, OLD.opening_hours, OLD.delivery,
         OLD.orders_by_inbox, OLD.caption_languages, OLD.default_language, OLD.currency, OLD.locale, OLD.timezone,
         OLD.region_country, OLD.region_market, OLD.markets)
  THEN
    NEW.brain_version := OLD.brain_version + 1;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER workspaces_brain_version BEFORE UPDATE ON public.workspaces FOR EACH ROW EXECUTE FUNCTION public.cb_brain_version_on_workspace();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cb_brain_version_bump() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.workspaces SET brain_version = brain_version + 1
   WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.workspace_id ELSE NEW.workspace_id END;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER products_brain_version AFTER INSERT OR UPDATE OR DELETE ON public.products FOR EACH ROW EXECUTE FUNCTION public.cb_brain_version_bump();
--> statement-breakpoint
CREATE TRIGGER product_media_brain_version AFTER INSERT OR UPDATE OR DELETE ON public.product_media FOR EACH ROW EXECUTE FUNCTION public.cb_brain_version_bump();
--> statement-breakpoint
CREATE TRIGGER brand_kits_brain_version AFTER INSERT OR UPDATE OR DELETE ON public.brand_kits FOR EACH ROW EXECUTE FUNCTION public.cb_brain_version_bump();
