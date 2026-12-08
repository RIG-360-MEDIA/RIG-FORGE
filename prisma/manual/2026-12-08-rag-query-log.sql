-- Gap G3 (invariant I-8): one row per search question, so regressions and
-- failures can be found and turned into tests. Holds the question with
-- identity numbers masked, what was searched and found (document paths and
-- passage numbers, scores), the outcome, and the versions that produced it.
-- Never passage text.
--
-- Apply BEFORE deploying the code that writes it. The app treats a failed
-- write as non-fatal (answers are never blocked by logging), so applying late
-- only loses rows. Sandbox first (public. -> dev_perm.), then production.
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public."RagQueryLog" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "userId"         TEXT,
  "route"          TEXT NOT NULL,          -- chat_docs | bylaws_tab
  "source"         TEXT NOT NULL,          -- bylaws | nas
  "question"       TEXT NOT NULL,          -- masked, at most 1000 characters
  "state"          TEXT,
  "area"           TEXT,
  "outcome"        TEXT NOT NULL,          -- answered | not_found | unavailable | no_provider | clarify
  "passages"       JSONB,                  -- [{path, chunkIndex, score}] in rank order
  "topScore"       DOUBLE PRECISION,
  "allMatched"     BOOLEAN,
  "cited"          INTEGER,
  "provider"       TEXT,
  "model"          TEXT,
  "latencyMs"      INTEGER,
  "versions"       JSONB,                  -- embedder, collections, app commit
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "RagQueryLog_organizationId_createdAt_idx" ON public."RagQueryLog"("organizationId", "createdAt");
CREATE INDEX IF NOT EXISTS "RagQueryLog_outcome_createdAt_idx" ON public."RagQueryLog"("outcome", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagQueryLog_outcome_valid' AND conrelid = 'public."RagQueryLog"'::regclass) THEN
    ALTER TABLE public."RagQueryLog" ADD CONSTRAINT "RagQueryLog_outcome_valid"
      CHECK ("outcome" IN ('answered', 'not_found', 'unavailable', 'no_provider', 'clarify'));
  END IF;
END $$;

-- Row-level security, as for every table (see prisma/rls/enable-rls-all.sql).
ALTER TABLE public."RagQueryLog" ENABLE ROW LEVEL SECURITY;
