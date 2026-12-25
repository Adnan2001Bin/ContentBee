-- Down for 0030_admin_business (AD2): plan edits, product settings, announcements, the subscription's own price, refunds,
-- and the AD2 permission keys (built-in and custom roles).
UPDATE public.admin_roles SET permissions = ARRAY(SELECT t.k FROM unnest(permissions) WITH ORDINALITY AS t(k, i) WHERE t.k NOT IN ('billing.view', 'billing.manage', 'plans.manage', 'ai.view', 'system.view', 'system.manage', 'settings.manage') ORDER BY t.i);
UPDATE public.admin_roles SET description = 'Helps customers: finds people and workspaces, views a workspace as the customer, reads the audit log.' WHERE id = 'support' AND description = 'Helps customers: finds people and workspaces, views a workspace as the customer, sees billing and system health, reads the audit log.';
UPDATE public.admin_roles SET description = 'Looks after plans and payments (billing tools arrive with AD2).' WHERE id = 'billing' AND description = 'Looks after payments: subscriptions, trials, refunds and extra posts.';
UPDATE public.admin_roles SET description = 'Sees every admin page and changes nothing.' WHERE id = 'read_only' AND description = 'Sees people, workspaces, billing, AI costs, system health, staff and the audit log. Changes nothing.';
DROP INDEX IF EXISTS "ai_usage_at_idx";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "pending_price";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "price";
ALTER TABLE "plans" DROP COLUMN IF EXISTS "edited_at";
ALTER TABLE "invoices" DROP COLUMN IF EXISTS "refunded";
DROP TABLE IF EXISTS "announcements";
DROP TABLE IF EXISTS "admin_settings";
