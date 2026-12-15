-- Plan ST0.12.02 (RT1-27): two more feedback reasons, "asked an unnecessary
-- question" (unnecessary_question) and "missing citation" (missing_citation),
-- next to the five of 2026-12-09-rag-feedback.sql. "Wrong edition" is the
-- existing old_document key with a new label (no data change).
--
-- Widens the RagFeedback_reasons_valid CHECK; every existing row still
-- passes. Apply BEFORE switching on NEXT_PUBLIC_FEEDBACK_REASONS_V2 (until
-- then the app never sends the new reasons). Sandbox first, then production
-- with the owner's OK (OWN-08). Safe to run twice.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'RagFeedback_reasons_valid'
      AND conrelid = 'public."RagFeedback"'::regclass
      AND pg_get_constraintdef(oid) NOT LIKE '%missing_citation%'
  ) THEN
    ALTER TABLE public."RagFeedback" DROP CONSTRAINT "RagFeedback_reasons_valid";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagFeedback_reasons_valid' AND conrelid = 'public."RagFeedback"'::regclass) THEN
    ALTER TABLE public."RagFeedback" ADD CONSTRAINT "RagFeedback_reasons_valid" CHECK (
      "reasons" <@ ARRAY['wrong_figure', 'wrong_state', 'old_document', 'not_found_but_exists', 'unnecessary_question', 'missing_citation', 'other']::TEXT[]);
  END IF;
END $$;
