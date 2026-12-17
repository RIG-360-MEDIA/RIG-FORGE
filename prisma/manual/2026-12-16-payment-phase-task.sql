-- Payment stages as tasks (lib/payment-tasks.ts): each PaymentPhase points at
-- the 5-mark task that follows it, so the task can be ticked off when the stage
-- is paid and renamed, re-dated or archived with it. Nullable: stages made
-- before this change get their task on the project's next payment change.
-- Deleting a task never touches money: the link just becomes NULL.
-- Additive; safe to run twice.

ALTER TABLE public."PaymentPhase" ADD COLUMN IF NOT EXISTS "taskId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentPhase_taskId_key" ON public."PaymentPhase"("taskId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentPhase_taskId_fkey' AND conrelid = 'public."PaymentPhase"'::regclass) THEN
    ALTER TABLE public."PaymentPhase" ADD CONSTRAINT "PaymentPhase_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES public."Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
