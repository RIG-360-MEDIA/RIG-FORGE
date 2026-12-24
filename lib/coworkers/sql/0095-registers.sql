-- Registers: lists that live on over many jobs and months, such as a tender register. Safe to run twice.
-- Undo: drop the three tables, the trigger "CoworkerRegister_gone" and the column "registers" of "CoworkerJob".
CREATE TABLE IF NOT EXISTS "CoworkerRegister" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  -- Who made it. Empty when that person left and the register stayed.
  "userId" text NOT NULL,
  "scope" text NOT NULL CHECK ("scope" IN ('me','project','firm')),
  "projectId" text,
  -- The person, the project or 'firm': whose list it is, so that a name stands there once.
  "owner" text NOT NULL,
  "name" text NOT NULL,
  "nameKey" text NOT NULL,
  -- 'asked': a register for the firm that an admin has not agreed to yet. Only its maker and admins see it.
  "state" text NOT NULL DEFAULT 'in-use' CHECK ("state" IN ('asked','in-use')),
  "columns" jsonb NOT NULL,
  -- As private as the most private job that wrote into it.
  "label" smallint NOT NULL DEFAULT 2,
  "nextNo" integer NOT NULL DEFAULT 1,
  -- The repeating jobs that work with it, so that each turn finds it again after the talk is gone.
  "usedBy" text[] NOT NULL DEFAULT '{}',
  "coworkerId" text,
  "jobId" text,
  "createdAt" timestamptz NOT NULL,
  "changedAt" timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerRegister_name" ON "CoworkerRegister" ("organizationId", "scope", "owner", "nameKey");

CREATE TABLE IF NOT EXISTS "CoworkerRegisterRow" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  "registerId" text NOT NULL REFERENCES "CoworkerRegister" ("id") ON DELETE CASCADE,
  "no" integer NOT NULL,
  "keyHash" text NOT NULL,
  "cells" jsonb NOT NULL,
  -- 'gone': it was put in and that was taken back. It is shown nowhere and its key is free again.
  "state" text NOT NULL DEFAULT 'open' CHECK ("state" IN ('open','closed','gone')),
  -- Goes up with every change, so nobody writes over what somebody else changed.
  "ver" integer NOT NULL DEFAULT 1,
  "source" text,
  "byUserId" text NOT NULL,
  "byCoworkerId" text,
  "jobId" text,
  "createdAt" timestamptz NOT NULL,
  "changedByUserId" text NOT NULL,
  "changedByCoworkerId" text,
  "changedSource" text,
  "changedAt" timestamptz NOT NULL
);
-- The same key can never stand there twice, whatever two jobs do at the same moment.
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerRegisterRow_key" ON "CoworkerRegisterRow" ("registerId", "keyHash") WHERE "state" <> 'gone';
CREATE INDEX IF NOT EXISTS "CoworkerRegisterRow_place" ON "CoworkerRegisterRow" ("registerId", "no");
CREATE INDEX IF NOT EXISTS "CoworkerRegisterRow_firm" ON "CoworkerRegisterRow" ("organizationId");

-- What each change did to each row, with the old values.
CREATE TABLE IF NOT EXISTS "CoworkerRegisterChange" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  "registerId" text NOT NULL REFERENCES "CoworkerRegister" ("id") ON DELETE CASCADE,
  "rowId" text NOT NULL,
  -- The step of the job, or the press on the page, that made it.
  "stepId" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('added','changed','closed','reopened','put-back')),
  "before" jsonb,
  "stateBefore" text NOT NULL,
  -- The row's number of changes after this one.
  "ver" integer NOT NULL,
  "source" text,
  "byUserId" text NOT NULL,
  "byCoworkerId" text,
  "jobId" text,
  "at" timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerRegisterChange_row" ON "CoworkerRegisterChange" ("rowId", "ver");
CREATE INDEX IF NOT EXISTS "CoworkerRegisterChange_step" ON "CoworkerRegisterChange" ("registerId", "stepId");
CREATE INDEX IF NOT EXISTS "CoworkerRegisterChange_firm" ON "CoworkerRegisterChange" ("organizationId");

-- Which registers a job was told of at its start. Kept, so that a second run of the job reads the same.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "registers" jsonb;

-- A register that was deleted is deleted again after an older copy of the database was put back.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"CoworkerGone"'::regclass AND conname = 'CoworkerGone_kind_check' AND pg_get_constraintdef(oid) LIKE '%''register''%') THEN
    ALTER TABLE "CoworkerGone" DROP CONSTRAINT IF EXISTS "CoworkerGone_kind_check";
    ALTER TABLE "CoworkerGone" ADD CONSTRAINT "CoworkerGone_kind_check" CHECK ("kind" IN ('job','steps','file','note','schedule','schedule-end','mate','passkey','plugin','caller','switch-off','switch-on','hold-on','hold-off','person','firm','register'));
  END IF;
END $$;
DROP TRIGGER IF EXISTS "CoworkerRegister_gone" ON "CoworkerRegister";
CREATE TRIGGER "CoworkerRegister_gone" AFTER DELETE ON "CoworkerRegister" FOR EACH ROW EXECUTE FUNCTION coworker_gone('register','id');
