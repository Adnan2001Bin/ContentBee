-- Down for 0006_ai.
DROP TRIGGER IF EXISTS brand_kits_brain_version ON public.brand_kits;
DROP TRIGGER IF EXISTS product_media_brain_version ON public.product_media;
DROP TRIGGER IF EXISTS products_brain_version ON public.products;
DROP TRIGGER IF EXISTS workspaces_brain_version ON public.workspaces;
DROP FUNCTION IF EXISTS public.cb_brain_version_bump();
DROP FUNCTION IF EXISTS public.cb_brain_version_on_workspace();
DROP TABLE IF EXISTS "ai_usage";
DROP TABLE IF EXISTS "ai_spend_global";
DROP TABLE IF EXISTS "ai_runs";
DROP TABLE IF EXISTS "ai_cache";
ALTER TABLE "workspaces" DROP COLUMN IF EXISTS "brain_version";
