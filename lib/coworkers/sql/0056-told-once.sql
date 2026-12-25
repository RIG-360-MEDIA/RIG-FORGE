-- AI Coworkers: what a coworker was told once stays so, also after an update of Forge. PROPOSAL (see 0001). Safe to run twice.

-- "asked": hash of the details as the coworker gave them, so a second run finds its step before anything else is looked at.
-- "sameAs": hash of the details without what does not count (capitals, spaces, where a window stood). "toWhom": hashes of the people a send goes to.
-- "stepsLeft": what the job had left after this step, as told to the coworker.
-- "againAt": this undo was itself taken back, so the first change stands again and can be undone once more.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "asked" text;
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "sameAs" text;
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "toWhom" text[] NOT NULL DEFAULT '{}';
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "stepsLeft" integer;
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "againAt" timestamptz;

CREATE OR REPLACE FUNCTION coworker_action_told_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."asked" IS DISTINCT FROM OLD."asked" OR NEW."sameAs" IS DISTINCT FROM OLD."sameAs" OR NEW."toWhom" IS DISTINCT FROM OLD."toWhom" OR NEW."stepsLeft" IS DISTINCT FROM OLD."stepsLeft" THEN
    RAISE EXCEPTION 'an action cannot be changed after it was asked for';
  END IF;
  IF OLD."againAt" IS NOT NULL AND NEW."againAt" IS DISTINCT FROM OLD."againAt" THEN RAISE EXCEPTION 'an undo that was taken back stays so'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerAction_told_guard" ON "CoworkerAction";
CREATE TRIGGER "CoworkerAction_told_guard" BEFORE UPDATE ON "CoworkerAction" FOR EACH ROW EXECUTE FUNCTION coworker_action_told_guard();

DROP INDEX IF EXISTS "CoworkerAction_undoes_key";
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerAction_undoes_once" ON "CoworkerAction" ("organizationId", "undoes")
  WHERE "undoes" IS NOT NULL AND "againAt" IS NULL AND "status" IN ('waiting','approved','running','done','unsure');

-- What was refused before it became an action (no such tool, wrong details). Told once, so told again in the same way.
CREATE TABLE IF NOT EXISTS "CoworkerRefused" (
  "organizationId" text        NOT NULL,
  "jobId"          text        NOT NULL,
  "requestKey"     text        NOT NULL,
  "why"            text        NOT NULL,
  "message"        text        NOT NULL,
  "createdAt"      timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "jobId", "requestKey"),
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);

-- How a coworker was set up (its instructions and tools), and from which place in its talk that counts. Kept as text: the
-- order in which a model reads the details of a tool matters. Many jobs share one row.
CREATE TABLE IF NOT EXISTS "CoworkerSetup" (
  "organizationId" text        NOT NULL,
  "hash"           text        NOT NULL,
  "setup"          text        NOT NULL,
  "createdAt"      timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "hash")
);
CREATE TABLE IF NOT EXISTS "CoworkerJobSetup" (
  "organizationId" text    NOT NULL,
  "jobId"          text    NOT NULL,
  "place"          integer NOT NULL CHECK ("place" >= 0),
  "hash"           text    NOT NULL,
  PRIMARY KEY ("organizationId", "jobId", "place"),
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("organizationId", "hash") REFERENCES "CoworkerSetup" ("organizationId", "hash")
);
CREATE INDEX IF NOT EXISTS "CoworkerJobSetup_hash" ON "CoworkerJobSetup" ("organizationId", "hash");

-- A job is given up only after many runs in a row that brought nothing new. "runMark" counts what it had when the last run began.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "idleRuns" integer NOT NULL DEFAULT 0;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "runMark" integer NOT NULL DEFAULT 0;
ALTER TABLE "CoworkerJob" DROP COLUMN IF EXISTS "awayRuns";
-- Which step shows each line of "finished when": [{"what","step"}]. For the page.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "shownBy" jsonb;
-- A long talk may take many steps in all. How long one stretch may be is set where the person writes.
ALTER TABLE "CoworkerJob" DROP CONSTRAINT IF EXISTS "CoworkerJob_maxSteps_check";
ALTER TABLE "CoworkerJob" ADD CONSTRAINT "CoworkerJob_maxSteps_check" CHECK ("maxSteps" BETWEEN 1 AND 100000);

-- For the clean-up, which looks through all firms.
CREATE INDEX IF NOT EXISTS "CoworkerModelCall_running" ON "CoworkerModelCall" ("organizationId", "createdAt") WHERE "status" = 'running';
