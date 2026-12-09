-- Rules from the ingest pipeline's tables (gap D1, RC8; plan S7).
--
-- An extracted row is checked by code against the page's own text layer
-- (services/ingest/forge_ingest/rules_verify.py) and stored as
-- reviewStatus 'verified': machine-checked, not person-approved. A person may
-- still approve it in the admin rules screen (it then becomes 'approved' and
-- immutable under Rule_guard). Both 'approved' and 'verified' rows answer,
-- only from documents in force (lib/rules/repository.ts).
--
-- The new columns record where a row came from and what the registry said
-- about its document when it was loaded, so a later registry change can be
-- spotted (docStatus / docVersion differ from the document's now).
--
-- Additive. Apply after 2026-12-09-rule-history.sql. Sandbox first, then
-- production with the owner's OK. Safe to run twice.

ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'manual';   -- manual | extractor
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "subUse" TEXT;                              -- the row's own label ("Plotted", "Hospital")
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "tableLabel" TEXT;                          -- "Table 24 Development Controls for Different Uses"
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "clause" TEXT;                              -- headings above the table
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "printedValue" TEXT;                        -- the value as printed ("1.80")
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "verification" JSONB;                       -- {method, page, lines, extractor, verifier}
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "docStatus" TEXT;                           -- RagDocument.status when loaded
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "docVersion" INTEGER;                       -- RagDocument.version when loaded

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_review_valid' AND conrelid = 'public."Rule"'::regclass
             AND pg_get_constraintdef(oid) NOT LIKE '%verified%') THEN
    ALTER TABLE public."Rule" DROP CONSTRAINT "Rule_review_valid";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_review_valid' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_review_valid" CHECK ("reviewStatus" IN ('proposed', 'verified', 'approved', 'rejected', 'superseded'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_source_valid' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_source_valid" CHECK ("source" IN ('manual', 'extractor'));
  END IF;
  -- A machine-verified row must say how it was verified.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_verified_has_check' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_verified_has_check" CHECK ("reviewStatus" <> 'verified' OR "verification" IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Rule_source_doc_idx" ON public."Rule"("source", "documentId");
