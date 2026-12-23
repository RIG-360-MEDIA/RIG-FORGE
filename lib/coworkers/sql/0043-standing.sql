-- Work that goes on by itself: how each run ended, its own notes, goals, dates and pace. Safe to run again.
-- A job can run to its end and still not have done the work. Written when it ends, by the program.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "outcome" text CHECK ("outcome" IN ('worked','partly','nothing-new'));
-- Runs before this do not count any more: the person turned it on again or changed it.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "freshFrom" timestamptz;
