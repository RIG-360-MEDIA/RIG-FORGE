-- Finished work gets one look by a fresh reader. Jobs that began before this stay without it: a job is run again from
-- its start, and a step that was not there the first time would change what follows.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "review" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CoworkerJob" ALTER COLUMN "review" SET DEFAULT true;
