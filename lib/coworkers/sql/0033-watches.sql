-- "Tell me when this changes": a web page, a folder or mail from one sender. A watch is a repeating row like the others,
-- so the same list, pause and remove work for it. Safe to run again.
ALTER TABLE "CoworkerSchedule" DROP CONSTRAINT IF EXISTS "CoworkerSchedule_kind_check";
ALTER TABLE "CoworkerSchedule" ADD CONSTRAINT "CoworkerSchedule_kind_check" CHECK ("kind" IN ('job','deadlines','page','folder','mail'));
-- What is watched, and what it looked like at the last look that worked.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "watch" jsonb;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "state" jsonb;
-- Since when it does not work, and why the last time. A person hears the same fault once.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "brokenSince" timestamptz;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "lastFault" text;
-- Why its last run did not work, how many in a row did not, and how often this turn was tried again.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "runFault" text;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "badRuns" integer NOT NULL DEFAULT 0;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "retries" integer NOT NULL DEFAULT 0;
-- Parts a repeating job could not read: they stay in every result until a run has read them.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "openParts" jsonb NOT NULL DEFAULT '{}'::jsonb;

-- What a watch found. One look gives at most one row, and one row starts at most one job.
CREATE TABLE IF NOT EXISTS "CoworkerNews" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "scheduleId"     text        NOT NULL REFERENCES "CoworkerSchedule" ("id") ON DELETE CASCADE,
  "turn"           timestamptz NOT NULL,
  -- Outside text: shown and read as information only.
  "body"           jsonb       NOT NULL CHECK (octet_length("body"::text) <= 200000),
  "line"           text        NOT NULL,
  -- Why no job was started, though the person had asked for one.
  "held"           text,
  "jobId"          text,
  "at"             timestamptz NOT NULL,
  UNIQUE ("scheduleId", "turn")
);
CREATE INDEX IF NOT EXISTS "CoworkerNews_person" ON "CoworkerNews" ("organizationId", "userId", "at");
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerNews_job" ON "CoworkerNews" ("jobId") WHERE "jobId" IS NOT NULL;

-- Good manners: what a site allows, and when it may be asked again. Names of sites only, nothing about people.
CREATE TABLE IF NOT EXISTS "CoworkerSite" (
  "site"    text        NOT NULL PRIMARY KEY,
  "rules"   text,
  "rulesAt" timestamptz,
  "nextAt"  timestamptz NOT NULL,
  "usedAt"  timestamptz NOT NULL
);
