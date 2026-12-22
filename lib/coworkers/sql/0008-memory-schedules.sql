-- AI Coworkers: memory, company knowledge and jobs that start by themselves. PROPOSAL for the production session (see 0001).
-- Safe to run twice.
CREATE TABLE IF NOT EXISTS "CoworkerNote" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  -- me: one person's. project: people on that project. firm: company knowledge.
  "scope"          text        NOT NULL CHECK ("scope" IN ('me','project','firm')),
  -- Whose it is (me), or who wrote or proposed it.
  "userId"         text        NOT NULL,
  "projectId"      text,
  "topic"          text        NOT NULL CHECK (length("topic") BETWEEN 1 AND 120),
  "text"           text        NOT NULL CHECK (length("text") BETWEEN 1 AND 8000),
  -- fact: memory and knowledge. skill: a written way of working; "useWhen" says when it fits.
  "kind"           text        NOT NULL DEFAULT 'fact' CHECK ("kind" IN ('fact','skill')),
  "useWhen"        text        CHECK (length("useWhen") <= 300),
  -- proposed: no coworker reads it until a person accepts it. old: replaced or taken back, kept 30 days for undo.
  "status"         text        NOT NULL CHECK ("status" IN ('kept','proposed','old')),
  -- Written after reading text from outside: a web page or email may be behind it.
  "fromOutside"    boolean     NOT NULL DEFAULT false,
  "source"         text,
  "jobId"          text,
  "replacesId"     text,
  "acceptedBy"     text,
  "createdAt"      timestamptz NOT NULL,
  "changedAt"      timestamptz NOT NULL,
  CHECK (("scope" = 'project') = ("projectId" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "CoworkerNote_find" ON "CoworkerNote" ("organizationId", "scope", "status", "userId", "projectId");
-- One live note for each topic, so an old rule and a new one never stand side by side.
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerNote_topic" ON "CoworkerNote" ("organizationId", "kind", "scope", (CASE WHEN "scope" = 'me' THEN "userId" ELSE COALESCE("projectId", '') END), lower("topic")) WHERE "status" = 'kept';

CREATE TABLE IF NOT EXISTS "CoworkerPerson" (
  "organizationId" text    NOT NULL,
  "userId"         text    NOT NULL,
  "memoryOn"       boolean NOT NULL DEFAULT true,
  PRIMARY KEY ("organizationId", "userId")
);

CREATE TABLE IF NOT EXISTS "CoworkerSchedule" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "projectId"      text,
  -- job: does "goal" each time. deadlines: starts only when a task of this person is due soon or late.
  "kind"           text        NOT NULL CHECK ("kind" IN ('job','deadlines')),
  "coworkerId"     text        NOT NULL,
  "modelId"        text        NOT NULL,
  "goal"           text        NOT NULL,
  "rule"           jsonb       NOT NULL,
  -- Waits (up to a day) until the person's PC or Chrome is on.
  "needsComputer"  boolean     NOT NULL DEFAULT false,
  "status"         text        NOT NULL CHECK ("status" IN ('on','paused','ended')),
  "statusReason"   text,
  "nextAt"         timestamptz,
  -- The turn it is still trying to start, while "nextAt" is only the next try.
  "dueAt"          timestamptz,
  "lastAt"         timestamptz,
  "createdAt"      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerSchedule_due" ON "CoworkerSchedule" ("nextAt") WHERE "status" = 'on';

ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "scheduleId" text;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "dueAt" timestamptz;
-- What was remembered when it first ran: a restart must read the same.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "remembered" text;
-- The skill the person chose, word for word as it was then.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "skillId" text;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "method" text;
-- The database itself refuses a second start of the same turn.
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerJob_turn_once" ON "CoworkerJob" ("scheduleId", "dueAt") WHERE "scheduleId" IS NOT NULL;

-- Which deadlines were already prepared: one draft for each task, date and step.
CREATE TABLE IF NOT EXISTS "CoworkerDeadlineSeen" (
  "organizationId" text NOT NULL,
  "userId"         text NOT NULL,
  "taskId"         text NOT NULL,
  "step"           text NOT NULL,
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "userId", "taskId", "step")
);
