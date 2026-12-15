-- Revert of 2026-12-15-eval-traffic.sql, 2026-12-15-rag-trace.sql and
-- 2026-12-15-rag-query-log-eval.sql (red team RT-B-22). Not in ORDER.txt:
-- applied by hand, owner only, after the code that writes these is reverted
-- (or RAG_TRACE and the eval keys are off). In one transaction: "question"
-- gets NOT NULL back, which fails, and changes nothing, while eval rows
-- (question NULL) exist; delete or keep them as a separate decision.

BEGIN;
DROP TABLE IF EXISTS public."RagTrace";
DROP TABLE IF EXISTS public."EvalAudit";
DROP TABLE IF EXISTS public."EvalNonce";
ALTER TABLE public."RagQueryLog" DROP CONSTRAINT IF EXISTS "RagQueryLog_eval_no_plaintext";
ALTER TABLE public."RagQueryLog" ALTER COLUMN "question" SET NOT NULL;
DROP INDEX IF EXISTS public."RagQueryLog_isEval_createdAt_idx";
ALTER TABLE public."RagQueryLog" DROP COLUMN IF EXISTS "questionEnc";
ALTER TABLE public."RagQueryLog" DROP COLUMN IF EXISTS "questionSha256";
ALTER TABLE public."RagQueryLog" DROP COLUMN IF EXISTS "evalRunId";
ALTER TABLE public."RagQueryLog" DROP COLUMN IF EXISTS "isEval";
COMMIT;
