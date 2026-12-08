-- Gap G4: thumbs up/down with reason tags on document answers (assistant
-- document answers and the Bylaws tab), linked to the RagQueryLog row of the
-- question, so a weekly review can read the question and the passages it was
-- answered from (references only; never passage text).
--
-- One vote per user per question: voting again replaces the earlier vote.
-- The comment is stored with identity numbers masked (lib/privacy/sensitive).
-- Kept 1 year, like RagQueryLog (app/api/cron/rag-retention, gap A14).
--
-- Additive. Sandbox first (scripts/ops/apply-sandbox-sql.mjs), then production
-- with the owner's OK. Safe to run twice.

CREATE TABLE IF NOT EXISTS public."RagFeedback" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "userId"         TEXT NOT NULL,
  "queryLogId"     TEXT NOT NULL,             -- RagQueryLog.id
  "route"          TEXT NOT NULL,             -- chat_docs | bylaws_tab
  "rating"         TEXT NOT NULL,             -- up | down
  "reasons"        TEXT[] NOT NULL DEFAULT '{}',
  "comment"        TEXT,                      -- masked, at most 1000 characters
  "reviewStatus"   TEXT NOT NULL DEFAULT 'open',
  "reviewNote"     TEXT,
  "reviewedBy"     TEXT,
  "reviewedAt"     TIMESTAMP(3),
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "RagFeedback_user_query_key" ON public."RagFeedback"("userId", "queryLogId");
CREATE INDEX IF NOT EXISTS "RagFeedback_org_rating_createdAt_idx" ON public."RagFeedback"("organizationId", "rating", "createdAt");
CREATE INDEX IF NOT EXISTS "RagFeedback_queryLogId_idx" ON public."RagFeedback"("queryLogId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFeedback_rating_valid' AND conrelid = 'public."RagFeedback"'::regclass) THEN
    ALTER TABLE public."RagFeedback" ADD CONSTRAINT "RagFeedback_rating_valid" CHECK ("rating" IN ('up', 'down'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFeedback_route_valid' AND conrelid = 'public."RagFeedback"'::regclass) THEN
    ALTER TABLE public."RagFeedback" ADD CONSTRAINT "RagFeedback_route_valid" CHECK ("route" IN ('chat_docs', 'bylaws_tab'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFeedback_reasons_valid' AND conrelid = 'public."RagFeedback"'::regclass) THEN
    ALTER TABLE public."RagFeedback" ADD CONSTRAINT "RagFeedback_reasons_valid" CHECK (
      "reasons" <@ ARRAY['wrong_figure', 'wrong_state', 'old_document', 'not_found_but_exists', 'other']::TEXT[]);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFeedback_review_valid' AND conrelid = 'public."RagFeedback"'::regclass) THEN
    ALTER TABLE public."RagFeedback" ADD CONSTRAINT "RagFeedback_review_valid" CHECK ("reviewStatus" IN ('open', 'reviewed', 'actioned'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFeedback_comment_len' AND conrelid = 'public."RagFeedback"'::regclass) THEN
    ALTER TABLE public."RagFeedback" ADD CONSTRAINT "RagFeedback_comment_len" CHECK ("comment" IS NULL OR length("comment") <= 1000);
  END IF;
END $$;

-- Row-level security, as for every table (see prisma/rls/enable-rls-all.sql).
ALTER TABLE public."RagFeedback" ENABLE ROW LEVEL SECURITY;
