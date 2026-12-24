-- Down for 0029_plan_products (BT1): a software business's plans and features (billing period, what the link opens).
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_link_kind_check";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_billing_period_check";
ALTER TABLE "products" DROP COLUMN IF EXISTS "link_kind";
ALTER TABLE "products" DROP COLUMN IF EXISTS "billing_period";
