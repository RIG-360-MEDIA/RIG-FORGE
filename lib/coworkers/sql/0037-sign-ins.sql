-- Sign-ins a person keeps for their own coworkers. Locked with the firm's key; the plain words are never stored.
CREATE TABLE IF NOT EXISTS "CoworkerSignIn" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL CHECK ("organizationId" <> ''),
  "userId"         text        NOT NULL CHECK ("userId" <> ''),
  "site"           text        NOT NULL CHECK (length("site") BETWEEN 1 AND 300),
  "locked"         text        NOT NULL CHECK ("locked" LIKE 'v1:%'),
  "createdAt"      timestamptz NOT NULL,
  "usedAt"         timestamptz,
  "expiresAt"      timestamptz NOT NULL,
  UNIQUE ("organizationId", "userId", "site")
);
CREATE INDEX IF NOT EXISTS "CoworkerSignIn_old" ON "CoworkerSignIn" ("expiresAt");
