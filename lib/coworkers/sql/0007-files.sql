-- AI Coworkers: files in a job: what the person attached, what a coworker made, what came from the person's PC.
-- PROPOSAL for the production session (see 0001). Safe to run twice.
CREATE TABLE IF NOT EXISTS "CoworkerFile" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- The job the person started, never a helper's. Empty until the message it belongs to is sent.
  "jobId"          text        REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "messageId"      text,
  "source"         text        NOT NULL CHECK ("source" IN ('person','coworker','computer')),
  -- The step that made it: a repeated step finds its file and never makes a second one.
  "actionId"       text,
  "name"           text        NOT NULL,
  "type"           text        NOT NULL,
  "size"           integer     NOT NULL,
  "sha256"         text        NOT NULL,
  "bytes"          bytea       NOT NULL,
  -- Its words, read once.
  "text"           text,
  "notes"          text[]      NOT NULL DEFAULT '{}',
  "createdAt"      timestamptz NOT NULL,
  "seq"            bigserial   NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerFile_job" ON "CoworkerFile" ("organizationId", "jobId", "seq");
CREATE INDEX IF NOT EXISTS "CoworkerFile_loose" ON "CoworkerFile" ("organizationId", "userId", "createdAt") WHERE "jobId" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerFile_step_once" ON "CoworkerFile" ("organizationId", "actionId") WHERE "actionId" IS NOT NULL;
