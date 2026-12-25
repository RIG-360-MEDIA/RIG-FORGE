-- A person or a firm leaves (S13). Safe to run twice. Undo: drop the three tables.

-- A repeating job of someone who left, offered to a colleague. It runs only once they said yes.
CREATE TABLE IF NOT EXISTS "CoworkerHandOver" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  "scheduleId" text NOT NULL,
  "fromUserId" text NOT NULL,
  "toUserId" text NOT NULL,
  "byUserId" text NOT NULL,
  -- What they would take over, as it was. Empty again once they answered.
  "job" jsonb,
  "status" text NOT NULL CHECK ("status" IN ('offered','accepted','refused','over')),
  "newId" text,
  "createdAt" timestamptz NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "answeredAt" timestamptz,
  CHECK (("status" = 'offered') = ("job" IS NOT NULL)),
  UNIQUE ("organizationId", "scheduleId")
);
CREATE INDEX IF NOT EXISTS "CoworkerHandOver_open" ON "CoworkerHandOver" ("organizationId", "toUserId") WHERE "status" = 'offered';

-- The files of a leaving firm, in parts small enough to load one by one.
CREATE TABLE IF NOT EXISTS "CoworkerExportPart" (
  "organizationId" text NOT NULL,
  "leavingId" text NOT NULL,
  "no" integer NOT NULL CHECK ("no" >= 1),
  "what" text NOT NULL,
  "size" integer NOT NULL,
  "sha256" text NOT NULL,
  "bytes" bytea NOT NULL,
  "createdAt" timestamptz NOT NULL,
  "loadedAt" timestamptz,
  PRIMARY KEY ("organizationId", "leavingId", "no")
);

-- The written confirmation that everything of a firm is gone. It stays when all else went.
CREATE TABLE IF NOT EXISTS "CoworkerFirmGone" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  "firm" text NOT NULL,
  "byUserId" text NOT NULL,
  "byName" text NOT NULL,
  "askedAt" timestamptz NOT NULL,
  "confirmedAt" timestamptz NOT NULL,
  "doneAt" timestamptz NOT NULL,
  "counts" jsonb NOT NULL,
  "files" integer NOT NULL,
  -- The last line of the firm's record: with the files the firm has, it can still be checked.
  "lastLine" bigint,
  "lastHash" text
);
CREATE INDEX IF NOT EXISTS "CoworkerFirmGone_firm" ON "CoworkerFirmGone" ("organizationId", "doneAt");
