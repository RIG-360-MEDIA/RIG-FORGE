-- The coworker itself wanted a yes for its plan, in the middle of its work. What it was told at the start stays as it was:
-- a second run of the job must send the same words.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "ownPlan" boolean NOT NULL DEFAULT false;
