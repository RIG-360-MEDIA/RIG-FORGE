-- A firm's check may be for one project, or for all projects of one client. A check that must be right (critical) is read
-- before the job is done: the job waits a moment, and what does not fit goes back to the coworker once. May run twice.
ALTER TABLE "CoworkerFirmCheck" ADD COLUMN IF NOT EXISTS "projectId" text;
ALTER TABLE "CoworkerFirmCheck" ADD COLUMN IF NOT EXISTS "clientId" text;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "heldForCheck" timestamptz;
CREATE INDEX IF NOT EXISTS "CoworkerJob_held" ON "CoworkerJob" ("heldForCheck") WHERE "status" = 'waiting' AND "heldForCheck" IS NOT NULL;
