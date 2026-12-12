-- Down for 0001_security.
ALTER TABLE public.telegram_messages DROP CONSTRAINT telegram_messages_link_post_fk;
ALTER TABLE public.telegram_messages ADD CONSTRAINT telegram_messages_link_post_fk FOREIGN KEY (workspace_id, link_post_id) REFERENCES public.posts (workspace_id, id) ON DELETE SET NULL;
ALTER TABLE public.telegram_messages DROP CONSTRAINT telegram_messages_post_fk;
ALTER TABLE public.telegram_messages ADD CONSTRAINT telegram_messages_post_fk FOREIGN KEY (workspace_id, post_id) REFERENCES public.posts (workspace_id, id) ON DELETE SET NULL;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM cb_app, cb_system;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM cb_app, cb_system;
REVOKE USAGE ON SCHEMA public FROM cb_app, cb_system;
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relforcerowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I NO FORCE ROW LEVEL SECURITY', r.relname);
  END LOOP;
END $$;
