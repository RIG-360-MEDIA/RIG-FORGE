-- AI Coworkers: talking with a coworker while it works, and after. PROPOSAL for the production session (see 0001).
-- Safe to run twice.
CREATE TABLE IF NOT EXISTS "CoworkerMessage" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "jobId"          text        NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "role"           text        NOT NULL CHECK ("role" IN ('person','coworker','note')),
  "text"           text        NOT NULL,
  -- The step at which the coworker reads it, or gave it. Set once: a restart must read the same thing at the same step.
  "turn"           integer,
  "createdAt"      timestamptz NOT NULL,
  "seq"            bigserial   NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerMessage_job" ON "CoworkerMessage" ("organizationId", "jobId", "seq");
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerMessage_answer_once" ON "CoworkerMessage" ("jobId", "turn") WHERE "role" = 'coworker';
-- The last step whose messages are settled. Later messages wait for a later step.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "heard" integer NOT NULL DEFAULT 0;
