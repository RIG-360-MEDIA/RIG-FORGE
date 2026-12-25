-- AI Coworkers tables. PROPOSAL for the production session, which owns Forge's schema: not in
-- prisma/manual/ORDER.txt and not applied anywhere except local test databases. Safe to run twice.
-- Every table carries the firm with NO default, and links between tables include it, so a row can
-- never point at another firm's row.

CREATE TABLE IF NOT EXISTS "CoworkerJob" (
  "id"              text        NOT NULL,
  "organizationId"  text        NOT NULL CHECK ("organizationId" <> ''),
  "userId"          text        NOT NULL,
  "projectId"       text,
  "coworkerId"      text        NOT NULL,
  "parentJobId"     text,
  "goal"            text        NOT NULL,
  "status"          text        NOT NULL DEFAULT 'queued' CHECK ("status" IN
    ('queued','planning','working','waiting','paused','done','stopped','failed','unsure')),
  "statusReason"    text,
  -- 0 public, 1 work, 2 private, 3 identity. Only ever raised (trigger below).
  "label"           smallint    NOT NULL DEFAULT 0 CHECK ("label" BETWEEN 0 AND 3),
  "sawOutsideText"  boolean     NOT NULL DEFAULT false,
  "steps"           integer     NOT NULL DEFAULT 0,
  "maxSteps"        integer     NOT NULL DEFAULT 60 CHECK ("maxSteps" BETWEEN 1 AND 1000),
  "createdAt"       timestamptz NOT NULL,
  "updatedAt"       timestamptz NOT NULL,
  "deadlineAt"      timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "id"),
  UNIQUE ("id"),
  FOREIGN KEY ("organizationId", "parentJobId") REFERENCES "CoworkerJob" ("organizationId", "id")
);

CREATE TABLE IF NOT EXISTS "CoworkerAction" (
  "id"              text        NOT NULL,
  "organizationId"  text        NOT NULL,
  "jobId"           text        NOT NULL,
  "requestKey"      text        NOT NULL,
  "tool"            text        NOT NULL,
  "action"          text        NOT NULL,
  "risk"            text        NOT NULL CHECK ("risk" IN ('R','D','C','S','X')),
  "args"            jsonb       NOT NULL,
  "hash"            text        NOT NULL CHECK ("hash" ~ '^[0-9a-f]{64}$'),
  "summary"         text        NOT NULL,
  "status"          text        NOT NULL CHECK ("status" IN
    ('waiting','approved','rejected','expired','cancelled','running','done','failed','unsure','refused')),
  "reason"          text,
  "needsStepUp"     boolean     NOT NULL DEFAULT false,
  -- Set when a named senior, not the person who asked, must say yes.
  "seniorUserId"    text,
  "approvedBy"      text,
  "approvedAt"      timestamptz,
  "expiresAt"       timestamptz,
  "result"          jsonb,
  "createdAt"       timestamptz NOT NULL,
  "startedAt"       timestamptz,
  "finishedAt"      timestamptz,
  PRIMARY KEY ("organizationId", "id"),
  UNIQUE ("id"),
  UNIQUE ("organizationId", "jobId", "requestKey"),
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE,
  CHECK ("status" <> 'waiting' OR "expiresAt" IS NOT NULL),
  CHECK ("status" NOT IN ('approved') OR ("approvedBy" IS NOT NULL AND "approvedAt" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "CoworkerAction_open" ON "CoworkerAction" ("status", "expiresAt")
  WHERE "status" IN ('waiting','approved','running');

-- Addresses and words the person gave, or search returned unchanged (leaving checks). Hashes only.
CREATE TABLE IF NOT EXISTS "CoworkerKnownValue" (
  "organizationId" text NOT NULL,
  "jobId"          text NOT NULL,
  "valueHash"      text NOT NULL,
  PRIMARY KEY ("organizationId", "jobId", "valueHash"),
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);

-- A yes-check answer (fingerprint, face or PIN) can be used once.
CREATE TABLE IF NOT EXISTS "CoworkerStepUp" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "actionSetHash"  text        NOT NULL,
  "challenge"      text        NOT NULL UNIQUE,
  "expiresAt"      timestamptz NOT NULL,
  "usedAt"         timestamptz
);

-- Narrow rules set by a firm's admin: 'allow' one change without asking, or 'senior' approval.
CREATE TABLE IF NOT EXISTS "CoworkerRule" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "kind"           text        NOT NULL CHECK ("kind" IN ('allow','senior')),
  "tool"           text        NOT NULL,
  "action"         text        NOT NULL,
  "userId"         text,
  "place"          text,
  "seniorUserId"   text,
  "createdBy"      text        NOT NULL,
  "expiresAt"      timestamptz,
  "revokedAt"      timestamptz,
  CHECK ("kind" <> 'allow'  OR ("userId" IS NOT NULL AND "place" IS NOT NULL AND "expiresAt" IS NOT NULL)),
  CHECK ("kind" <> 'senior' OR "seniorUserId" IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS "CoworkerRule_lookup" ON "CoworkerRule" ("organizationId", "tool", "action");

-- Off switches. organizationId '*' is RIG's switch for every firm.
CREATE TABLE IF NOT EXISTS "CoworkerSwitch" (
  "organizationId" text        NOT NULL,
  "scope"          text        NOT NULL CHECK ("scope" IN ('all','tool','coworker')),
  "target"         text        NOT NULL,
  "offBy"          text        NOT NULL,
  "offAt"          timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "scope", "target")
);

-- The record: one hash chain per firm. Rows can be added, never changed or removed.
CREATE TABLE IF NOT EXISTS "CoworkerRecord" (
  "organizationId" text        NOT NULL,
  "seq"            bigint      NOT NULL CHECK ("seq" >= 1),
  "at"             timestamptz NOT NULL,
  "event"          text        NOT NULL,
  "jobId"          text,
  "actionId"       text,
  "actorId"        text        NOT NULL,
  "summary"        text        NOT NULL CHECK (length("summary") <= 500),
  "contentHash"    text,
  "prevHash"       text        NOT NULL,
  "hash"           text        NOT NULL,
  PRIMARY KEY ("organizationId", "seq")
);

CREATE OR REPLACE FUNCTION coworker_record_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'CoworkerRecord is append-only';
END $$;
DROP TRIGGER IF EXISTS "CoworkerRecord_no_change" ON "CoworkerRecord";
CREATE TRIGGER "CoworkerRecord_no_change" BEFORE UPDATE OR DELETE ON "CoworkerRecord"
  FOR EACH ROW EXECUTE FUNCTION coworker_record_append_only();
DROP TRIGGER IF EXISTS "CoworkerRecord_no_truncate" ON "CoworkerRecord";
CREATE TRIGGER "CoworkerRecord_no_truncate" BEFORE TRUNCATE ON "CoworkerRecord"
  FOR EACH STATEMENT EXECUTE FUNCTION coworker_record_append_only();

-- A job's label only gets stricter, and its owner, firm, project and coworker never change.
CREATE OR REPLACE FUNCTION coworker_job_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."label" < OLD."label" OR (OLD."sawOutsideText" AND NOT NEW."sawOutsideText") THEN
    RAISE EXCEPTION 'a job label can only get stricter';
  END IF;
  IF (NEW."id", NEW."organizationId", NEW."userId", NEW."coworkerId") IS DISTINCT FROM (OLD."id", OLD."organizationId", OLD."userId", OLD."coworkerId")
     OR NEW."projectId" IS DISTINCT FROM OLD."projectId" THEN
    RAISE EXCEPTION 'a job cannot change hands';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerJob_guard" ON "CoworkerJob";
CREATE TRIGGER "CoworkerJob_guard" BEFORE UPDATE ON "CoworkerJob" FOR EACH ROW EXECUTE FUNCTION coworker_job_guard();

-- What was asked for never changes after it is stored, and a finished action never runs again.
CREATE OR REPLACE FUNCTION coworker_action_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."organizationId", NEW."jobId", NEW."tool", NEW."action", NEW."risk", NEW."args", NEW."hash", NEW."summary")
     IS DISTINCT FROM (OLD."id", OLD."organizationId", OLD."jobId", OLD."tool", OLD."action", OLD."risk", OLD."args", OLD."hash", OLD."summary") THEN
    RAISE EXCEPTION 'an action cannot be changed after it was asked for';
  END IF;
  IF NEW."status" = OLD."status" THEN RETURN NEW; END IF;
  IF NOT (
       (OLD."status" = 'waiting'  AND NEW."status" IN ('approved','rejected','expired','cancelled'))
    OR (OLD."status" = 'approved' AND NEW."status" IN ('running','expired','cancelled'))
    OR (OLD."status" = 'running'  AND NEW."status" IN ('done','failed','unsure','refused'))
    OR (OLD."status" = 'unsure'   AND NEW."status" IN ('done','failed'))
  ) THEN
    RAISE EXCEPTION 'action cannot go from % to %', OLD."status", NEW."status";
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerAction_guard" ON "CoworkerAction";
CREATE TRIGGER "CoworkerAction_guard" BEFORE UPDATE ON "CoworkerAction" FOR EACH ROW EXECUTE FUNCTION coworker_action_guard();
