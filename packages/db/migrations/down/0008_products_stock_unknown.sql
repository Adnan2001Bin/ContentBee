-- Down for 0008_products_stock_unknown: unknown stock goes back to 0 (the old default).
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_stock_check";
UPDATE "products" SET "stock" = 0 WHERE "stock" IS NULL;
ALTER TABLE "products" ALTER COLUMN "stock" SET DEFAULT 0;
ALTER TABLE "products" ALTER COLUMN "stock" SET NOT NULL;
ALTER TABLE "products" ADD CONSTRAINT "products_stock_check" CHECK ("products"."stock" >= 0);
