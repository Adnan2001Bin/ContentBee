ALTER TABLE "products" ADD COLUMN "billing_period" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "link_kind" text;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_billing_period_check" CHECK ("products"."billing_period" in ('month', 'year'));--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_link_kind_check" CHECK ("products"."link_kind" in ('signup', 'trial', 'demo'));