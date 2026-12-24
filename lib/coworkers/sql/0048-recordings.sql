-- AI Coworkers: long recordings, such as a meeting. PROPOSAL for the production session (see 0001). Safe to run twice.
-- The sound is written down part by part on our own machine, then deleted. What stays is a text file of the person.
CREATE TABLE IF NOT EXISTS "CoworkerSound" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "name"           text        NOT NULL,
  "status"         text        NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','done','failed')),
  "why"            text,
  -- Seconds: how far it is written down, and how long it is (0 until known).
  "doneTo"         double precision NOT NULL DEFAULT 0 CHECK ("doneTo" >= 0),
  "of"             double precision NOT NULL DEFAULT 0,
  "text"           text        NOT NULL DEFAULT '',
  "tries"          integer     NOT NULL DEFAULT 0,
  -- One worker at a time. A worker that was away too long cannot write any more.
  "lease"          text,
  "leaseUntil"     timestamptz,
  "fileId"         text,
  "createdAt"      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerSound_open" ON "CoworkerSound" ("createdAt") WHERE "status" = 'open';
CREATE INDEX IF NOT EXISTS "CoworkerSound_person" ON "CoworkerSound" ("organizationId", "userId");
CREATE TABLE IF NOT EXISTS "CoworkerSoundPiece" (
  "soundId"        text        NOT NULL REFERENCES "CoworkerSound" ("id") ON DELETE CASCADE,
  "no"             integer     NOT NULL,
  "bytes"          bytea       NOT NULL,
  PRIMARY KEY ("soundId", "no")
);
