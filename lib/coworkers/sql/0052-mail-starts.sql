-- AI Coworkers: an email can start a job. Safe to run twice.
-- Whose new emails the server looks at, and when next. A row stands here only while something waits for an email.
CREATE TABLE IF NOT EXISTS "CoworkerMailLook" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "lookAt"         timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "userId")
);
CREATE INDEX IF NOT EXISTS "CoworkerMailLook_due" ON "CoworkerMailLook" ("lookAt");

-- "When an email from this sender comes, do that." The person listed the sender.
CREATE TABLE IF NOT EXISTS "CoworkerMailStart" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- One address, or "@firm.example" for everybody there.
  "from"           text        NOT NULL CHECK (length("from") BETWEEN 3 AND 254 AND "from" = lower("from")),
  -- All of these must stand in the subject.
  "words"          text        CHECK (length("words") BETWEEN 1 AND 200),
  "goal"           text        NOT NULL,
  "coworkerId"     text        NOT NULL,
  "modelId"        text        NOT NULL,
  "projectId"      text,
  "status"         text        NOT NULL CHECK ("status" IN ('on','paused')),
  "statusReason"   text,
  -- Older emails start nothing.
  "since"          timestamptz NOT NULL,
  "lastAt"         timestamptz,
  "createdAt"      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerMailStart_person" ON "CoworkerMailStart" ("organizationId", "userId", "createdAt");

-- One row for each email that was taken or held back: the database itself refuses the same email twice.
CREATE TABLE IF NOT EXISTS "CoworkerMailSeen" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "mailId"         text        NOT NULL,
  "startId"        text        NOT NULL,
  -- held: from a listed sender, but not proven. Nobody opened it.
  "state"          text        NOT NULL CHECK ("state" IN ('started','held','put-away')),
  "why"            text,
  "from"           text        NOT NULL,
  "subject"        text        NOT NULL CHECK (length("subject") <= 300),
  "mailAt"         timestamptz NOT NULL,
  "jobId"          text,
  -- Google's number of the talk: the next email of the same talk is told about the earlier job.
  "thread"         text        NOT NULL DEFAULT '',
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "userId", "mailId")
);
CREATE INDEX IF NOT EXISTS "CoworkerMailSeen_held" ON "CoworkerMailSeen" ("organizationId", "userId", "at") WHERE "state" = 'held';

ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "mailStartId" text;
