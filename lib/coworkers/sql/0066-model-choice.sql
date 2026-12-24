-- Which model does a job, who chose it, and changing it in the middle (M01, M09, M10, M11). Safe to run twice.

-- userId '*': for the whole firm. target '*': for every coworker; a coworker's id; or 'side:pictures' and the like.
CREATE TABLE IF NOT EXISTS "CoworkerModelChoice" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "target"         text        NOT NULL,
  "modelId"        text        NOT NULL,
  "setBy"          text        NOT NULL,
  "setAt"          timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "userId", "target")
);

-- Where the choice came from and one line why. Made once, when the job starts, and never again for that job.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "modelBy"  text;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "modelWhy" text;
-- The model before the last change: it may still shorten the talk for the new one.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "modelBefore" text;

-- A wish of the person: from the next step on another model. It counts from the first question that has no answer yet.
CREATE TABLE IF NOT EXISTS "CoworkerModelChange" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "jobId"          text        NOT NULL,
  "userId"         text        NOT NULL,
  "modelId"        text        NOT NULL,
  "before"         text,
  "why"            text,
  "state"          text        NOT NULL DEFAULT 'asked' CHECK ("state" IN ('asked','counts','refused','replaced')),
  "requestKey"     text,
  -- How much the talk may take from then on. Kept, so a second run shortens it at the same place.
  "room"           integer,
  "at"             timestamptz NOT NULL,
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerModelChange_open" ON "CoworkerModelChange" ("organizationId", "jobId") WHERE "state" = 'asked';
CREATE INDEX IF NOT EXISTS "CoworkerModelChange_key" ON "CoworkerModelChange" ("organizationId", "jobId", "requestKey");

-- A repeating job or a caller without a model of its own follows the usual choices each time it starts.
ALTER TABLE "CoworkerSchedule" ALTER COLUMN "modelId" DROP NOT NULL;
ALTER TABLE "CoworkerCaller" ALTER COLUMN "modelId" DROP NOT NULL;
