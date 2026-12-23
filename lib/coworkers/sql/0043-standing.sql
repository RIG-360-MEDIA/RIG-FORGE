-- Work that goes on by itself: how each run ended, its own notes, goals, dates and pace. Safe to run again.
-- A job can run to its end and still not have done the work. Written when it ends, by the program.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "outcome" text;
ALTER TABLE "CoworkerJob" DROP CONSTRAINT IF EXISTS "CoworkerJob_outcome_check";
-- tried-again: it broke before it did anything, and the same turn was started once more.
ALTER TABLE "CoworkerJob" ADD CONSTRAINT "CoworkerJob_outcome_check" CHECK ("outcome" IN ('worked','partly','nothing-new','tried-again'));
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
-- So many runs it still has before it ends. Empty: no such limit.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "timesLeft" integer CHECK ("timesLeft" >= 0);
-- One that something in Forge starts only writes what it would do, until this Indian day.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "tryUntil" text;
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

-- A board of cards for long work, such as a tender: cards that need each other, one job at a time, and the person accepts
-- each result before the next card that needs it begins.
CREATE TABLE IF NOT EXISTS "CoworkerBoard" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "goal"           text        NOT NULL,
  "doneWhen"       text,
  "projectId"      text,
  "coworkerId"     text        NOT NULL,
  "modelId"        text        NOT NULL,
  -- So many jobs may start in one day.
  "perDay"         smallint    NOT NULL DEFAULT 10 CHECK ("perDay" BETWEEN 1 AND 50),
  -- proposed: a coworker made it and nothing starts before the person presses. ready: every card is accepted.
  "state"          text        NOT NULL CHECK ("state" IN ('proposed','on','paused','ready','done','stopped')),
  "fromJobId"      text,
  "fromOutside"    boolean     NOT NULL DEFAULT false,
  "label"          smallint    NOT NULL DEFAULT 0,
  "createdAt"      timestamptz NOT NULL,
  "endedAt"        timestamptz
);
CREATE INDEX IF NOT EXISTS "CoworkerBoard_person" ON "CoworkerBoard" ("organizationId","userId","state");
CREATE INDEX IF NOT EXISTS "CoworkerBoard_on" ON "CoworkerBoard" ("id") WHERE "state" = 'on';
CREATE TABLE IF NOT EXISTS "CoworkerBoardCard" (
  "boardId"        text        NOT NULL REFERENCES "CoworkerBoard" ("id") ON DELETE CASCADE,
  -- Its name on the board. It never changes; "place" is where it stands in the line.
  "no"             integer     NOT NULL,
  "place"          integer     NOT NULL,
  "title"          text        NOT NULL,
  "task"           text        NOT NULL,
  "needs"          integer[]   NOT NULL DEFAULT '{}',
  "coworkerId"     text,
  -- Indian day before which it does not start.
  "notBefore"      text,
  "state"          text        NOT NULL DEFAULT 'todo' CHECK ("state" IN ('todo','working','check','done','stuck','dropped')),
  "tries"          smallint    NOT NULL DEFAULT 0,
  "jobId"          text,
  "why"            text,
  -- What the person wrote when they sent it back.
  "note"           text,
  "endedAt"        timestamptz,
  PRIMARY KEY ("boardId","no")
);
CREATE INDEX IF NOT EXISTS "CoworkerJob_board" ON "CoworkerJob" ("organizationId",("standing"->>'boardId'),"createdAt") WHERE "standing"->>'kind' = 'board';
