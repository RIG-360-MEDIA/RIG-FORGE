-- AI Coworkers: spoken words that are being tidied. PROPOSAL for the production session (see 0001). Safe to run twice.
-- A row lives for a few seconds: it goes when the page has fetched it, and after ten minutes in any case.
-- Undo: drop the table.
CREATE TABLE IF NOT EXISTS "CoworkerDictation" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "spoken"         text        NOT NULL,
  -- Null when it is done: the spoken words stay as they are.
  "tidy"           text,
  "status"         text        NOT NULL DEFAULT 'waiting' CHECK ("status" IN ('waiting','working','done')),
  "createdAt"      timestamptz NOT NULL
);
-- One at a time for each person: a newer one takes the place of an older one.
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerDictation_one" ON "CoworkerDictation" ("organizationId", "userId");
CREATE INDEX IF NOT EXISTS "CoworkerDictation_open" ON "CoworkerDictation" ("createdAt") WHERE "status" = 'waiting';
