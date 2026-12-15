-- Registry schema v2 (plan P2 S2.01, ST2.01.01; RC-S3, RC-D2, MC-07, MC-08,
-- gaps B1, B7). Run AFTER 2026-12-08-rag-registry.sql and
-- 2026-12-08-rag-registry-versions.sql.
--
-- Gives editions, validity, links, copies and field provenance a typed home:
--   RagWork          one row per work (an instrument across its editions)
--   RagDocument      + workId, validDuring (daterange, [from, to)), amendsIds,
--                    instrumentKind, copyClusterId; reviewStatus gains 'draft'.
--                    supersedesId, inheritsFromId, authoritativeLanguage and
--                    the row version column ("version") already exist.
--   RagFieldValue    every proposed or reviewed value of a field, with where it
--                    came from (source, page and character span, confidence)
--                    and who reviewed it; "approved" needs a reviewer
--   RagCopyCluster   one row per distinct text shared by several documents
--   page_quality     per-page text quality, filled by the struct pipeline (P3)
--   RagTableReview   tables that failed validation, waiting for a person
--
-- Two approved in-force editions of one work can never overlap: an exclusion
-- constraint over (workId, validDuring) for approved rows that are not
-- amendments (needs btree_gist; on Supabase it goes to the extensions schema).
--
-- STRUCTURE ONLY: no existing row changes. The backfill of workId and
-- validDuring is the separate data-changing file
-- 2026-12-15-rag-registry-v2-backfill.sql ("!" in ORDER.txt). Revert:
-- prisma/manual/revert/2026-12-15-rag-registry-v2.revert.sql. Sandbox first,
-- then production with the owner's OK (OWN-08). Safe to run twice.
-- No foreign keys: as in the v1 registry, links are checked by the review code.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') THEN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
      CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
    ELSE
      CREATE EXTENSION IF NOT EXISTS btree_gist;
    END IF;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public."RagWork" (
  "id"                TEXT PRIMARY KEY,
  "organizationId"    TEXT NOT NULL DEFAULT 'trijya',
  "title"             TEXT,
  "jurisdictionState" TEXT,
  "jurisdictionCity"  TEXT,
  "authority"         TEXT,
  "source"            TEXT NOT NULL DEFAULT 'manual',   -- family | document | manual
  "reviewStatus"      TEXT NOT NULL DEFAULT 'proposed',
  "reviewedBy"        TEXT,
  "reviewedAt"        TIMESTAMP(3),
  "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "RagWork_organizationId_idx" ON public."RagWork"("organizationId");

ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "workId"         TEXT;
ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "validDuring"    DATERANGE;
ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "amendsIds"      TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "instrumentKind" TEXT;
ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "copyClusterId"  TEXT;

CREATE INDEX IF NOT EXISTS "RagDocument_workId_idx" ON public."RagDocument"("workId");
CREATE INDEX IF NOT EXISTS "RagDocument_copyClusterId_idx" ON public."RagDocument"("copyClusterId");

DO $$
BEGIN
  -- reviewStatus gains 'draft' (being written, not yet proposed). Same name, wider list.
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_reviewStatus_valid' AND conrelid = 'public."RagDocument"'::regclass
             AND pg_get_constraintdef(oid) NOT LIKE '%draft%') THEN
    ALTER TABLE public."RagDocument" DROP CONSTRAINT "RagDocument_reviewStatus_valid";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_reviewStatus_valid' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_reviewStatus_valid" CHECK ("reviewStatus" IN ('draft', 'proposed', 'approved', 'rejected'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_instrumentKind_valid' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_instrumentKind_valid" CHECK ("instrumentKind" IS NULL OR "instrumentKind" IN
      ('principal', 'consolidation', 'amendment', 'government_order', 'notification', 'circular', 'draft', 'model', 'guidance', 'other'));
  END IF;
  -- [d, d) is empty: valid_from = valid_to is refused, not stored as "never in force".
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_validDuring_not_empty' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_validDuring_not_empty" CHECK ("validDuring" IS NULL OR NOT isempty("validDuring"));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_amendsIds_no_self' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_amendsIds_no_self" CHECK (NOT ("id" = ANY ("amendsIds")));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_inherits_no_self' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_inherits_no_self" CHECK ("inheritsFromId" IS NULL OR "inheritsFromId" <> "id");
  END IF;
  -- Two approved in-force editions of one work never overlap. Amendments
  -- run alongside the edition they amend, so they are exempt. A row with no
  -- kind yet is covered (NULL is not 'amendment').
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_no_overlapping_in_force' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_no_overlapping_in_force"
      EXCLUDE USING gist ("workId" WITH =, "validDuring" WITH &&)
      WHERE ("reviewStatus" = 'approved' AND coalesce("instrumentKind", '') <> 'amendment');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public."RagFieldValue" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "documentId"     TEXT NOT NULL,
  "field"          TEXT NOT NULL,                   -- RagDocument column name (lib/registry/fields.ts)
  "value"          JSONB,
  "valueHash"      TEXT NOT NULL,                   -- md5 of the canonical value: one row per distinct proposal
  "source"         TEXT NOT NULL,                   -- rule | llm | manual | backfill | legacy
  "sourceSpan"     JSONB,                           -- {page, start, end, quote}
  "confidence"     DOUBLE PRECISION,
  "reviewStatus"   TEXT NOT NULL DEFAULT 'proposed',
  "reviewNote"     TEXT,
  "extractedBy"    TEXT,                            -- extractor name and version, or user id
  "extractedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedBy"     TEXT,
  "reviewedAt"     TIMESTAMP(3),
  "version"        INTEGER NOT NULL DEFAULT 1,      -- optimistic lock for the review queue
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "RagFieldValue_doc_field_source_value_key" ON public."RagFieldValue"("organizationId", "documentId", "field", "source", "valueHash");
CREATE INDEX IF NOT EXISTS "RagFieldValue_review_idx" ON public."RagFieldValue"("organizationId", "reviewStatus", "field");
CREATE INDEX IF NOT EXISTS "RagFieldValue_documentId_idx" ON public."RagFieldValue"("documentId", "field");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFieldValue_field_name' AND conrelid = 'public."RagFieldValue"'::regclass) THEN
    ALTER TABLE public."RagFieldValue" ADD CONSTRAINT "RagFieldValue_field_name" CHECK ("field" ~ '^[A-Za-z]{1,40}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFieldValue_source_valid' AND conrelid = 'public."RagFieldValue"'::regclass) THEN
    ALTER TABLE public."RagFieldValue" ADD CONSTRAINT "RagFieldValue_source_valid" CHECK ("source" IN ('rule', 'llm', 'manual', 'backfill', 'legacy'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFieldValue_reviewStatus_valid' AND conrelid = 'public."RagFieldValue"'::regclass) THEN
    ALTER TABLE public."RagFieldValue" ADD CONSTRAINT "RagFieldValue_reviewStatus_valid" CHECK ("reviewStatus" IN ('draft', 'proposed', 'approved', 'rejected'));
  END IF;
  -- "approved" means a person reviewed it: no reviewer, no approval (MC-07).
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFieldValue_approved_needs_reviewer' AND conrelid = 'public."RagFieldValue"'::regclass) THEN
    ALTER TABLE public."RagFieldValue" ADD CONSTRAINT "RagFieldValue_approved_needs_reviewer" CHECK (
      "reviewStatus" <> 'approved' OR ("reviewedBy" IS NOT NULL AND length(trim("reviewedBy")) > 0 AND "reviewedAt" IS NOT NULL));
  END IF;
  -- A value read from the document says where (ST2.03.02: no proposal stored without a span).
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFieldValue_extracted_needs_span' AND conrelid = 'public."RagFieldValue"'::regclass) THEN
    ALTER TABLE public."RagFieldValue" ADD CONSTRAINT "RagFieldValue_extracted_needs_span" CHECK ("source" NOT IN ('rule', 'llm') OR "sourceSpan" IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFieldValue_confidence_range' AND conrelid = 'public."RagFieldValue"'::regclass) THEN
    ALTER TABLE public."RagFieldValue" ADD CONSTRAINT "RagFieldValue_confidence_range" CHECK ("confidence" IS NULL OR ("confidence" >= 0 AND "confidence" <= 1));
  END IF;
END $$;

-- At most one approved value per document field. A trigger, not a partial
-- unique index: Prisma cannot describe partial indexes and would drop one.
CREATE OR REPLACE FUNCTION public.rag_field_value_one_approved() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW."reviewStatus" = 'approved' AND EXISTS (
    SELECT 1 FROM "RagFieldValue" o
     WHERE o."organizationId" = NEW."organizationId" AND o."documentId" = NEW."documentId"
       AND o."field" = NEW."field" AND o."reviewStatus" = 'approved' AND o."id" <> NEW."id") THEN
    RAISE EXCEPTION 'one approved value per document field: % already has an approved %', NEW."documentId", NEW."field";
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "RagFieldValue_one_approved" ON public."RagFieldValue";
CREATE TRIGGER "RagFieldValue_one_approved" BEFORE INSERT OR UPDATE ON public."RagFieldValue"
  FOR EACH ROW EXECUTE FUNCTION public.rag_field_value_one_approved();

CREATE TABLE IF NOT EXISTS public."RagCopyCluster" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "collection"     TEXT NOT NULL,
  "method"         TEXT NOT NULL,                   -- exact | minhash
  "textHash"       TEXT,                            -- exact: sha256 of the normalised text
  "members"        JSONB NOT NULL DEFAULT '[]',     -- [{docId, chunkIndex}]
  "docIds"         TEXT[] NOT NULL DEFAULT '{}',
  "states"         TEXT[] NOT NULL DEFAULT '{}',
  "jaccard"        DOUBLE PRECISION,                -- minhash: estimated similarity
  "status"         TEXT NOT NULL DEFAULT 'proposed',
  "note"           TEXT,
  "confirmedBy"    TEXT,                            -- a person, or 'rule:exact-hash' for exact copies
  "confirmedAt"    TIMESTAMP(3),
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "RagCopyCluster_textHash_idx" ON public."RagCopyCluster"("collection", "textHash");
CREATE INDEX IF NOT EXISTS "RagCopyCluster_status_idx" ON public."RagCopyCluster"("organizationId", "status");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagCopyCluster_method_valid' AND conrelid = 'public."RagCopyCluster"'::regclass) THEN
    ALTER TABLE public."RagCopyCluster" ADD CONSTRAINT "RagCopyCluster_method_valid" CHECK ("method" IN ('exact', 'minhash'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagCopyCluster_status_valid' AND conrelid = 'public."RagCopyCluster"'::regclass) THEN
    ALTER TABLE public."RagCopyCluster" ADD CONSTRAINT "RagCopyCluster_status_valid" CHECK ("status" IN ('proposed', 'confirmed', 'rejected', 'differs_in_figures'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagCopyCluster_exact_needs_hash' AND conrelid = 'public."RagCopyCluster"'::regclass) THEN
    ALTER TABLE public."RagCopyCluster" ADD CONSTRAINT "RagCopyCluster_exact_needs_hash" CHECK ("method" <> 'exact' OR "textHash" IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagCopyCluster_confirmed_needs_person' AND conrelid = 'public."RagCopyCluster"'::regclass) THEN
    ALTER TABLE public."RagCopyCluster" ADD CONSTRAINT "RagCopyCluster_confirmed_needs_person" CHECK (
      "status" <> 'confirmed' OR ("confirmedBy" IS NOT NULL AND "confirmedAt" IS NOT NULL));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.page_quality (
  "organization_id"  TEXT NOT NULL DEFAULT 'trijya',
  "doc_id"           TEXT NOT NULL,
  "page"             INTEGER NOT NULL,
  "route"            TEXT,                          -- keep | convert | ocr | id_page | office (triage)
  "text_layer_score" DOUBLE PRECISION,
  "script"           TEXT,
  "legacy_font"      TEXT,
  "page_w"           DOUBLE PRECISION,
  "page_h"           DOUBLE PRECISION,
  "image_share"      DOUBLE PRECISION,
  "ocr_engine"       TEXT,
  "quality"          TEXT,
  "reviewed"         BOOLEAN NOT NULL DEFAULT false,
  "updated_at"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("doc_id", "page")
);
CREATE INDEX IF NOT EXISTS "page_quality_route_idx" ON public.page_quality("organization_id", "route");

CREATE TABLE IF NOT EXISTS public."RagTableReview" (
  "id"             TEXT PRIMARY KEY,                -- the table id of the struct pipeline
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "documentId"     TEXT NOT NULL,
  "page"           INTEGER NOT NULL,
  "pageEnd"        INTEGER,
  "failedChecks"   TEXT[] NOT NULL DEFAULT '{}',
  "priority"       INTEGER NOT NULL DEFAULT 3,      -- 1 holds a gold quote, 2 numeric gold document, 3 the rest
  "status"         TEXT NOT NULL DEFAULT 'open',
  "reviewer"       TEXT,
  "reviewedAt"     TIMESTAMP(3),
  "note"           TEXT,
  "version"        INTEGER NOT NULL DEFAULT 1,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "RagTableReview_queue_idx" ON public."RagTableReview"("organizationId", "status", "priority");
CREATE INDEX IF NOT EXISTS "RagTableReview_documentId_idx" ON public."RagTableReview"("documentId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagTableReview_status_valid' AND conrelid = 'public."RagTableReview"'::regclass) THEN
    ALTER TABLE public."RagTableReview" ADD CONSTRAINT "RagTableReview_status_valid" CHECK ("status" IN ('open', 'cleared', 'fixed', 'excluded'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagTableReview_priority_range' AND conrelid = 'public."RagTableReview"'::regclass) THEN
    ALTER TABLE public."RagTableReview" ADD CONSTRAINT "RagTableReview_priority_range" CHECK ("priority" BETWEEN 1 AND 9);
  END IF;
END $$;

-- Row level security, as on the v1 registry: the server role (table owner)
-- is not subject to it; any other role reads and writes nothing. The policy
-- states that explicitly.
ALTER TABLE public."RagWork" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RagFieldValue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RagCopyCluster" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.page_quality ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RagTableReview" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "RagWork_server_only" ON public."RagWork";
CREATE POLICY "RagWork_server_only" ON public."RagWork" AS RESTRICTIVE FOR ALL USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "RagFieldValue_server_only" ON public."RagFieldValue";
CREATE POLICY "RagFieldValue_server_only" ON public."RagFieldValue" AS RESTRICTIVE FOR ALL USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "RagCopyCluster_server_only" ON public."RagCopyCluster";
CREATE POLICY "RagCopyCluster_server_only" ON public."RagCopyCluster" AS RESTRICTIVE FOR ALL USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "page_quality_server_only" ON public.page_quality;
CREATE POLICY "page_quality_server_only" ON public.page_quality AS RESTRICTIVE FOR ALL USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "RagTableReview_server_only" ON public."RagTableReview";
CREATE POLICY "RagTableReview_server_only" ON public."RagTableReview" AS RESTRICTIVE FOR ALL USING (false) WITH CHECK (false);
