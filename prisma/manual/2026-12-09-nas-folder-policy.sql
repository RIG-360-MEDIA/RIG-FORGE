-- Gap A4 (plan S3.4, owner decision D-8 pending): admin-defined folder access
-- policies for the office NAS. A policy names a folder (path prefix, on one NAS
-- or on all) and who may open it (roles and/or users), and who may not.
--
-- Rules (lib/nas/folder-policy.ts):
--   - No policy on a folder: everyone in the company, as today.
--   - A policy with an allow list restricts the folder (and everything under
--     it) to those roles/users. Nested restrictions must all allow.
--   - A deny entry always wins, over every allow.
--   - No table (this file not applied): today's behaviour, no restriction.
--
-- Every change is written to NasFolderPolicyHistory (append-only).
--
-- Additive. Sandbox first (scripts/ops/apply-sandbox-sql.mjs), then production
-- with the owner's OK. Safe to run twice.

CREATE TABLE IF NOT EXISTS public."NasFolderPolicy" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "server"         TEXT,                      -- NAS label; NULL = every NAS
  "pathPrefix"     TEXT NOT NULL,             -- '/HR', '/Accounts/Salaries'
  "allowRoles"     TEXT[] NOT NULL DEFAULT '{}',
  "allowUserIds"   TEXT[] NOT NULL DEFAULT '{}',
  "denyRoles"      TEXT[] NOT NULL DEFAULT '{}',
  "denyUserIds"    TEXT[] NOT NULL DEFAULT '{}',
  "note"           TEXT,
  "isActive"       BOOLEAN NOT NULL DEFAULT true,
  "createdBy"      TEXT,
  "updatedBy"      TEXT,
  "version"        INTEGER NOT NULL DEFAULT 1,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "NasFolderPolicy_org_server_prefix_key"
  ON public."NasFolderPolicy"("organizationId", coalesce("server", ''), lower("pathPrefix"));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'NasFolderPolicy_prefix_valid' AND conrelid = 'public."NasFolderPolicy"'::regclass) THEN
    ALTER TABLE public."NasFolderPolicy" ADD CONSTRAINT "NasFolderPolicy_prefix_valid" CHECK (
      left("pathPrefix", 1) = '/' AND position('..' IN "pathPrefix") = 0 AND length("pathPrefix") <= 500);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public."NasFolderPolicyHistory" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "policyId"       TEXT NOT NULL,
  "changedBy"      TEXT,
  "change"         JSONB NOT NULL,            -- {action, before, after}
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "NasFolderPolicyHistory_policyId_idx" ON public."NasFolderPolicyHistory"("policyId", "createdAt");

CREATE OR REPLACE FUNCTION public.nas_folder_policy_history_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'NasFolderPolicyHistory is append-only';
END $$;
DROP TRIGGER IF EXISTS "NasFolderPolicyHistory_append_only" ON public."NasFolderPolicyHistory";
CREATE TRIGGER "NasFolderPolicyHistory_append_only" BEFORE UPDATE OR DELETE ON public."NasFolderPolicyHistory"
  FOR EACH ROW EXECUTE FUNCTION public.nas_folder_policy_history_append_only();

ALTER TABLE public."NasFolderPolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."NasFolderPolicyHistory" ENABLE ROW LEVEL SECURITY;
