-- AI Coworkers: the fingerprint, face or PIN check behind a serious yes. PROPOSAL for the production session
-- (see 0001). Safe to run twice. Holds public keys only: nothing here can be used to sign.
CREATE TABLE IF NOT EXISTS "CoworkerPasskey" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "name"           text        NOT NULL,
  "publicKey"      bytea       NOT NULL,
  "counter"        bigint      NOT NULL DEFAULT 0 CHECK ("counter" >= 0),
  "createdAt"      timestamptz NOT NULL,
  "lastUsedAt"     timestamptz,
  "removedAt"      timestamptz
);
CREATE INDEX IF NOT EXISTS "CoworkerPasskey_person" ON "CoworkerPasskey" ("organizationId", "userId") WHERE "removedAt" IS NULL;

CREATE TABLE IF NOT EXISTS "CoworkerPasskeySetup" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "kind"           text        NOT NULL CHECK ("kind" IN ('add','remove')),
  "challenge"      text        NOT NULL UNIQUE,
  "expiresAt"      timestamptz NOT NULL,
  "usedAt"         timestamptz
);
