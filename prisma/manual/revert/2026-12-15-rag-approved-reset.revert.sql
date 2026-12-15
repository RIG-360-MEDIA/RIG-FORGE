-- Revert of 2026-12-15-rag-approved-reset.sql (plan AR2-14). Not in
-- ORDER.txt: applied by hand (sandbox first; production only with the
-- owner's OK). Removes the legacy values the reset wrote, except ones a person
-- has reviewed since in the field review queue (their reviewNote no longer
-- starts with "legacy:"). REGISTRY_APPROVAL_V2 isolates the reset's effect,
-- so a revert is not needed to roll the behaviour back: switch the flag off.

DELETE FROM public."RagFieldValue"
 WHERE "source" = 'legacy' AND "extractedBy" = 'approved-reset'
   AND coalesce("reviewNote", '') LIKE 'legacy:%';
