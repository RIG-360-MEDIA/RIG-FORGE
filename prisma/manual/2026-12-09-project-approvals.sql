-- Project approvals and NOCs: building sanction, fire NOC, AAI height NOC,
-- environment clearance, completion and occupancy certificates, and so on,
-- with application, decision and validity dates and a history of every change
-- (the authority's queries included). Daily reminders before validity lapses
-- (app/api/cron/approvals-reminders).
--
-- Additive. Sandbox first (scripts/ops/apply-sandbox-sql.mjs), then production
-- with the owner's OK. Safe to run twice.

CREATE TABLE IF NOT EXISTS public."ProjectApproval" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'rig360',
  "projectId"      TEXT NOT NULL,
  "kind"           TEXT NOT NULL,
  "title"          TEXT,
  "authority"      TEXT,
  "referenceNo"    TEXT,
  "status"         TEXT NOT NULL DEFAULT 'not_started',
  "appliedOn"      DATE,
  "decidedOn"      DATE,
  "validUntil"     DATE,
  "nextActionOn"   DATE,
  "note"           TEXT,
  "lastReminder"   TEXT,
  "createdBy"      TEXT NOT NULL,
  "updatedBy"      TEXT NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ProjectApproval_org_project_idx" ON public."ProjectApproval"("organizationId", "projectId");
CREATE INDEX IF NOT EXISTS "ProjectApproval_status_validUntil_idx" ON public."ProjectApproval"("status", "validUntil");

CREATE TABLE IF NOT EXISTS public."ProjectApprovalEvent" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'rig360',
  "approvalId"     TEXT NOT NULL,
  "projectId"      TEXT NOT NULL,
  "userId"         TEXT NOT NULL,
  "status"         TEXT NOT NULL,
  "change"         JSONB NOT NULL,
  "note"           TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ProjectApprovalEvent_approval_idx" ON public."ProjectApprovalEvent"("approvalId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProjectApproval_status_valid' AND conrelid = 'public."ProjectApproval"'::regclass) THEN
    ALTER TABLE public."ProjectApproval" ADD CONSTRAINT "ProjectApproval_status_valid"
      CHECK ("status" IN ('not_started', 'preparing', 'submitted', 'query_raised', 'approved', 'rejected', 'withdrawn'));
  END IF;
END $$;

-- Server access is the table owner (bypasses RLS); this closes the anon REST surface.
ALTER TABLE public."ProjectApproval" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProjectApprovalEvent" ENABLE ROW LEVEL SECURITY;
