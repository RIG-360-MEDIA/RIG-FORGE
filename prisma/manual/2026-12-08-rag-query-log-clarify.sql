-- RagQueryLog: allow outcome 'clarify' (gap D7: a clarifying question was
-- asked instead of searching). Only for a database where
-- 2026-12-08-rag-query-log.sql was applied before 'clarify' was added to it
-- (the dev_perm sandbox). Idempotent. Until it runs, 'clarify' rows are
-- rejected by the old CHECK and logRagQuery drops them (the reply stands).

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'RagQueryLog_outcome_valid'
      AND conrelid = 'public."RagQueryLog"'::regclass
      AND pg_get_constraintdef(oid) NOT LIKE '%clarify%'
  ) THEN
    ALTER TABLE public."RagQueryLog" DROP CONSTRAINT "RagQueryLog_outcome_valid";
    ALTER TABLE public."RagQueryLog" ADD CONSTRAINT "RagQueryLog_outcome_valid"
      CHECK ("outcome" IN ('answered', 'not_found', 'unavailable', 'no_provider', 'clarify'));
  END IF;
END $$;
