-- The run that still waits for the person, for which they have heard that a turn was left out. Once for each. May run twice.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "toldWaiting" text;
