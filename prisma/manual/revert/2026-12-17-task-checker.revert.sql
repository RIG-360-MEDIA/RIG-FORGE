-- Undo prisma/manual/2026-12-17-task-checker.sql: remove the checker from tasks.
-- Tasks and their assignees are untouched. Safe to run twice.

ALTER TABLE public."Task" DROP CONSTRAINT IF EXISTS "Task_checkerId_fkey";
DROP INDEX IF EXISTS public."Task_checkerId_idx";
ALTER TABLE public."Task" DROP COLUMN IF EXISTS "checkerId";
