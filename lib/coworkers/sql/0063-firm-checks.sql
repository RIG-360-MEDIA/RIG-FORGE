-- AI Coworkers: a firm's own checks of finished work. PROPOSAL for the production session (see 0001). Safe to run twice.
-- "EMD amount, validity and page numbers must be there." Anyone in the firm may put one forward, only an admin turns it on.
CREATE TABLE IF NOT EXISTS "CoworkerFirmCheck" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "name"           text        NOT NULL,
  -- What it looks at: files by their kind, or the written answer.
  "kinds"          text[]      NOT NULL CHECK (cardinality("kinds") > 0 AND "kinds" <@ ARRAY['word','pdf','excel','slides','answer']),
  -- "A bid or a tender letter". Null: every file of that kind.
  "onlyFor"        text,
  "level"          text        NOT NULL CHECK ("level" IN ('low','medium','high','critical')),
  "text"           text        NOT NULL,
  "status"         text        NOT NULL CHECK ("status" IN ('proposed','on','ended')),
  "byUserId"       text        NOT NULL,
  "createdAt"      timestamptz NOT NULL,
  "acceptedBy"     text,
  "acceptedAt"     timestamptz,
  "endedAt"        timestamptz,
  CHECK ("status" <> 'on' OR ("acceptedBy" IS NOT NULL AND "acceptedAt" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "CoworkerFirmCheck_on" ON "CoworkerFirmCheck" ("organizationId") WHERE "status" = 'on';

-- One reading of one finished file or answer by a reader that did not make it. It changes nothing.
CREATE TABLE IF NOT EXISTS "CoworkerLookOver" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- The job the person started.
  "jobId"          text        NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "kind"           text        NOT NULL,
  -- The file or the message. Neither ever changes once it is there, so one reading is enough.
  "target"         text        NOT NULL,
  "name"           text        NOT NULL,
  "status"         text        NOT NULL DEFAULT 'running' CHECK ("status" IN ('running','again','done')),
  "tries"          integer     NOT NULL DEFAULT 1,
  "result"         jsonb,
  "startedAt"      timestamptz NOT NULL,
  "doneAt"         timestamptz,
  UNIQUE ("organizationId", "target")
);
CREATE INDEX IF NOT EXISTS "CoworkerLookOver_job" ON "CoworkerLookOver" ("organizationId", "jobId");
CREATE INDEX IF NOT EXISTS "CoworkerLookOver_open" ON "CoworkerLookOver" ("startedAt") WHERE "status" <> 'done';
