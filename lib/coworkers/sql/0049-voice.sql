-- AI Coworkers: spoken talk. PROPOSAL for the production session (see 0001). Safe to run twice.
-- What the coworker is told with a spoken message when its last answer was cut off while it was read aloud.
ALTER TABLE "CoworkerMessage" ADD COLUMN IF NOT EXISTS "aloud" text;
-- Words and names the speech program should know, on top of the projects, clients and people Forge has already.
CREATE TABLE IF NOT EXISTS "CoworkerWord" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  -- Empty: for the whole firm, added by an admin. Else only for this person.
  "userId"         text        NOT NULL DEFAULT '',
  "word"           text        NOT NULL CHECK (length("word") BETWEEN 2 AND 60),
  "createdAt"      timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerWord_once" ON "CoworkerWord" ("organizationId", "userId", lower("word"));
