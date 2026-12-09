-- Feature 12: admin audit log. Who changed a role, deactivated an account,
-- reset a password, created an account, approved or rejected onboarding,
-- edited a custom role, or erased a person's data; with before and after.
--
-- Append-only: the trigger below refuses UPDATE and DELETE on this table, so
-- a record cannot be edited away through the app. (Dropping the trigger needs
-- the table owner, outside the app.) No secrets are stored (lib/audit).
--
-- Additive. Sandbox first (scripts/ops/apply-sandbox-sql.mjs), then production
-- with the owner's OK. Safe to run twice.

CREATE TABLE IF NOT EXISTS public."AdminAuditLog" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'rig360',
  "actorId"        TEXT NOT NULL,
  "action"         TEXT NOT NULL,
  "targetType"     TEXT NOT NULL,
  "targetId"       TEXT,
  "summary"        TEXT NOT NULL,
  "before"         JSONB,
  "after"          JSONB,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "AdminAuditLog_org_createdAt_idx" ON public."AdminAuditLog"("organizationId", "createdAt");
CREATE INDEX IF NOT EXISTS "AdminAuditLog_targetId_idx" ON public."AdminAuditLog"("targetId");
CREATE INDEX IF NOT EXISTS "AdminAuditLog_actor_idx" ON public."AdminAuditLog"("actorId", "createdAt");

CREATE OR REPLACE FUNCTION public.admin_audit_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AdminAuditLog is append-only (% refused)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;

DROP TRIGGER IF EXISTS "AdminAuditLog_append_only" ON public."AdminAuditLog";
CREATE TRIGGER "AdminAuditLog_append_only"
  BEFORE UPDATE OR DELETE ON public."AdminAuditLog"
  FOR EACH ROW EXECUTE FUNCTION public.admin_audit_append_only();

-- Server access is the table owner (bypasses RLS); this closes the anon REST surface.
ALTER TABLE public."AdminAuditLog" ENABLE ROW LEVEL SECURITY;
