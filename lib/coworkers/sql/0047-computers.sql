-- AI Coworkers: several computers for one person, what the helper on each can do, a locked screen, and work on a PC that
-- takes longer than one answer. PROPOSAL for the production session (see 0001). Safe to run twice.

-- What the helper said when it connected. 1 = it said nothing: the first helper and the browser add-on.
ALTER TABLE "CoworkerComputer" ADD COLUMN IF NOT EXISTS "version" integer NOT NULL DEFAULT 1 CHECK ("version" BETWEEN 1 AND 1000);
ALTER TABLE "CoworkerComputer" ADD COLUMN IF NOT EXISTS "about" jsonb;
-- How the screen stands: with it a locked PC is not asked again and again.
ALTER TABLE "CoworkerComputer" ADD COLUMN IF NOT EXISTS "state" text NOT NULL DEFAULT 'open' CHECK ("state" IN ('open','locked','permission','paused'));

-- Which computer a job works on. The whole job uses one, helpers too.
CREATE TABLE IF NOT EXISTS "CoworkerJobComputer" (
  "organizationId" text        NOT NULL,
  -- The job the person started, never a helper's.
  "jobId"          text        NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "kind"           text        NOT NULL CHECK ("kind" IN ('chrome','windows')),
  "computerId"     text        NOT NULL REFERENCES "CoworkerComputer" ("id") ON DELETE CASCADE,
  "createdAt"      timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "jobId", "kind")
);

-- 'going': the PC has begun and tells how far it is, until it is done.
ALTER TABLE "CoworkerCommand" DROP CONSTRAINT IF EXISTS "CoworkerCommand_status_check";
ALTER TABLE "CoworkerCommand" ADD CONSTRAINT "CoworkerCommand_status_check" CHECK ("status" IN ('ready','sent','going','done','failed','unsure','cancelled'));
ALTER TABLE "CoworkerCommand" ADD COLUMN IF NOT EXISTS "goingAt" timestamptz;
ALTER TABLE "CoworkerCommand" ADD COLUMN IF NOT EXISTS "heardAt" timestamptz;
CREATE INDEX IF NOT EXISTS "CoworkerCommand_long" ON "CoworkerCommand" ("organizationId", "actionId") WHERE "goingAt" IS NOT NULL;

-- A command is handed out once and closed once. Nothing can send it again.
CREATE OR REPLACE FUNCTION coworker_command_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" NOT IN ('ready','sent','going') OR (OLD."status" = 'sent' AND NEW."status" IN ('ready','sent','cancelled'))
     OR (OLD."status" = 'going' AND NEW."status" IN ('ready','sent','cancelled')) OR (OLD."status" = 'ready' AND NEW."status" = 'going')
     OR NEW."body" <> OLD."body" OR NEW."signature" <> OLD."signature" OR NEW."computerId" <> OLD."computerId" OR NEW."organizationId" <> OLD."organizationId" THEN
    RAISE EXCEPTION 'coworker command: not allowed (% to %)', OLD."status", NEW."status";
  END IF;
  RETURN NEW;
END $$;
