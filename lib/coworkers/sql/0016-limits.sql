-- AI Coworkers: who speaks to whom, and the limits a person set. PROPOSAL for the production session (see 0001).
-- Safe to run twice.
-- What a helper gets from the person: their own words and limits, copied by the program when it was asked. {said, limits}
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "brought" jsonb;
-- Did this result hold text from outside (files, mails, pages)?
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "outside" boolean NOT NULL DEFAULT false;
-- 'asks': the coworker who gave the work writes again. Never to be taken for the person.
ALTER TABLE "CoworkerMessage" DROP CONSTRAINT IF EXISTS "CoworkerMessage_role_check";
ALTER TABLE "CoworkerMessage" ADD CONSTRAINT "CoworkerMessage_role_check" CHECK ("role" IN ('person','coworker','note','asks'));
-- Limits the person takes back with this message.
ALTER TABLE "CoworkerMessage" ADD COLUMN IF NOT EXISTS "drops" text[];
CREATE TABLE IF NOT EXISTS "CoworkerLimit" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  -- Always the job the person started.
  "jobId"          text        NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "quote"          text        NOT NULL CHECK (length("quote") BETWEEN 1 AND 400),
  "createdAt"      timestamptz NOT NULL,
  "goneAt"         timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerLimit_once" ON "CoworkerLimit" ("organizationId", "jobId", md5("quote"));
