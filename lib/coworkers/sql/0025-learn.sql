-- AI Coworkers: learning after a talk (M9, HE1). PROPOSAL (see 0001). Safe to run twice.
-- Which parts of a message the person typed and which they pasted or got from a link: [{"from","to","how"}]. Only typed
-- words are the person's own.
ALTER TABLE "CoworkerMessage" ADD COLUMN IF NOT EXISTS "parts" jsonb;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "goalParts" jsonb;
-- A small job of the program itself, under the talk it is about. Not shown as a helper and never taken by a runner.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "quiet" boolean NOT NULL DEFAULT false;
-- Remembering can stay on while learning by itself is off.
ALTER TABLE "CoworkerPerson" ADD COLUMN IF NOT EXISTS "learnOn" boolean NOT NULL DEFAULT true;

-- How far a talk was looked at. One line for a talk: its newest state is what counts.
CREATE TABLE IF NOT EXISTS "CoworkerLearn" (
  "jobId"          text        NOT NULL PRIMARY KEY REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- The newest words of the person that were looked at. Empty: tried, not finished.
  "upTo"           timestamptz,
  "tries"          integer     NOT NULL DEFAULT 0,
  "kept"           integer     NOT NULL DEFAULT 0,
  "asked"          integer     NOT NULL DEFAULT 0,
  "at"             timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerLearn_of" ON "CoworkerLearn" ("organizationId", "userId", "at");
