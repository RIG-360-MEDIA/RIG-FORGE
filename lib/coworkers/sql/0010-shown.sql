-- What a person showed on their own computer (F18). Steps only: never what was typed. Gone after seven days.
CREATE TABLE IF NOT EXISTS "CoworkerShown" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "computerId"     text        NOT NULL,
  "place"          text        NOT NULL CHECK (length("place") BETWEEN 1 AND 120),
  "steps"          jsonb       NOT NULL,
  "createdAt"      timestamptz NOT NULL,
  "expiresAt"      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerShown_of" ON "CoworkerShown" ("organizationId", "userId");
CREATE INDEX IF NOT EXISTS "CoworkerShown_old" ON "CoworkerShown" ("expiresAt");
