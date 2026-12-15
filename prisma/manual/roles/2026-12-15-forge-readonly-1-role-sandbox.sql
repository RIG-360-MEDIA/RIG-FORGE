-- OWN-07 read-only database role, step 1 of 2: the role and the SANDBOX schema grants.
-- Plan ST7.05.02 / OWN-07; G-S7.05 H-01, R-06 (2); INCIDENT-2026-12-15-prod-probe-table.
--
-- NOT a schema migration: not in ORDER.txt, never run by apply-manual-sql.mjs or CI.
-- Applied once per database with psql as the owner role, in ONE transaction, right
-- after a fresh dump that has been verified (counts + sha256):
--   RO_VERIFIER="$(cat verifier-file)" psql "$OWNER_URL" -X -v ON_ERROR_STOP=1 -1 -f <this file>
-- RO_VERIFIER (read with \getenv, psql 15+, so it is not on the command line) is a
-- SCRAM-SHA-256 verifier ('SCRAM-SHA-256$4096:...') computed on the box that keeps the
-- password (t8). The password itself never reaches the server, this file, a log or a
-- terminal; the verifier (a salted hash of a 256-bit random password) may appear in the
-- server log if DDL logging is on. Re-running is safe: the role is created only if
-- absent (an existing role keeps its password); attributes, GRANT and ALTER ROLE SET
-- are re-applied idempotently.
--
-- What the role can do: log in (at most 5 sessions), read. Read-only is ENFORCED by
-- privileges (SELECT only, below). Sessions also START read-only
-- (default_transaction_read_only = on, a role setting applied by the server, which the
-- Supabase pooler cannot drop the way it drops PGOPTIONS); that is defence in depth
-- only: a session may turn it off, and PUBLIC keeps TEMP on the database, so such a
-- session could create its own temp tables (session-local, no effect on any table).
-- BYPASSRLS: every table in public has row-level security on; without it pg_dump
-- refuses ("query would be affected by row-level security policy") or, with
-- --enable-row-security, dumps only the rows a policy shows. BYPASSRLS only widens
-- what SELECT returns; it grants no write.
-- What it cannot do: no INSERT / UPDATE / DELETE / TRUNCATE, no CREATE in any schema
-- or the database (public has no CREATE for PUBLIC; the database grants PUBLIC only
-- CONNECT and TEMP), no
-- sequence USAGE / UPDATE, no EXECUTE on the SECURITY DEFINER functions in public
-- (their EXECUTE is granted to postgres, service_role, authenticated only), no
-- membership in any other role (NOINHERIT, granted nothing).
--
-- Sandbox first: this step grants only the sandbox schema dev_perm, so the role can be
-- checked (has_table_privilege, \dp, show default_transaction_read_only) before it can
-- see any production table. Step 2 grants public.

SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'forge_readonly') AS create_ro \gset
\if :create_ro
\getenv ro_verifier RO_VERIFIER
\if :{?ro_verifier}
\else
\warn 'RO_VERIFIER is not set: refusing to create the role'
\quit
\endif
SELECT :'ro_verifier' LIKE 'SCRAM-SHA-256$4096:%' AS verifier_ok \gset
\if :verifier_ok
\else
\warn 'RO_VERIFIER is not a SCRAM-SHA-256 verifier: refusing (a plaintext password would reach the server)'
\quit
\endif
-- SUPERUSER / REPLICATION / CREATEDB / CREATEROLE are left at their defaults (off): naming
-- them, even as NO..., needs superuser in ALTER ROLE on Supabase. The check file proves them.
CREATE ROLE forge_readonly WITH LOGIN NOINHERIT BYPASSRLS CONNECTION LIMIT 5 PASSWORD :'ro_verifier';
\endif
ALTER ROLE forge_readonly WITH LOGIN NOINHERIT BYPASSRLS CONNECTION LIMIT 5;

ALTER ROLE forge_readonly SET default_transaction_read_only = on;
ALTER ROLE forge_readonly SET statement_timeout = '15min';
ALTER ROLE forge_readonly SET idle_in_transaction_session_timeout = '30min';
COMMENT ON ROLE forge_readonly IS 'OWN-07: read-only role for backups (t8 pg-backup.sh) and measurement jobs. SELECT only. prisma/manual/roles/';

GRANT USAGE ON SCHEMA dev_perm TO forge_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA dev_perm TO forge_readonly;
