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
