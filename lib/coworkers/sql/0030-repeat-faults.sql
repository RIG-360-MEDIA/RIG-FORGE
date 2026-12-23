-- How many times in a row a repeating job could not be started. After three it is set aside, so it never blocks the others.
-- Safe to run again.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "faults" integer NOT NULL DEFAULT 0;
