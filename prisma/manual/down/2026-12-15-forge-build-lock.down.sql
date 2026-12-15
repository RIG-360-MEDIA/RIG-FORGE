-- Down script for prisma/manual/2026-12-15-forge-build-lock.sql (red-team RT-P0A-33).
-- Applied by hand only (owner OK), never by apply-manual-sql.mjs (this folder is not
-- read by it). Drops the lock table, the deploy-check policies and grants, and the role.
-- After this, deploy-check --require-lock-table refuses every forward deploy (by design).

DROP POLICY IF EXISTS "BylawsReindexRun_deploy_check_read" ON public."BylawsReindexRun";
DROP POLICY IF EXISTS "NasReindexRun_deploy_check_read" ON public."NasReindexRun";
DROP TABLE IF EXISTS public."ForgeBuildLock";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'forge_deploy_check') THEN
    EXECUTE 'REVOKE ALL ON public."BylawsReindexRun", public."NasReindexRun" FROM forge_deploy_check';
    EXECUTE 'REVOKE USAGE ON SCHEMA public FROM forge_deploy_check';
    EXECUTE 'DROP ROLE forge_deploy_check';
  END IF;
END $$;
