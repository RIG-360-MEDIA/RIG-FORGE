-- AI Coworkers: a person's own "ask me first" rules. PROPOSAL for the production session (see 0001). Safe to run twice.
-- A rule here can only make the gate ask where it would have gone on by itself. It never lets anything through.
CREATE TABLE IF NOT EXISTS "CoworkerOwnRule" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- What the person picked on the form, and the steps it stood for then. The steps are what the gate reads.
  "thing"          text        NOT NULL,
  "acts"           text[]      NOT NULL CHECK (cardinality("acts") > 0),
  -- Null: everywhere.
  "placeKind"      text        CHECK ("placeKind" IN ('project','folder')),
  "place"          text,
  "createdAt"      timestamptz NOT NULL,
  "endedAt"        timestamptz,
  CHECK (("placeKind" IS NULL) = ("place" IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerOwnRule_one" ON "CoworkerOwnRule" ("organizationId", "userId", "thing", COALESCE("placeKind", ''), COALESCE("place", '')) WHERE "endedAt" IS NULL;

-- What an admin has closed for a role, a person or everyone: a coworker, or a kind of tools. A row only ever takes
-- something away, so an empty table leaves everything as it was.
CREATE TABLE IF NOT EXISTS "CoworkerRight" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "forKind"        text        NOT NULL CHECK ("forKind" IN ('everyone','role','custom-role','person')),
  -- The role, the firm's own role or the person. Null for everyone.
  "forId"          text,
  -- 'coworker:w11', 'tools:social' or 'added:<id of a connected tool>'.
  "what"           text        NOT NULL,
  -- People this one row does not count for.
  "except"         text[]      NOT NULL DEFAULT '{}',
  "byUserId"       text        NOT NULL,
  "createdAt"      timestamptz NOT NULL,
  "endedAt"        timestamptz,
  CHECK (("forKind" = 'everyone') = ("forId" IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerRight_one" ON "CoworkerRight" ("organizationId", "forKind", COALESCE("forId", ''), "what") WHERE "endedAt" IS NULL;
-- What was closed when this job began. A job that is read again from its start must be offered the same tools; the gate asks today's rules.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "without" text[];
