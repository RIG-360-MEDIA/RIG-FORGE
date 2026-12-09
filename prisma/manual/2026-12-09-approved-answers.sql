-- Feature 11: the firm-approved answer shelf. An admin writes an answer with
-- quoted citations to registry documents; it is served ahead of the generated
-- answer for the same question, and only while every cited document is
-- unchanged (version, file hash, status) and the review date has not passed.
--
-- Additive. Sandbox first (scripts/ops/apply-sandbox-sql.mjs), then production
-- with the owner's OK. Safe to run twice.

CREATE TABLE IF NOT EXISTS public."ApprovedAnswer" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "question"       TEXT NOT NULL,
  "aliases"        TEXT[] NOT NULL DEFAULT '{}',
  "state"          TEXT,                       -- NULL = central codes
  "answer"         TEXT NOT NULL,
  "citations"      JSONB NOT NULL,             -- [{documentId, page, quote}]
  "docSnapshot"    JSONB NOT NULL,             -- [{id, version, sha256, status}]
  "embedding"      DOUBLE PRECISION[] NOT NULL DEFAULT '{}',
  "embedModel"     TEXT,
  "status"         TEXT NOT NULL DEFAULT 'active',
  "staleNote"      TEXT,
  "version"        INTEGER NOT NULL DEFAULT 1,
  "approvedBy"     TEXT NOT NULL,
  "approvedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewBy"       TIMESTAMP(3),
  "fromQueryLogId" TEXT,
  "servedCount"    INTEGER NOT NULL DEFAULT 0,
  "lastServedAt"   TIMESTAMP(3),
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "ApprovedAnswer_org_status_idx" ON public."ApprovedAnswer"("organizationId", "status");
CREATE INDEX IF NOT EXISTS "ApprovedAnswer_state_idx" ON public."ApprovedAnswer"("state");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ApprovedAnswer_status_valid' AND conrelid = 'public."ApprovedAnswer"'::regclass) THEN
    ALTER TABLE public."ApprovedAnswer" ADD CONSTRAINT "ApprovedAnswer_status_valid" CHECK ("status" IN ('active', 'needs_review', 'retired'));
  END IF;
END $$;

-- Server access is the table owner (bypasses RLS); this closes the anon REST surface.
ALTER TABLE public."ApprovedAnswer" ENABLE ROW LEVEL SECURITY;
