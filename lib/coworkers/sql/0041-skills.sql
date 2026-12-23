-- Skills with a past: every version, what people say when they want one, and how it did. Safe to run again.
-- Which skills the program put before the coworker. Fixed at the first run, so a second run reads the same.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "offered" jsonb;
-- Phrases people say, and why this version was made. Given with the note; the skill below follows it by itself.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "says" text[] CHECK (cardinality("says") <= 12);
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "why" text CHECK (length("why") <= 300);

-- One row for each skill of a person or a firm, whatever its version. Its name is what stays the same.
CREATE TABLE IF NOT EXISTS "CoworkerSkill" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "scope"          text        NOT NULL CHECK ("scope" IN ('me','firm')),
  -- Whose it is, or empty for the firm's.
  "userId"         text        NOT NULL,
  "topic"          text        NOT NULL,
  -- The version in use, as a note.
  "noteId"         text        NOT NULL,
  "says"           text[]      NOT NULL DEFAULT '{}',
  -- on-trial: a coworker wrote it and it has not proved itself yet. off: it did not help, so it is not offered.
  "state"          text        NOT NULL CHECK ("state" IN ('in-use','on-trial','off')),
  "createdAt"      timestamptz NOT NULL,
  UNIQUE ("organizationId", "scope", "userId", "topic")
);
-- The person wants it kept, however rarely it is used.
ALTER TABLE "CoworkerSkill" ADD COLUMN IF NOT EXISTS "pinned" boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS "CoworkerSkillVersion" (
  "skillId"        text        NOT NULL REFERENCES "CoworkerSkill" ("id") ON DELETE CASCADE,
  "organizationId" text        NOT NULL,
  "no"             integer     NOT NULL,
  "noteId"         text        NOT NULL,
  "name"           text        NOT NULL,
  "useWhen"        text        NOT NULL,
  "steps"          text        NOT NULL,
  "says"           text[]      NOT NULL DEFAULT '{}',
  -- Who accepted it. "jobId": the job a coworker learned it from.
  "by"             text        NOT NULL,
  "jobId"          text,
  "why"            text,
  "fromOutside"    boolean     NOT NULL DEFAULT false,
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("skillId", "no")
);
CREATE INDEX IF NOT EXISTS "CoworkerSkillVersion_note" ON "CoworkerSkillVersion" ("organizationId", "noteId");

-- One row for each job and skill: offered, read by the coworker, or chosen by the person; and how that job ended.
CREATE TABLE IF NOT EXISTS "CoworkerSkillUse" (
  "organizationId" text        NOT NULL,
  "jobId"          text        NOT NULL,
  -- k01 to k20, or the id of a "CoworkerSkill".
  "skillId"        text        NOT NULL,
  "noteId"         text,
  "userId"         text        NOT NULL,
  "how"            text        NOT NULL CHECK ("how" IN ('offered','read','chosen')),
  "ended"          text        CHECK ("ended" IN ('well','corrected','failed','stopped')),
  "at"             timestamptz NOT NULL,
  "settledAt"      timestamptz,
  PRIMARY KEY ("organizationId", "jobId", "skillId")
);
CREATE INDEX IF NOT EXISTS "CoworkerSkillUse_skill" ON "CoworkerSkillUse" ("organizationId", "skillId", "at");

-- Every way a skill can come into use (written, accepted, put back) ends in a note being kept. So the version is taken here.
CREATE OR REPLACE FUNCTION coworker_skill_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  whose text := CASE WHEN NEW."scope" = 'me' THEN NEW."userId" ELSE '' END;
  s text;
  n integer;
BEGIN
  IF NEW."kind" <> 'skill' OR NEW."status" <> 'kept' OR NEW."scope" = 'project' THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'kept' THEN
    -- Only the words around it changed: phrases, or the reason.
    UPDATE "CoworkerSkillVersion" SET "says" = COALESCE(NEW."says", '{}'), "why" = NEW."why" WHERE "organizationId" = NEW."organizationId" AND "noteId" = NEW."id";
    UPDATE "CoworkerSkill" SET "says" = COALESCE(NEW."says", '{}') WHERE "organizationId" = NEW."organizationId" AND "noteId" = NEW."id";
    RETURN NULL;
  END IF;
  INSERT INTO "CoworkerSkill" ("id","organizationId","scope","userId","topic","noteId","says","state","createdAt")
    VALUES (gen_random_uuid()::text, NEW."organizationId", NEW."scope", whose, lower(NEW."topic"), NEW."id", COALESCE(NEW."says", '{}'), CASE WHEN NEW."jobId" IS NULL THEN 'in-use' ELSE 'on-trial' END, NEW."changedAt")
    ON CONFLICT ("organizationId","scope","userId","topic") DO UPDATE SET "noteId" = EXCLUDED."noteId", "says" = EXCLUDED."says", "state" = EXCLUDED."state"
    RETURNING "id" INTO s;
  SELECT COALESCE(max("no"), 0) + 1 INTO n FROM "CoworkerSkillVersion" WHERE "skillId" = s;
  INSERT INTO "CoworkerSkillVersion" ("skillId","organizationId","no","noteId","name","useWhen","steps","says","by","jobId","why","fromOutside","at")
    VALUES (s, NEW."organizationId", n, NEW."id", NEW."topic", COALESCE(NEW."useWhen", ''), NEW."text", COALESCE(NEW."says", '{}'), COALESCE(NEW."acceptedBy", NEW."userId"), NEW."jobId", NEW."why", NEW."fromOutside", NEW."changedAt");
  DELETE FROM "CoworkerSkillVersion" WHERE "skillId" = s AND "no" <= n - 20;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS "CoworkerNote_skill_kept" ON "CoworkerNote";
CREATE TRIGGER "CoworkerNote_skill_kept" AFTER INSERT OR UPDATE OF "status", "says", "why" ON "CoworkerNote" FOR EACH ROW EXECUTE FUNCTION coworker_skill_kept();

-- "Gone for good, with every older version": looked at when the change is complete, because putting one back also deletes a note.
CREATE OR REPLACE FUNCTION coworker_skill_gone() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE whose text := CASE WHEN OLD."scope" = 'me' THEN OLD."userId" ELSE '' END;
BEGIN
  IF OLD."kind" <> 'skill' THEN RETURN NULL; END IF;
  -- A coworker's suggestion the person threw away: kept as a no, so that the same thing is not suggested twice.
  IF OLD."status" = 'proposed' AND OLD."jobId" IS NOT NULL AND EXISTS (SELECT 1 FROM "CoworkerJob" j WHERE j."organizationId" = OLD."organizationId" AND j."id" = OLD."jobId") THEN
    INSERT INTO "CoworkerOffer" ("id","organizationId","userId","kind","jobId","source","title","why","body","status","createdAt","endedAt")
      VALUES (gen_random_uuid()::text, OLD."organizationId", OLD."userId", 'skill', OLD."jobId", 'note:' || OLD."id", OLD."topic", 'Suggested and not kept', jsonb_build_object('name', OLD."topic"), 'no', OLD."createdAt", now());
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM "CoworkerNote" n WHERE n."organizationId" = OLD."organizationId" AND n."kind" = 'skill' AND n."status" = 'kept' AND n."scope" = OLD."scope" AND lower(n."topic") = lower(OLD."topic") AND (OLD."scope" <> 'me' OR n."userId" = OLD."userId")) THEN RETURN NULL; END IF;
  DELETE FROM "CoworkerSkillUse" u USING "CoworkerSkill" s WHERE s."organizationId" = OLD."organizationId" AND s."scope" = OLD."scope" AND s."userId" = whose AND s."topic" = lower(OLD."topic") AND u."organizationId" = s."organizationId" AND u."skillId" = s."id";
  DELETE FROM "CoworkerSkill" WHERE "organizationId" = OLD."organizationId" AND "scope" = OLD."scope" AND "userId" = whose AND "topic" = lower(OLD."topic");
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS "CoworkerNote_skill_gone" ON "CoworkerNote";
CREATE CONSTRAINT TRIGGER "CoworkerNote_skill_gone" AFTER DELETE ON "CoworkerNote" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION coworker_skill_gone();

-- Skills that were there before today get their row and first version.
WITH fresh AS (
  INSERT INTO "CoworkerSkill" ("id","organizationId","scope","userId","topic","noteId","state","createdAt")
  SELECT gen_random_uuid()::text, "organizationId", "scope", CASE WHEN "scope" = 'me' THEN "userId" ELSE '' END, lower("topic"), "id", CASE WHEN "jobId" IS NULL THEN 'in-use' ELSE 'on-trial' END, "createdAt"
  FROM "CoworkerNote" WHERE "kind" = 'skill' AND "status" = 'kept' AND "scope" <> 'project'
  ON CONFLICT DO NOTHING RETURNING "id", "organizationId", "noteId"
)
INSERT INTO "CoworkerSkillVersion" ("skillId","organizationId","no","noteId","name","useWhen","steps","by","jobId","fromOutside","at")
SELECT f."id", f."organizationId", 1, n."id", n."topic", COALESCE(n."useWhen", ''), n."text", COALESCE(n."acceptedBy", n."userId"), n."jobId", n."fromOutside", n."changedAt" FROM fresh f JOIN "CoworkerNote" n ON n."id" = f."noteId";

-- Files that belong to a skill: a form, a letterhead, a sample. They go with it.
CREATE TABLE IF NOT EXISTS "CoworkerSkillFile" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "skillId"        text        NOT NULL REFERENCES "CoworkerSkill" ("id") ON DELETE CASCADE,
  "name"           text        NOT NULL,
  "type"           text        NOT NULL,
  "size"           integer     NOT NULL,
  "sha256"         text        NOT NULL,
  "bytes"          bytea       NOT NULL,
  "by"             text        NOT NULL,
  "at"             timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerSkillFile_name" ON "CoworkerSkillFile" ("organizationId","skillId",lower("name"));

-- A try-out of a skill on the person's own earlier jobs, before it is used for real.
CREATE TABLE IF NOT EXISTS "CoworkerSkillTrial" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- The version that is tried, as a note: another text is another trial.
  "noteId"         text        NOT NULL,
  -- The earlier jobs and the new ones, side by side.
  "pairs"          jsonb       NOT NULL,
  -- For which earlier requests it would have been offered.
  "chosen"         jsonb       NOT NULL,
  "at"             timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerSkillTrial_note" ON "CoworkerSkillTrial" ("organizationId","userId","noteId","at");
-- The program has looked whether something can be learned from this job. Once is enough.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "learnedAt" timestamptz;

-- Documents that were learned: a bylaw, a standard, tender conditions. Read once, chapter by chapter, and looked up later.
CREATE TABLE IF NOT EXISTS "CoworkerBook" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  -- Who asked for it. A document for the firm is taken into use by an admin.
  "userId"         text        NOT NULL,
  "scope"          text        NOT NULL CHECK ("scope" IN ('me','firm')),
  "name"           text        NOT NULL,
  "useWhen"        text        NOT NULL,
  "fileName"       text        NOT NULL,
  "fileId"         text,
  "pages"          integer     NOT NULL DEFAULT 0,
  -- false: the file has no pages, so its text is counted in pieces.
  "realPages"      boolean     NOT NULL DEFAULT true,
  "state"          text        NOT NULL DEFAULT 'reading' CHECK ("state" IN ('reading','check','in-use','off','stuck')),
  "why"            text,
  "coworkerId"     text        NOT NULL,
  "modelId"        text        NOT NULL,
  -- The job that reads now, and how often a job got nothing done.
  "jobId"          text,
  "idleRuns"       smallint    NOT NULL DEFAULT 0,
  "readTries"      smallint    NOT NULL DEFAULT 0,
  "takenAt"        timestamptz,
  "waitUntil"      timestamptz,
  "at"             timestamptz NOT NULL,
  "usedFrom"       timestamptz
);
CREATE INDEX IF NOT EXISTS "CoworkerBook_firm" ON "CoworkerBook" ("organizationId","state");
CREATE INDEX IF NOT EXISTS "CoworkerBook_reading" ON "CoworkerBook" ("at") WHERE "state" = 'reading';
CREATE TABLE IF NOT EXISTS "CoworkerBookPart" (
  "bookId"         text        NOT NULL REFERENCES "CoworkerBook" ("id") ON DELETE CASCADE,
  "no"             integer     NOT NULL,
  "chapter"        text        NOT NULL,
  "piece"          integer     NOT NULL,
  "pieces"         integer     NOT NULL,
  "from"           integer     NOT NULL,
  "to"             integer     NOT NULL,
  -- The exact words, with the page marks in them.
  "text"           text        NOT NULL,
  "about"          text        NOT NULL DEFAULT '',
  -- [{say, page}]: checked against the page when they were written.
  "points"         jsonb       NOT NULL DEFAULT '[]',
  "state"          text        NOT NULL DEFAULT 'open' CHECK ("state" IN ('open','done','skipped')),
  "tries"          smallint    NOT NULL DEFAULT 0,
  "jobId"          text,
  "givenAt"        timestamptz,
  "doneAt"         timestamptz,
  PRIMARY KEY ("bookId","no")
);
-- Which of them were named to a job at its start. Fixed, so a second run reads the same.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "books" jsonb;
