-- AI Coworkers: added tools, what the admin is told about them. PROPOSAL for the production session (see 0001). Safe to run twice.
-- What was taken out of the texts of a service, or left out, and why: [{ action, what }].
ALTER TABLE "CoworkerPlugin" ADD COLUMN IF NOT EXISTS "notes" jsonb NOT NULL DEFAULT '[]';

-- "Test with this": one harmless reading action with its details, chosen by the admin. { action, details }
ALTER TABLE "CoworkerPlugin" ADD COLUMN IF NOT EXISTS "test" jsonb;
-- It is switched on by itself once its test gave a good answer.
ALTER TABLE "CoworkerPlugin" ADD COLUMN IF NOT EXISTS "onWhenGood" boolean NOT NULL DEFAULT false;
-- When it last answered well, and the last fault an admin should know of (a refused key), from a test or from real work.
ALTER TABLE "CoworkerPlugin" ADD COLUMN IF NOT EXISTS "goodAt" timestamptz;
ALTER TABLE "CoworkerPlugin" ADD COLUMN IF NOT EXISTS "faultAt" timestamptz;
ALTER TABLE "CoworkerPlugin" ADD COLUMN IF NOT EXISTS "fault" text;

-- What an admin asked to be checked. The web app only writes the wish; the worker carries it out through the gate.
CREATE TABLE IF NOT EXISTS "CoworkerCheck" (
  "id"             text        NOT NULL PRIMARY KEY,
  -- Two can be asked within the same moment: this says which came later.
  "no"             bigserial   NOT NULL,
  "organizationId" text        NOT NULL,
  -- The admin who asked.
  "userId"         text        NOT NULL,
  -- tool: an added tool or social account. model: a model, with four small calls.
  "kind"           text        NOT NULL CHECK ("kind" IN ('tool','model')),
  "target"         text        NOT NULL,
  "status"         text        NOT NULL DEFAULT 'asked' CHECK ("status" IN ('asked','running','done')),
  "tries"          integer     NOT NULL DEFAULT 0,
  "result"         jsonb,
  "askedAt"        timestamptz NOT NULL,
  "startedAt"      timestamptz,
  "doneAt"         timestamptz
);
-- Pressing the button twice asks once.
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerCheck_open" ON "CoworkerCheck" ("organizationId", "kind", "target") WHERE "status" <> 'done';
CREATE INDEX IF NOT EXISTS "CoworkerCheck_latest" ON "CoworkerCheck" ("organizationId", "kind", "target", "no");
-- A check goes through the gate and the model door like all work, so it has a job of its own. It is no job of a person.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "checkId" text;
