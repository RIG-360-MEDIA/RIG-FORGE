-- Plan ST0.02.04 (C-04): a t3 index build (S1.02, S2.07, S3.04, S6.07, E2 collections)
-- holds a row here from start to end, with a heartbeat. scripts/deploy-check.mjs refuses
-- a deploy while an unreleased row exists; a row with no heartbeat for 30 minutes is
-- reported as stale (cleared by hand after checking the build), never silently ignored.
-- No personal data. Additive; safe to run twice.
--
-- RLS and roles (red-team RT-P0A-03). Every other prisma/manual table enables RLS with
-- NO policy: that blocks the Supabase API roles (anon, authenticated) and works only
-- because the app connects as the table owner, which bypasses RLS. deploy-check must NOT
-- use the owner: it runs as the read-only role forge_deploy_check (ST0.02.04 HOW d). For
-- a non-owner role, an RLS table with no policy returns ZERO rows, not an error, so a held
-- lock would look like "no lock". Hence, for that role only:
--   * SELECT grants on the three tables deploy-check reads, plus a SELECT policy on each
--     (USING true; a policy on a table without RLS is inert, so this is safe either way);
--   * no INSERT/UPDATE/DELETE grant and default_transaction_read_only on;
--   * a permanent, released sentinel row: deploy-check refuses (fail closed) when the
--     role cannot see it, so a lost policy or grant can never read as "no lock".
-- The role is created NOLOGIN here; the owner enables login by hand, outside git
-- (OWN-21): ALTER ROLE forge_deploy_check WITH LOGIN PASSWORD '<new secret>'; and stores
-- that URL as the DEPLOY_CHECK_DATABASE_URL secret. The anon/authenticated roles get no
-- policy, as before.

CREATE TABLE IF NOT EXISTS public."ForgeBuildLock" (
  "id"          TEXT PRIMARY KEY,
  "kind"        TEXT NOT NULL,
  "holder"      TEXT NOT NULL,
  "startedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "heartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "releasedAt"  TIMESTAMP(3)
);

CREATE INDEX IF NOT EXISTS "ForgeBuildLock_releasedAt_idx" ON public."ForgeBuildLock"("releasedAt");

ALTER TABLE public."ForgeBuildLock" ENABLE ROW LEVEL SECURITY;

-- Sentinel: released, never a lock; deploy-check must be able to read it.
INSERT INTO public."ForgeBuildLock" ("id", "kind", "holder", "releasedAt")
VALUES ('deploy-check-sentinel', 'sentinel', 'prisma/manual 2026-12-15', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'forge_deploy_check') THEN
    CREATE ROLE forge_deploy_check NOLOGIN NOINHERIT;
  END IF;
END $$;

ALTER ROLE forge_deploy_check SET default_transaction_read_only = on;

-- USAGE on the schema that holds the tables (public in production, the sandbox schema
-- when apply-manual-sql rewrites "public." for the sandbox).
DO $$
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO forge_deploy_check',
    (SELECT relnamespace::regnamespace::text FROM pg_class WHERE oid = 'public."ForgeBuildLock"'::regclass));
END $$;

GRANT SELECT ON public."ForgeBuildLock", public."BylawsReindexRun", public."NasReindexRun" TO forge_deploy_check;

DROP POLICY IF EXISTS "ForgeBuildLock_deploy_check_read" ON public."ForgeBuildLock";
CREATE POLICY "ForgeBuildLock_deploy_check_read" ON public."ForgeBuildLock" FOR SELECT TO forge_deploy_check USING (true);
DROP POLICY IF EXISTS "BylawsReindexRun_deploy_check_read" ON public."BylawsReindexRun";
CREATE POLICY "BylawsReindexRun_deploy_check_read" ON public."BylawsReindexRun" FOR SELECT TO forge_deploy_check USING (true);
DROP POLICY IF EXISTS "NasReindexRun_deploy_check_read" ON public."NasReindexRun";
CREATE POLICY "NasReindexRun_deploy_check_read" ON public."NasReindexRun" FOR SELECT TO forge_deploy_check USING (true);
