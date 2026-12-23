-- AI Coworkers: a report of one job as a Word file. PROPOSAL for the production session (see 0001). Safe to run twice.
-- The page asks for it, the worker makes it in the locked document box, the person takes it. One for each person and job.
CREATE TABLE IF NOT EXISTS "CoworkerReport" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "jobId"          text        NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "status"         text        NOT NULL CHECK ("status" IN ('asked','running','done','failed')),
  "tries"          integer     NOT NULL DEFAULT 0,
  "bytes"          bytea,
  "askedAt"        timestamptz NOT NULL,
  "startedAt"      timestamptz,
  "doneAt"         timestamptz,
  UNIQUE ("organizationId", "userId", "jobId")
);
CREATE INDEX IF NOT EXISTS "CoworkerReport_open" ON "CoworkerReport" ("askedAt") WHERE "status" IN ('asked','running');
-- The report and "what started it" look up the record of one job.
CREATE INDEX IF NOT EXISTS "CoworkerRecord_job" ON "CoworkerRecord" ("organizationId", "jobId");

-- An address at Forge that another program calls to start a job (SP28, S22). Made by a person for their own jobs, turned on by an admin.
CREATE TABLE IF NOT EXISTS "CoworkerCaller" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "name"           text        NOT NULL,
  -- What the job does, in the person's own words. What was sent is only ever information.
  "goal"           text        NOT NULL,
  "coworkerId"     text        NOT NULL,
  "modelId"        text        NOT NULL,
  "projectId"      text,
  -- Only calls that fit all of these start something: [{field, is, value}].
  "fits"           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- The field that says what a call is about, such as the tender number. One job at a time for one thing.
  "thing"          text,
  -- Every call waits for the person's press first.
  "askMe"          boolean     NOT NULL DEFAULT false,
  -- The key both sides sign with, locked like every other key here.
  "secret"         text        NOT NULL CHECK ("secret" LIKE 'v1:%'),
  "status"         text        NOT NULL CHECK ("status" IN ('proposed','on','paused','ended')),
  "acceptedBy"     text,
  "createdAt"      timestamptz NOT NULL,
  "changedAt"      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerCaller_person" ON "CoworkerCaller" ("organizationId", "userId");

-- One row for each call that was really signed. The sender's own number makes sure that each counts once.
CREATE TABLE IF NOT EXISTS "CoworkerCall" (
  "id"             text        NOT NULL PRIMARY KEY,
  "no"             bigserial   NOT NULL,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "callerId"       text        NOT NULL REFERENCES "CoworkerCaller" ("id") ON DELETE CASCADE,
  "callId"         text        NOT NULL,
  -- Outside text. Emptied after 30 days.
  "body"           text        CHECK (octet_length("body") <= 400000),
  "thing"          text,
  "state"          text        NOT NULL CHECK ("state" IN ('started','waits','held','left-out','dropped')),
  "why"            text,
  "jobId"          text,
  "tryAt"          timestamptz,
  "at"             timestamptz NOT NULL,
  UNIQUE ("callerId", "callId")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerCall_job" ON "CoworkerCall" ("organizationId", "jobId") WHERE "jobId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "CoworkerCall_waits" ON "CoworkerCall" ("no") WHERE "state" = 'waits';
CREATE INDEX IF NOT EXISTS "CoworkerCall_person" ON "CoworkerCall" ("organizationId", "userId", "at");

-- A coworker made from a talk may come with a first task. It is only shown: the person starts it (SP38).
ALTER TABLE "CoworkerMate" ADD COLUMN IF NOT EXISTS "firstTask" text;
