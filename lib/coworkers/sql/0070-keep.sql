-- How long things are kept, what is kept on purpose, and what is gone for good.
-- Safe to run twice. Undo: drop the tables below, the triggers "Coworker*_gone", and run 0001 again for the record's own guard.

-- One row for a firm that chose its own times. Without a row the times in keep.ts hold.
CREATE TABLE IF NOT EXISTS "CoworkerKeep" (
  "organizationId" text NOT NULL PRIMARY KEY CHECK ("organizationId" <> ''),
  "talkDays" integer CHECK ("talkDays" BETWEEN 30 AND 3650),
  "stepDays" integer NOT NULL CHECK ("stepDays" BETWEEN 7 AND 3650),
  "pictureDays" integer NOT NULL CHECK ("pictureDays" BETWEEN 1 AND 90),
  "fileDays" integer CHECK ("fileDays" BETWEEN 7 AND 3650),
  "recordDays" integer NOT NULL CHECK ("recordDays" BETWEEN 365 AND 3650),
  "changedBy" text NOT NULL,
  "changedAt" timestamptz NOT NULL
);

-- What the clean-up under way has taken so far. It becomes one line in the record, even after a crash.
CREATE TABLE IF NOT EXISTS "CoworkerKeepRun" (
  "organizationId" text NOT NULL PRIMARY KEY,
  "talks" integer NOT NULL DEFAULT 0,
  "steps" integer NOT NULL DEFAULT 0,
  "pictures" integer NOT NULL DEFAULT 0,
  "files" integer NOT NULL DEFAULT 0,
  "lines" integer NOT NULL DEFAULT 0,
  "startedAt" timestamptz NOT NULL
);

-- "Keep this": nothing of it is deleted while the hold stands.
CREATE TABLE IF NOT EXISTS "CoworkerHold" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  "scope" text NOT NULL CHECK ("scope" IN ('job','person','firm')),
  "target" text NOT NULL,
  "why" text NOT NULL CHECK (length("why") <= 300),
  "byUserId" text NOT NULL,
  "byAdmin" boolean NOT NULL,
  "at" timestamptz NOT NULL,
  "endedAt" timestamptz,
  "endedBy" text
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerHold_one" ON "CoworkerHold" ("organizationId", "scope", "target") WHERE "endedAt" IS NULL;

ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "stepsGoneAt" timestamptz;
ALTER TABLE "CoworkerFile" ADD COLUMN IF NOT EXISTS "goneAt" timestamptz;
CREATE INDEX IF NOT EXISTS "CoworkerJob_ended" ON "CoworkerJob" ("organizationId", "updatedAt") WHERE "parentJobId" IS NULL;

-- A job is always read again from its first step. Once steps are gone it would do things a second time, so it can never go on.
CREATE OR REPLACE FUNCTION coworker_job_steps_gone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."stepsGoneAt" IS NOT NULL AND NEW."status" NOT IN ('done','stopped','failed') THEN
    RAISE EXCEPTION 'a job whose steps are gone cannot go on';
  END IF;
  IF OLD."stepsGoneAt" IS NOT NULL AND NEW."stepsGoneAt" IS NULL THEN
    RAISE EXCEPTION 'steps that are gone do not come back';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerJob_steps_gone" ON "CoworkerJob";
CREATE TRIGGER "CoworkerJob_steps_gone" BEFORE UPDATE ON "CoworkerJob" FOR EACH ROW EXECUTE FUNCTION coworker_job_steps_gone();

-- A person or a whole firm that leaves, and how far that is.
CREATE TABLE IF NOT EXISTS "CoworkerLeaving" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL CHECK ("organizationId" <> ''),
  "kind" text NOT NULL CHECK ("kind" IN ('person','firm')),
  "userId" text,
  "byUserId" text NOT NULL,
  "status" text NOT NULL CHECK ("status" IN ('doing','done','exporting','ready','deleting','called-off')),
  "plan" jsonb NOT NULL DEFAULT '{}',
  "counts" jsonb NOT NULL DEFAULT '{}',
  "place" jsonb NOT NULL DEFAULT '{}',
  "stuck" text,
  "askedAt" timestamptz NOT NULL,
  "confirmedBy" text,
  "confirmedAt" timestamptz,
  "doneAt" timestamptz,
  CHECK (("kind" = 'person') = ("userId" IS NOT NULL)),
  CHECK ("status" <> 'deleting' OR ("kind" = 'firm' AND "confirmedBy" IS NOT NULL AND "confirmedAt" IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerLeaving_open" ON "CoworkerLeaving" ("organizationId", "kind", COALESCE("userId", '')) WHERE "status" IN ('doing','exporting','ready','deleting');

-- From where the record is still there. The lines before it were older than the firm keeps them.
CREATE TABLE IF NOT EXISTS "CoworkerRecordStart" (
  "organizationId" text NOT NULL PRIMARY KEY,
  "seq" bigint NOT NULL CHECK ("seq" >= 1),
  "hash" text NOT NULL CHECK ("hash" ~ '^[0-9a-f]{64}$'),
  "at" timestamptz NOT NULL
);
CREATE OR REPLACE FUNCTION coworker_firm_goes(firm text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "CoworkerLeaving" WHERE "organizationId" = firm AND "kind" = 'firm' AND "status" = 'deleting')
$$;
-- It only moves forward, only to a line that is there, and only when the chain itself says that it was shortened there.
CREATE OR REPLACE FUNCTION coworker_record_start_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF coworker_firm_goes(OLD."organizationId") THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'where the record starts is not forgotten';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW."organizationId" <> OLD."organizationId" OR NEW."seq" <= OLD."seq") THEN
    RAISE EXCEPTION 'the record never starts earlier again';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "CoworkerRecord" r WHERE r."organizationId" = NEW."organizationId" AND r."seq" = NEW."seq" AND r."hash" = NEW."hash")
     OR NOT EXISTS (SELECT 1 FROM "CoworkerRecord" r WHERE r."organizationId" = NEW."organizationId" AND r."seq" > NEW."seq" AND r."event" = 'record-shortened' AND r."contentHash" = NEW."hash") THEN
    RAISE EXCEPTION 'the record can only be shortened with a line in the record';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerRecordStart_guard" ON "CoworkerRecordStart";
CREATE TRIGGER "CoworkerRecordStart_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CoworkerRecordStart" FOR EACH ROW EXECUTE FUNCTION coworker_record_start_guard();

-- The record is still never changed. A line may only go when it lies before the start above, or with its whole firm.
CREATE OR REPLACE FUNCTION coworker_record_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."seq" <= (SELECT s."seq" FROM "CoworkerRecordStart" s WHERE s."organizationId" = OLD."organizationId") OR coworker_firm_goes(OLD."organizationId") THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'CoworkerRecord is append-only';
END $$;

-- What was taken away, by its random name only and never with a word of it. The worker copies this list to a book outside
-- the database, so that after a restore the same things can be taken away again.
CREATE TABLE IF NOT EXISTS "CoworkerGone" (
  "no" bigserial NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('job','steps','file','note','schedule','schedule-end','mate','passkey','plugin','caller','switch-off','switch-on','hold-on','hold-off','person','firm')),
  "ref" text NOT NULL,
  "at" timestamptz NOT NULL DEFAULT now(),
  -- When it was written into the book.
  "bookedAt" timestamptz
);
CREATE INDEX IF NOT EXISTS "CoworkerGone_unbooked" ON "CoworkerGone" ("no") WHERE "bookedAt" IS NULL;
CREATE INDEX IF NOT EXISTS "CoworkerGone_firm" ON "CoworkerGone" ("organizationId");
-- A number that only grows, here and in the book. When the book is further than this, an older copy of the database was put
-- back. One row. "restoreAt": that was noticed and is being put right; until it is, nothing works.
CREATE TABLE IF NOT EXISTS "CoworkerBeat" (
  "one" boolean NOT NULL PRIMARY KEY DEFAULT true CHECK ("one"),
  "beat" bigint NOT NULL,
  "beatAt" timestamptz,
  "restoreAt" timestamptz,
  "restorePlace" jsonb NOT NULL DEFAULT '{}'
);

CREATE OR REPLACE FUNCTION coworker_gone() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r jsonb := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  what text := CASE TG_ARGV[1] WHEN 'switch' THEN (r->>'scope') || ':' || (r->>'target') WHEN 'hold' THEN (r->>'scope') || ':' || (r->>'target') || ':' || (CASE WHEN (r->>'byAdmin')::boolean THEN 'admin' ELSE 'own' END) || ':' || (r->>'byUserId') ELSE r->>'id' END;
BEGIN
  -- A whole firm is one line, written where that is done.
  IF NOT coworker_firm_goes(r->>'organizationId') THEN
    INSERT INTO "CoworkerGone" ("organizationId","kind","ref") VALUES (r->>'organizationId', TG_ARGV[0], what);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS "CoworkerJob_gone" ON "CoworkerJob";
CREATE TRIGGER "CoworkerJob_gone" AFTER DELETE ON "CoworkerJob" FOR EACH ROW WHEN (OLD."parentJobId" IS NULL) EXECUTE FUNCTION coworker_gone('job','id');
DROP TRIGGER IF EXISTS "CoworkerJob_steps_gone_line" ON "CoworkerJob";
CREATE TRIGGER "CoworkerJob_steps_gone_line" AFTER UPDATE ON "CoworkerJob" FOR EACH ROW WHEN (NEW."parentJobId" IS NULL AND OLD."stepsGoneAt" IS NULL AND NEW."stepsGoneAt" IS NOT NULL) EXECUTE FUNCTION coworker_gone('steps','id');
-- Files that go with their talk stand under the talk.
CREATE OR REPLACE FUNCTION coworker_file_gone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "CoworkerJob" WHERE "id" = OLD."jobId") AND NOT coworker_firm_goes(OLD."organizationId") THEN
    INSERT INTO "CoworkerGone" ("organizationId","kind","ref") VALUES (OLD."organizationId", 'file', OLD."id");
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS "CoworkerFile_gone" ON "CoworkerFile";
CREATE TRIGGER "CoworkerFile_gone" AFTER DELETE ON "CoworkerFile" FOR EACH ROW WHEN (OLD."jobId" IS NOT NULL) EXECUTE FUNCTION coworker_file_gone();
DROP TRIGGER IF EXISTS "CoworkerNote_gone" ON "CoworkerNote";
CREATE TRIGGER "CoworkerNote_gone" AFTER DELETE ON "CoworkerNote" FOR EACH ROW EXECUTE FUNCTION coworker_gone('note','id');
DROP TRIGGER IF EXISTS "CoworkerSchedule_gone" ON "CoworkerSchedule";
CREATE TRIGGER "CoworkerSchedule_gone" AFTER DELETE ON "CoworkerSchedule" FOR EACH ROW EXECUTE FUNCTION coworker_gone('schedule','id');
DROP TRIGGER IF EXISTS "CoworkerSchedule_ended" ON "CoworkerSchedule";
CREATE TRIGGER "CoworkerSchedule_ended" AFTER UPDATE ON "CoworkerSchedule" FOR EACH ROW WHEN (OLD."status" <> 'ended' AND NEW."status" = 'ended') EXECUTE FUNCTION coworker_gone('schedule-end','id');
DROP TRIGGER IF EXISTS "CoworkerPlugin_gone" ON "CoworkerPlugin";
CREATE TRIGGER "CoworkerPlugin_gone" AFTER DELETE ON "CoworkerPlugin" FOR EACH ROW EXECUTE FUNCTION coworker_gone('plugin','id');
DROP TRIGGER IF EXISTS "CoworkerMate_gone" ON "CoworkerMate";
CREATE TRIGGER "CoworkerMate_gone" AFTER UPDATE ON "CoworkerMate" FOR EACH ROW WHEN (OLD."removedAt" IS NULL AND NEW."removedAt" IS NOT NULL) EXECUTE FUNCTION coworker_gone('mate','id');
DROP TRIGGER IF EXISTS "CoworkerPasskey_gone" ON "CoworkerPasskey";
CREATE TRIGGER "CoworkerPasskey_gone" AFTER UPDATE ON "CoworkerPasskey" FOR EACH ROW WHEN (OLD."removedAt" IS NULL AND NEW."removedAt" IS NOT NULL) EXECUTE FUNCTION coworker_gone('passkey','id');
DROP TRIGGER IF EXISTS "CoworkerCaller_gone" ON "CoworkerCaller";
CREATE TRIGGER "CoworkerCaller_gone" AFTER UPDATE ON "CoworkerCaller" FOR EACH ROW WHEN (OLD."status" <> 'ended' AND NEW."status" = 'ended') EXECUTE FUNCTION coworker_gone('caller','id');
DROP TRIGGER IF EXISTS "CoworkerSwitch_off" ON "CoworkerSwitch";
CREATE TRIGGER "CoworkerSwitch_off" AFTER INSERT ON "CoworkerSwitch" FOR EACH ROW EXECUTE FUNCTION coworker_gone('switch-off','switch');
DROP TRIGGER IF EXISTS "CoworkerSwitch_on" ON "CoworkerSwitch";
CREATE TRIGGER "CoworkerSwitch_on" AFTER DELETE ON "CoworkerSwitch" FOR EACH ROW EXECUTE FUNCTION coworker_gone('switch-on','switch');
-- What is kept on purpose must still be kept after a restore, or the clean-up would take it.
DROP TRIGGER IF EXISTS "CoworkerHold_on" ON "CoworkerHold";
CREATE TRIGGER "CoworkerHold_on" AFTER INSERT ON "CoworkerHold" FOR EACH ROW WHEN (NEW."endedAt" IS NULL) EXECUTE FUNCTION coworker_gone('hold-on','hold');
DROP TRIGGER IF EXISTS "CoworkerHold_off" ON "CoworkerHold";
CREATE TRIGGER "CoworkerHold_off" AFTER UPDATE ON "CoworkerHold" FOR EACH ROW WHEN (OLD."endedAt" IS NULL AND NEW."endedAt" IS NOT NULL) EXECUTE FUNCTION coworker_gone('hold-off','hold');
