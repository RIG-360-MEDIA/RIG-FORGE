-- AI Coworkers: what the page needs. PROPOSAL for the production session (see 0001). Safe to run twice.
-- When the bell in Forge rings for this person: for everything, only when they are needed, or never.
ALTER TABLE "CoworkerPerson" ADD COLUMN IF NOT EXISTS "notices" text NOT NULL DEFAULT 'all';
ALTER TABLE "CoworkerPerson" DROP CONSTRAINT IF EXISTS "CoworkerPerson_notices_check";
ALTER TABLE "CoworkerPerson" ADD CONSTRAINT "CoworkerPerson_notices_check" CHECK ("notices" IN ('all','needed','none'));
-- The person wants to look into this file. The worker opens it in its locked box; the web app never opens one.
ALTER TABLE "CoworkerFile" ADD COLUMN IF NOT EXISTS "wantText" timestamptz;
ALTER TABLE "CoworkerFile" ADD COLUMN IF NOT EXISTS "whyNoText" text;
CREATE INDEX IF NOT EXISTS "CoworkerFile_wanted" ON "CoworkerFile" ("wantText") WHERE "wantText" IS NOT NULL;
-- The record page, the usage page, and "have you written to them before".
CREATE INDEX IF NOT EXISTS "CoworkerRecord_job" ON "CoworkerRecord" ("organizationId", "jobId");
CREATE INDEX IF NOT EXISTS "CoworkerModelCall_person" ON "CoworkerModelCall" ("organizationId", "userId", "createdAt");
CREATE INDEX IF NOT EXISTS "CoworkerAction_sent" ON "CoworkerAction" ("organizationId", "jobId") WHERE "risk" = 'S' AND "status" = 'done';
