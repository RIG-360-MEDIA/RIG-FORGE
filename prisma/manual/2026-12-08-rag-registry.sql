-- Document registry (gaps B1, B2, B6, B7; invariant I-5): what each indexed
-- document IS (state, authority, type, status, dates), set or approved by a
-- person, never guessed from a file name at query time. Machine proposals are
-- stored with their evidence and reviewStatus 'proposed'; only 'approved'
-- rows are used for answers.
--
-- Additive. Sandbox first (public. -> dev_perm.), then production with the
-- owner's OK, then the Prisma models. Safe to run twice.

CREATE TABLE IF NOT EXISTS public."RagDocument" (
  "id"                    TEXT PRIMARY KEY,
  "organizationId"        TEXT NOT NULL DEFAULT 'trijya',
  "collection"            TEXT NOT NULL,            -- bylaws | nas
  "server"                TEXT NOT NULL,
  "path"                  TEXT NOT NULL,
  "fileName"              TEXT NOT NULL,
  "sha256"                TEXT,
  "instrumentId"          TEXT,                     -- same instrument across copies (P3 dedupe)
  "title"                 TEXT,
  "jurisdictionState"     TEXT,                     -- NULL = national
  "jurisdictionCity"      TEXT,
  "authority"             TEXT,
  "docType"               TEXT NOT NULL DEFAULT 'other',
  "status"                TEXT NOT NULL DEFAULT 'unknown',
  "notificationNo"        TEXT,
  "gazetteDate"           DATE,
  "effectiveFrom"         DATE,
  "effectiveTo"           DATE,
  "year"                  INTEGER,
  "supersedesId"          TEXT,
  "inheritsFromId"        TEXT,
  "authoritativeLanguage" TEXT,
  "languages"             TEXT[] NOT NULL DEFAULT '{}',
  "evidence"              JSONB,                    -- why each proposed field is what it is
  "reviewStatus"          TEXT NOT NULL DEFAULT 'proposed',
  "reviewNote"            TEXT,
  "reviewedBy"            TEXT,
  "reviewedAt"            TIMESTAMP(3),
  "version"               INTEGER NOT NULL DEFAULT 1,
  "createdAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "RagDocument_org_collection_server_path_key" ON public."RagDocument"("organizationId", "collection", "server", "path");
CREATE INDEX IF NOT EXISTS "RagDocument_state_status_idx" ON public."RagDocument"("jurisdictionState", "status");
CREATE INDEX IF NOT EXISTS "RagDocument_reviewStatus_idx" ON public."RagDocument"("reviewStatus");

CREATE TABLE IF NOT EXISTS public."RagDocumentHistory" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "documentId"     TEXT NOT NULL,
  "changedBy"      TEXT,                            -- user id, or 'proposer' for the script
  "change"         JSONB NOT NULL,                  -- {field: [before, after]}
  "reason"         TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "RagDocumentHistory_documentId_idx" ON public."RagDocumentHistory"("documentId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_docType_valid' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_docType_valid" CHECK ("docType" IN
      ('bylaw', 'master_plan', 'zoning_regulation', 'national_code', 'model_regulation', 'amendment', 'government_order', 'circular', 'gazette', 'act', 'bill', 'guidance', 'other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_status_valid' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_status_valid" CHECK ("status" IN ('draft', 'notified', 'superseded', 'withdrawn', 'unknown'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_reviewStatus_valid' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_reviewStatus_valid" CHECK ("reviewStatus" IN ('proposed', 'approved', 'rejected'));
  END IF;
  -- 'unknown' may be approved only with a reason (plan S1.4.3).
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_unknown_needs_reason' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_unknown_needs_reason" CHECK (
      NOT ("reviewStatus" = 'approved' AND "status" = 'unknown' AND coalesce(length(trim("reviewNote")), 0) = 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_effective_order' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_effective_order" CHECK (
      "effectiveFrom" IS NULL OR "effectiveTo" IS NULL OR "effectiveFrom" <= "effectiveTo");
  END IF;
END $$;

-- History is append-only.
CREATE OR REPLACE FUNCTION public.rag_document_history_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'RagDocumentHistory is append-only';
END $$;
DROP TRIGGER IF EXISTS "RagDocumentHistory_append_only" ON public."RagDocumentHistory";
CREATE TRIGGER "RagDocumentHistory_append_only" BEFORE UPDATE OR DELETE ON public."RagDocumentHistory"
  FOR EACH ROW EXECUTE FUNCTION public.rag_document_history_append_only();

ALTER TABLE public."RagDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RagDocumentHistory" ENABLE ROW LEVEL SECURITY;
