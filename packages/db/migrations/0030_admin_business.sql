CREATE TABLE "admin_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "announcements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"level" text DEFAULT 'info' NOT NULL,
	"audience" text DEFAULT 'all' NOT NULL,
	"audience_id" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcements_level_check" CHECK ("announcements"."level" in ('info', 'warning', 'critical')),
	CONSTRAINT "announcements_audience_check" CHECK ("announcements"."audience" in ('all', 'plan', 'workspace')),
	CONSTRAINT "announcements_target_check" CHECK (("announcements"."audience" = 'all') = ("announcements"."audience_id" is null)),
	CONSTRAINT "announcements_dates_check" CHECK ("announcements"."ends_at" is null or "announcements"."ends_at" > "announcements"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "refunded" numeric(14, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "price" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "pending_price" numeric(14, 2);--> statement-breakpoint
CREATE INDEX "announcements_starts_at_idx" ON "announcements" USING btree ("starts_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ai_usage_at_idx" ON "ai_usage" USING btree ("at");--> statement-breakpoint
-- AD2 security: customers' requests (cb_app) may read the product settings, never change them. Announcements are read and
-- written only as cb_system: the API picks the ones meant for the workspace that asks.
REVOKE ALL ON TABLE public.admin_settings, public.announcements FROM cb_app;--> statement-breakpoint
GRANT SELECT ON TABLE public.admin_settings TO cb_app;--> statement-breakpoint
-- AD2 permissions for the built-in roles of a database that already has them (a new database gets them from the code,
-- syncAdminRoles). A key is never added twice; a description changes only when nobody edited it.
UPDATE public.admin_roles SET permissions = permissions || ARRAY(SELECT k FROM unnest(ARRAY['billing.view', 'system.view']::text[]) AS k WHERE k <> ALL (permissions)), updated_at = now() WHERE id = 'support';--> statement-breakpoint
UPDATE public.admin_roles SET permissions = permissions || ARRAY(SELECT k FROM unnest(ARRAY['billing.view', 'billing.manage']::text[]) AS k WHERE k <> ALL (permissions)), updated_at = now() WHERE id = 'billing';--> statement-breakpoint
UPDATE public.admin_roles SET permissions = permissions || ARRAY(SELECT k FROM unnest(ARRAY['billing.view', 'ai.view', 'system.view']::text[]) AS k WHERE k <> ALL (permissions)), updated_at = now() WHERE id = 'read_only';--> statement-breakpoint
UPDATE public.admin_roles SET description = 'Helps customers: finds people and workspaces, views a workspace as the customer, sees billing and system health, reads the audit log.' WHERE id = 'support' AND description = 'Helps customers: finds people and workspaces, views a workspace as the customer, reads the audit log.';--> statement-breakpoint
UPDATE public.admin_roles SET description = 'Looks after payments: subscriptions, trials, refunds and extra posts.' WHERE id = 'billing' AND description = 'Looks after plans and payments (billing tools arrive with AD2).';--> statement-breakpoint
UPDATE public.admin_roles SET description = 'Sees people, workspaces, billing, AI costs, system health, staff and the audit log. Changes nothing.' WHERE id = 'read_only' AND description = 'Sees every admin page and changes nothing.';
