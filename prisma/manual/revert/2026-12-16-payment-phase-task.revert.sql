-- Undo prisma/manual/2026-12-16-payment-phase-task.sql: drop the stage-to-task
-- link. The tasks themselves stay (they are ordinary tasks); payment rows are
-- untouched. Safe to run twice.

ALTER TABLE public."PaymentPhase" DROP CONSTRAINT IF EXISTS "PaymentPhase_taskId_fkey";
DROP INDEX IF EXISTS public."PaymentPhase_taskId_key";
ALTER TABLE public."PaymentPhase" DROP COLUMN IF EXISTS "taskId";
