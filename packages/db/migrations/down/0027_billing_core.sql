-- Down for 0027_billing_core (B11a): the billing core with the fake provider.
DROP TABLE IF EXISTS "post_credit_ledger";
DROP TABLE IF EXISTS "trial_claims";
DROP TABLE IF EXISTS "fake_billing";
CREATE TABLE IF NOT EXISTS "video_credit_ledger" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" text NOT NULL,
	"ref" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "video_credit_ledger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "video_credit_ledger" ADD CONSTRAINT "video_credit_ledger_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "video_credit_ledger_ws_at_idx" ON "video_credit_ledger" USING btree ("workspace_id","at");
CREATE POLICY "workspace_isolation" ON "video_credit_ledger" AS PERMISSIVE FOR ALL TO public USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
ALTER TABLE public.video_credit_ledger FORCE ROW LEVEL SECURITY;
ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "invoices_kind_check";
ALTER TABLE "invoices" DROP COLUMN IF EXISTS "kind";
ALTER TABLE "invoices" DROP COLUMN IF EXISTS "description";
ALTER TABLE "plans" DROP COLUMN IF EXISTS "gates";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "trial_started_at";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "trial_ends_at";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "current_period_start";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "grace_until";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "read_only_at";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "read_only_until";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "pending_plan_id";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "pending_cycle";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "created_at";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "trial_refused";
DELETE FROM "subscriptions" WHERE "status" = 'incomplete';
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_status_check";
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_status_check" CHECK ("subscriptions"."status" in ('trialing', 'active', 'past_due', 'canceled'));
UPDATE "workspaces" SET "status" = 'active' WHERE "status" = 'read_only';
ALTER TABLE "workspaces" DROP CONSTRAINT IF EXISTS "workspaces_status_check";
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_status_check" CHECK ("workspaces"."status" in ('setup', 'active', 'deletion_pending'));
