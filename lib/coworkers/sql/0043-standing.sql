-- Work that goes on by itself: how each run ended, its own notes, goals, dates and pace. Safe to run again.
-- A job can run to its end and still not have done the work. Written when it ends, by the program.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "outcome" text CHECK ("outcome" IN ('worked','partly','nothing-new'));
-- Runs before this do not count any more: the person turned it on again or changed it.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "freshFrom" timestamptz;

-- What a job may do at most when nobody watches it. look: reads and puts cards; watch: reads and reports; prepare: drafts,
-- never sends or changes; trial: a try-out of a skill. Checked by the gate, for its helpers too. Empty: an ordinary job.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "mode" text CHECK ("mode" IN ('look','watch','prepare','trial'));
-- What a job that started by itself is told, fixed at its start so that a second run reads the same.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "standing" jsonb;
-- What it hands to the next run. Counts only when it ends well.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "handOn" jsonb;
-- The person has looked at it.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "seenAt" timestamptz;

ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "mode" text CHECK ("mode" IN ('look','watch','prepare'));
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "doneWhen" text;
-- Days and hours in Indian time: '2027-01-31', '21:00'.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "endsOn" text;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "quietFrom" text;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "quietTo" text;
-- Starts only when something new of this kind stands in Forge.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "onlyIf" text CHECK ("onlyIf" IN ('new-file','proposal-reply','question'));
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "lastGoodAt" timestamptz;
-- When Forge last looked whether its wording is the trouble: after two failures, and after some runs.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "mendedAt" timestamptz;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "lookedAt" timestamptz;
-- Fields the person changed by hand. A coworker's proposal leaves them alone.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "byHand" text[] NOT NULL DEFAULT '{}';
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "notes" text NOT NULL DEFAULT '';
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "notesNo" integer NOT NULL DEFAULT 0;
-- Its notes may repeat what a web page or mail said: the next run is then as careful as the one that read it.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "notesOutside" boolean NOT NULL DEFAULT false;
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "notesLabel" smallint NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerSchedule_org_id" ON "CoworkerSchedule" ("organizationId","id");

CREATE TABLE IF NOT EXISTS "CoworkerScheduleNotes" (
  "organizationId" text        NOT NULL,
  "scheduleId"     text        NOT NULL,
  "no"             integer     NOT NULL,
  "text"           text        NOT NULL,
  -- Empty: the person wrote it.
  "jobId"          text,
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("scheduleId","no"),
  FOREIGN KEY ("organizationId","scheduleId") REFERENCES "CoworkerSchedule" ("organizationId","id") ON DELETE CASCADE
);

-- "I will look again on Thursday", in the same talk.
CREATE TABLE IF NOT EXISTS "CoworkerAgain" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "jobId"          text        NOT NULL,
  "why"            text        NOT NULL,
  "at"             timestamptz NOT NULL,
  "status"         text        NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','done','dropped')),
  "createdAt"      timestamptz NOT NULL,
  FOREIGN KEY ("organizationId","jobId") REFERENCES "CoworkerJob" ("organizationId","id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "CoworkerAgain_due" ON "CoworkerAgain" ("at") WHERE "status" = 'open';
CREATE INDEX IF NOT EXISTS "CoworkerAgain_person" ON "CoworkerAgain" ("organizationId","userId","createdAt");
