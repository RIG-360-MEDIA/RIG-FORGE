-- Revert of 2026-12-15-rag-feedback-reasons.sql (red team RT-B-22). Not in
-- ORDER.txt: applied by hand, owner only. Puts the v1 reasons CHECK back. In
-- one transaction: it fails, and changes nothing, while any row holds a v2-only
-- reason ('unnecessary_question', 'missing_citation'); decide those rows first.

BEGIN;
ALTER TABLE public."RagFeedback" DROP CONSTRAINT IF EXISTS "RagFeedback_reasons_valid";
ALTER TABLE public."RagFeedback" ADD CONSTRAINT "RagFeedback_reasons_valid" CHECK (
  "reasons" <@ ARRAY['wrong_figure', 'wrong_state', 'old_document', 'not_found_but_exists', 'other']::TEXT[]);
COMMIT;
