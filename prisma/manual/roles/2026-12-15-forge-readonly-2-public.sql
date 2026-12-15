-- OWN-07 read-only database role, step 2 of 2: SELECT on the app schema public.
-- Apply only after step 1 (2026-12-15-forge-readonly-1-role-sandbox.sql) has been
-- checked on dev_perm. psql, owner role, one transaction:
--   psql "$OWNER_URL" -X -v ON_ERROR_STOP=1 -1 -f <this file>
-- Idempotent. SELECT only: tables now, sequences now (none today), and the same for
-- tables and sequences that the owner role creates later (default privileges), so the
-- nightly dump does not start failing on the next new table.

GRANT USAGE ON SCHEMA public TO forge_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO forge_readonly;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO forge_readonly;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO forge_readonly;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON SEQUENCES TO forge_readonly;
