-- Rules from the ingest pipeline's tables (gap D1, RC8; plan S7).
--
-- An extracted row is checked by code against the page's own text layer
-- (services/ingest/forge_ingest/rules_verify.py) and stored as
-- reviewStatus 'verified': machine-checked, not person-approved. A person may
-- still approve it in the admin rules screen (it then becomes 'approved' and
-- immutable under Rule_guard). Both 'approved' and 'verified' rows answer,
-- only from documents in force (lib/rules/repository.ts).
--
-- An extracted row's otherConditions JSON may carry "area": built_up |
-- non_built_up (UP prints separate FAR rows for built-up and new areas). Such a
-- row answers only a question that names that area. Rule_guard's overlap check
-- does not read conditions, so approving both rows of such a pair needs that
-- check extended first; verified rows are not checked by it.
--
-- The new columns record where a row came from and what the registry said
-- about its document when it was loaded, so a later registry change can be
-- spotted (docStatus / docVersion differ from the document's now).
--
-- Additive. Apply after 2026-12-09-rule-history.sql. Sandbox first, then
-- production with the owner's OK. Safe to run twice.

-- manual | extractor
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'manual';
-- the row's own label ("Plotted", "Hospital")
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "subUse" TEXT;
-- "Table 24 Development Controls for Different Uses"
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "tableLabel" TEXT;
-- headings above the table
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "clause" TEXT;
-- the value as printed ("1.80")
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "printedValue" TEXT;
-- {method, page, lines, extractor, verifier}
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "verification" JSONB;
-- RagDocument.status when loaded
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "docStatus" TEXT;
-- RagDocument.version when loaded
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "docVersion" INTEGER;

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
  -- far_max: the maximum FAR printed beside a base FAR (UP 2025 prints both).
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_parameter_valid' AND conrelid = 'public."Rule"'::regclass
             AND pg_get_constraintdef(oid) NOT LIKE '%far_max%') THEN
    ALTER TABLE public."Rule" DROP CONSTRAINT "Rule_parameter_valid";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_parameter_valid' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_parameter_valid" CHECK ("parameter" IN
      ('far', 'far_max', 'ground_coverage', 'setback_front', 'setback_rear', 'setback_side1', 'setback_side2', 'height', 'floors', 'parking', 'other'));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_sane_values' AND conrelid = 'public."Rule"'::regclass
             AND pg_get_constraintdef(oid) NOT LIKE '%far_max%') THEN
    ALTER TABLE public."Rule" DROP CONSTRAINT "Rule_sane_values";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_sane_values' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_sane_values" CHECK (
      "value" IS NULL OR "value" >= 0 AND (
        ("parameter" IN ('far', 'far_max') AND "value" <= 20) OR
        ("parameter" = 'ground_coverage' AND "value" <= 100) OR
        ("parameter" NOT IN ('far', 'far_max', 'ground_coverage'))));
  END IF;
  -- A machine-verified row must say how it was verified.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_verified_has_check' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_verified_has_check" CHECK ("reviewStatus" <> 'verified' OR "verification" IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Rule_source_doc_idx" ON public."Rule"("source", "documentId");
