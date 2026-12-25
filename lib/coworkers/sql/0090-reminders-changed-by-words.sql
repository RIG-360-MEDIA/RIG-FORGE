-- A promise with a time rings some hours before, not when it is too late. And "make it Monday", said in a talk, moves a
-- reminder: what it was before is kept, so the person can take it back. May run twice.
ALTER TABLE "CoworkerReminderDate" ADD COLUMN IF NOT EXISTS "due" boolean NOT NULL DEFAULT false;
-- Day, time and state before the last change by a coworker. Empty: nothing to take back.
ALTER TABLE "CoworkerReminderDate" ADD COLUMN IF NOT EXISTS "was" jsonb;
-- The sentence of the person that changed it, when it was said, and in which talk.
ALTER TABLE "CoworkerReminderDate" ADD COLUMN IF NOT EXISTS "changeQuote" text;
ALTER TABLE "CoworkerReminderDate" ADD COLUMN IF NOT EXISTS "changeSaidAt" timestamptz;
ALTER TABLE "CoworkerReminderDate" ADD COLUMN IF NOT EXISTS "changeJobId" text;
