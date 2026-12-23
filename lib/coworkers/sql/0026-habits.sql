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
