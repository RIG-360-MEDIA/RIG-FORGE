-- AI Coworkers: habits learned from changed drafts (M10), one small card a week (M13), and the app a note came from
-- (OD25). PROPOSAL (see 0001). Safe to run twice.
-- "mail", "drive", "added:<id>" ...: the note is only used while the person still has that app.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "fromApps" text[] NOT NULL DEFAULT '{}';

-- One way in which the person had drafts changed. Asked about after the second time; a no is final.
CREATE TABLE IF NOT EXISTS "CoworkerHabit" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "kind"           text        NOT NULL CHECK ("kind" IN ('greeting','ending','length','language','sums','order','word')),
  -- For what: emails, posts, documents or messages.
  "place"          text        NOT NULL,
  "before"         text        NOT NULL,
  "after"          text        NOT NULL,
  -- What makes it the same habit: the new greeting, or for a word the old and the new one.
  "same"           text        NOT NULL,
  "status"         text        NOT NULL DEFAULT 'seen' CHECK ("status" IN ('seen','yes','no')),
  -- The finished drafts it was seen in, so one draft counts once.
  "drafts"         text[]      NOT NULL DEFAULT '{}',
  "jobId"          text        NOT NULL,
  -- Only when every draft was for one project.
  "projectId"      text,
  "at"             timestamptz NOT NULL,
  UNIQUE ("organizationId", "userId", "kind", "place", "same")
);
ALTER TABLE "CoworkerJobCard" ADD COLUMN IF NOT EXISTS "habitsAt" timestamptz;

-- At most three small questions a week about the person's own notes. Each is asked once, ever.
CREATE TABLE IF NOT EXISTS "CoworkerMemoryAsk" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "kind"           text        NOT NULL CHECK ("kind" IN ('wrong','ended','same','unused')),
  -- Only the ids: the words stay in one place, where they can be forgotten.
  "notes"          text[]      NOT NULL CHECK (cardinality("notes") BETWEEN 1 AND 2),
  "answer"         text,
  "at"             timestamptz NOT NULL,
  UNIQUE ("organizationId", "userId", "kind", "notes")
);
CREATE INDEX IF NOT EXISTS "CoworkerMemoryAsk_of" ON "CoworkerMemoryAsk" ("organizationId", "userId", "at");

-- A rule for one coworker only (its id), and the talks in which the person said the same thing again.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "onlyFor" text;
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "saidIn" text[] NOT NULL DEFAULT '{}';
-- Why a job was given a note: a rule, its words, one of its phrases, what was read, or because the coworker asked.
ALTER TABLE "CoworkerNoteUse" ADD COLUMN IF NOT EXISTS "why" text CHECK ("why" IN ('rule','firm','words','phrase','read','asked'));
-- Up to where the steps of a job were looked through for something that is remembered.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "memoryAt" timestamptz;

-- What somebody said no to, so it is not suggested again. Keyed sums only, never the words.
CREATE TABLE IF NOT EXISTS "CoworkerSaidNo" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "scope"          text        NOT NULL CHECK ("scope" IN ('me','project','firm')),
  "userId"         text        NOT NULL,
  "projectId"      text,
  "words"          text[]      NOT NULL,
  "figures"        text        NOT NULL,
  -- Said by somebody who decides for the project or the firm.
  "forAll"         boolean     NOT NULL DEFAULT false,
  "at"             timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerSaidNo_of" ON "CoworkerSaidNo" ("organizationId", "scope", "userId");

-- How a draft ended: sent as it was written, after small or large changes, or not at all (SP24). No words of it are kept.
CREATE TABLE IF NOT EXISTS "CoworkerDraftMark" (
  "actionId"       text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "coworkerId"     text        NOT NULL,
  "place"          text        NOT NULL,
  "how"            text        NOT NULL CHECK ("how" IN ('as-written','small','large','not-used')),
  "at"             timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerDraftMark_of" ON "CoworkerDraftMark" ("organizationId", "userId", "at");

-- What the person has ended themselves (a coworker, a repeating job, a caller, a rule, a PC, an awaited answer, a board, a reminder) and what came in unused, once it
-- was looked at for words they had forgotten. Emptied for a person each time they have something new forgotten.
CREATE TABLE IF NOT EXISTS "CoworkerEndedSeen" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "what"           text        NOT NULL CHECK ("what" IN ('mate','repeat','caller','rule','call','computer','mail','answer','board','reminder')),
  "rowId"          text        NOT NULL,
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "what", "rowId")
);
CREATE INDEX IF NOT EXISTS "CoworkerEndedSeen_of" ON "CoworkerEndedSeen" ("organizationId", "userId");
