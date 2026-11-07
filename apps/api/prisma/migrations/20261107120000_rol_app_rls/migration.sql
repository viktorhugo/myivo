-- The API connects as the database owner (a superuser in the official Postgres
-- image), and superusers always bypass row-level security, even with FORCE.
-- Every isolated transaction (aislar-por-usuario.ts) now switches to this
-- role with SET LOCAL ROLE, so the existing policies are actually enforced.
-- Roles are cluster-wide: create it only once across databases.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cufeo_app') THEN
    CREATE ROLE cufeo_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;

-- Lets a non-superuser owner (stronger production setup) switch to the role too.
GRANT cufeo_app TO CURRENT_USER;

GRANT USAGE ON SCHEMA public TO cufeo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO cufeo_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO cufeo_app;
REVOKE ALL ON TABLE "_prisma_migrations" FROM cufeo_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO cufeo_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO cufeo_app;
