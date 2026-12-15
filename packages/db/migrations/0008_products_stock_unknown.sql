ALTER TABLE "products" DROP CONSTRAINT "products_stock_check";--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "stock" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "stock" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_stock_check" CHECK ("products"."stock" is null or "products"."stock" >= 0);--> statement-breakpoint
-- Stock 0 that nobody chose (onboarding saved 0 when the owner left availability unset) becomes unknown. An explicit
-- 0 from the product sheet or "Out of stock" in onboarding has availability 'out' and stays 0.
UPDATE "products" SET "stock" = NULL WHERE "stock" = 0 AND "availability" <> 'out';
