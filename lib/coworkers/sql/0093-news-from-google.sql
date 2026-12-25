-- An event made, moved or cancelled, and a new file in Drive, start or wake a job. Looked up in Google every few minutes,
-- and only for people who have a job that waits for it. May run twice.
CREATE TABLE IF NOT EXISTS "CoworkerGoogleLook" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "lookAt"         timestamptz NOT NULL,
  -- Up to when changes were read. Empty: never yet.
  "eventsTo"       timestamptz,
  "filesTo"        timestamptz,
  -- Begin, end and title of each event to come, so that an answer to an invitation is not taken for a move.
  "events"         jsonb,
  -- Why Google could not be read at the last look.
  "trouble"        text,
  PRIMARY KEY ("organizationId", "userId")
);
CREATE TABLE IF NOT EXISTS "CoworkerGoogleNews" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- The thing and its change. The same change read twice is one row.
  "key"            text        NOT NULL,
  "kind"           text        NOT NULL CHECK ("kind" IN ('event','drive-file')),
  -- Its number at Google: what a coworker did itself is no news.
  "ref"            text        NOT NULL,
  "line"           text        NOT NULL,
  -- The folder of a file.
  "place"          text,
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "userId", "key")
);
-- Which folder it lies in, and whether somebody outside the firm made it or invites. Not known counts as outside.
ALTER TABLE "CoworkerGoogleNews" ADD COLUMN IF NOT EXISTS "placeId" text;
ALTER TABLE "CoworkerGoogleNews" ADD COLUMN IF NOT EXISTS "outside" boolean NOT NULL DEFAULT true;
-- Only files of this Drive folder. Its number counts: anybody can share a folder with the same name.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "driveFolder" text;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "driveFolderId" text;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "driveFolderOwner" text;
-- The person said that invitations from outside the firm count too.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "outsideToo" boolean NOT NULL DEFAULT false;
ALTER TABLE "CoworkerAgain" ADD COLUMN IF NOT EXISTS "outsideToo" boolean NOT NULL DEFAULT false;
ALTER TABLE "CoworkerSchedule" DROP CONSTRAINT IF EXISTS "CoworkerSchedule_onlyIf_check";
ALTER TABLE "CoworkerSchedule" ADD CONSTRAINT "CoworkerSchedule_onlyIf_check" CHECK ("onlyIf" IN ('new-file','proposal-reply','question','event','drive-file'));
ALTER TABLE "CoworkerAgain" DROP CONSTRAINT IF EXISTS "CoworkerAgain_on_check";
ALTER TABLE "CoworkerAgain" ADD CONSTRAINT "CoworkerAgain_on_check" CHECK ("on" IN ('new-file','proposal-reply','question','mail','event','drive-file'));
