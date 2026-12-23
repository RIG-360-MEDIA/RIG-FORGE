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
