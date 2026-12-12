-- Security layer (specs/backend/data-model.md §2, security.md). Needs the roles from src/sql/bootstrap-roles.sql.
-- 1. RLS is FORCED on every table that has it, so even the table owner (cb_migrator) is filtered.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.relname);
  END LOOP;
END $$;
--> statement-breakpoint
-- 2. Grants. cb_app: request and job code (RLS applies). cb_system: BYPASSRLS, named cross-workspace queries only.
GRANT USAGE ON SCHEMA public TO cb_app, cb_system;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO cb_app, cb_system;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO cb_app, cb_system;
--> statement-breakpoint
-- 3. The audit log is append-only for the app.
REVOKE UPDATE, DELETE ON TABLE public.audit_events FROM cb_app;
--> statement-breakpoint
-- 4. The plan catalogue is read-only for the app (changed by migrations and seeds).
REVOKE INSERT, UPDATE, DELETE ON TABLE public.plans FROM cb_app;
--> statement-breakpoint
-- 5. Composite foreign keys can't SET NULL the whole key (workspace_id is NOT NULL): null only the post column (Postgres 15+).
ALTER TABLE public.telegram_messages DROP CONSTRAINT telegram_messages_post_fk;
--> statement-breakpoint
ALTER TABLE public.telegram_messages ADD CONSTRAINT telegram_messages_post_fk FOREIGN KEY (workspace_id, post_id) REFERENCES public.posts (workspace_id, id) ON DELETE SET NULL (post_id);
--> statement-breakpoint
ALTER TABLE public.telegram_messages DROP CONSTRAINT telegram_messages_link_post_fk;
--> statement-breakpoint
ALTER TABLE public.telegram_messages ADD CONSTRAINT telegram_messages_link_post_fk FOREIGN KEY (workspace_id, link_post_id) REFERENCES public.posts (workspace_id, id) ON DELETE SET NULL (link_post_id);
