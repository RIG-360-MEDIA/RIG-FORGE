-- Two people per task (lib/task-checker.ts): an optional checker beside the
-- assignee. Nullable, so every existing task is unchanged. If the checker's user
-- row is ever deleted the link just becomes NULL; the task stays.
-- Additive; safe to run twice.

ALTER TABLE public."Task" ADD COLUMN IF NOT EXISTS "checkerId" TEXT;

CREATE INDEX IF NOT EXISTS "Task_checkerId_idx" ON public."Task"("checkerId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Task_checkerId_fkey' AND conrelid = 'public."Task"'::regclass) THEN
    ALTER TABLE public."Task" ADD CONSTRAINT "Task_checkerId_fkey" FOREIGN KEY ("checkerId") REFERENCES public."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
