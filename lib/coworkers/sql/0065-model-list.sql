-- Models a firm adds itself (M02, M06, M13), and marks that only an exam gives (M04). Safe to run twice.

ALTER TABLE "CoworkerModel" ADD COLUMN IF NOT EXISTS "service"   text;        -- which way of asking; empty: the usual one
ALTER TABLE "CoworkerModel" ADD COLUMN IF NOT EXISTS "addedBy"   text;
ALTER TABLE "CoworkerModel" ADD COLUMN IF NOT EXISTS "addedAt"   timestamptz;
-- When "Check this model" passed, when its key was last changed, when it was taken away. The row stays, so old jobs keep its name.
ALTER TABLE "CoworkerModel" ADD COLUMN IF NOT EXISTS "passedAt"  timestamptz;
ALTER TABLE "CoworkerModel" ADD COLUMN IF NOT EXISTS "changedAt" timestamptz;
ALTER TABLE "CoworkerModel" ADD COLUMN IF NOT EXISTS "removedAt" timestamptz;

-- One that a firm added can only be on after it passed, whatever a program does.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"CoworkerModel"'::regclass AND conname = 'CoworkerModel_on_after_check') THEN
    ALTER TABLE "CoworkerModel" ADD CONSTRAINT "CoworkerModel_on_after_check"
      CHECK ("addedBy" IS NULL OR NOT "enabled" OR ("passedAt" IS NOT NULL AND "removedAt" IS NULL));
  END IF;
END $$;

-- The keys, locked. In a table of their own, so that reading the model list never carries one along.
CREATE TABLE IF NOT EXISTS "CoworkerModelKey" (
  "organizationId" text        NOT NULL,
  "modelId"        text        NOT NULL,
  "secret"         text        NOT NULL,
  "setBy"          text        NOT NULL,
  "setAt"          timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "modelId")
);

-- Whom a model is for, and whether it may read work content. Only takes away: without a row a model is for everyone.
CREATE TABLE IF NOT EXISTS "CoworkerModelUse" (
  "organizationId" text        NOT NULL,
  "modelId"        text        NOT NULL,
  "workAllowed"    boolean     NOT NULL DEFAULT true,
  "roles"          text[]      NOT NULL DEFAULT '{}',
  "people"         text[]      NOT NULL DEFAULT '{}',
  "setBy"          text        NOT NULL,
  "setAt"          timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "modelId")
);

-- Written by the exam only. The newest result of a mark counts. '*' is RIG's own exam of a model on RIG's list.
CREATE TABLE IF NOT EXISTS "CoworkerModelExam" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "modelId"        text        NOT NULL,
  "mark"           text        NOT NULL CHECK ("mark" IN ('browser','desktop','hindi')),
  "exam"           text        NOT NULL CHECK (length("exam") BETWEEN 1 AND 200),
  "passed"         boolean     NOT NULL,
  "score"          text,
  "at"             timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerModelExam_newest" ON "CoworkerModelExam" ("modelId", "mark", "at" DESC);

-- An admin asks what models a service has. The worker looks; the key waits here, locked, for at most an hour.
CREATE TABLE IF NOT EXISTS "CoworkerModelLook" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "service"        text        NOT NULL,
  "address"        text        NOT NULL,
  "secret"         text,
  "state"          text        NOT NULL DEFAULT 'waits' CHECK ("state" IN ('waits','looking','done','failed')),
  "why"            text,
  "models"         jsonb       NOT NULL DEFAULT '[]',
  "at"             timestamptz NOT NULL,
  "startedAt"      timestamptz
);
CREATE INDEX IF NOT EXISTS "CoworkerModelLook_open" ON "CoworkerModelLook" ("at") WHERE "state" IN ('waits','looking');
