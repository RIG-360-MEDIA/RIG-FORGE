-- AI Coworkers: a person's own computers, and the commands sent to them. PROPOSAL for the production session
-- (see 0001). Safe to run twice. Holds public keys only.
CREATE TABLE IF NOT EXISTS "CoworkerComputer" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "kind"           text        NOT NULL CHECK ("kind" IN ('chrome','windows')),
  "name"           text        NOT NULL,
  "publicKey"      text        NOT NULL UNIQUE,
  "counter"        bigint      NOT NULL DEFAULT 0 CHECK ("counter" >= 0),
  "session"        text,
  "createdAt"      timestamptz NOT NULL,
  "seenAt"         timestamptz,
  "removedAt"      timestamptz
);
CREATE INDEX IF NOT EXISTS "CoworkerComputer_person" ON "CoworkerComputer" ("organizationId", "userId", "kind") WHERE "removedAt" IS NULL;

-- A code shown on the Forge page and typed into the add-on. Works once, for five minutes.
CREATE TABLE IF NOT EXISTS "CoworkerPairing" (
  "codeHash"       text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "expiresAt"      timestamptz NOT NULL,
  "usedAt"         timestamptz
);

CREATE TABLE IF NOT EXISTS "CoworkerCommand" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "computerId"     text        NOT NULL,
  "jobId"          text        NOT NULL,
  "actionId"       text        NOT NULL,
  "hasEffect"      boolean     NOT NULL,
  "body"           text        NOT NULL,
  "signature"      text        NOT NULL,
  "status"         text        NOT NULL DEFAULT 'ready' CHECK ("status" IN ('ready','sent','done','failed','unsure','cancelled')),
  "result"         jsonb,
  "createdAt"      timestamptz NOT NULL,
  "expiresAt"      timestamptz NOT NULL,
  "sentAt"         timestamptz,
  "finishedAt"     timestamptz
);
CREATE INDEX IF NOT EXISTS "CoworkerCommand_ready" ON "CoworkerCommand" ("computerId", "createdAt") WHERE "status" IN ('ready','sent');

-- A command is handed out once and closed once. Nothing can send it again.
CREATE OR REPLACE FUNCTION coworker_command_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" NOT IN ('ready','sent') OR (OLD."status" = 'sent' AND NEW."status" IN ('ready','sent','cancelled'))
     OR NEW."body" <> OLD."body" OR NEW."signature" <> OLD."signature" OR NEW."computerId" <> OLD."computerId" OR NEW."organizationId" <> OLD."organizationId" THEN
    RAISE EXCEPTION 'coworker command: not allowed (% to %)', OLD."status", NEW."status";
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerCommand_guard" ON "CoworkerCommand";
CREATE TRIGGER "CoworkerCommand_guard" BEFORE UPDATE ON "CoworkerCommand" FOR EACH ROW EXECUTE FUNCTION coworker_command_guard();
