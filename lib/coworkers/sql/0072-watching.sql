-- Switches for a person, problems told to RIG, RIG's own view, and alerts. Safe to run twice.
-- Undo: drop the tables, and set the old check on "CoworkerSwitch" again after deleting its rows with scope 'person'.

ALTER TABLE "CoworkerSwitch" DROP CONSTRAINT IF EXISTS "CoworkerSwitch_scope_check";
ALTER TABLE "CoworkerSwitch" ADD CONSTRAINT "CoworkerSwitch_scope_check" CHECK ("scope" IN ('all','tool','coworker','person'));

-- What a person told RIG about a job: exactly what they saw before they sent it.
CREATE TABLE IF NOT EXISTS "CoworkerProblem" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  "userId" text NOT NULL,
  "jobId" text NOT NULL,
  "sent" jsonb NOT NULL,
  "status" text NOT NULL DEFAULT 'new' CHECK ("status" IN ('new','seen','closed')),
  "reply" text CHECK (length("reply") <= 2000),
  "createdAt" timestamptz NOT NULL,
  "answeredAt" timestamptz
);
CREATE INDEX IF NOT EXISTS "CoworkerProblem_open" ON "CoworkerProblem" ("createdAt") WHERE "status" <> 'closed';

-- For one job and some hours, given by an admin of the firm. It ends by its time alone.
CREATE TABLE IF NOT EXISTS "CoworkerRigAccess" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  "jobId" text NOT NULL,
  "byUserId" text NOT NULL,
  "why" text NOT NULL CHECK (length("why") <= 300),
  "at" timestamptz NOT NULL,
  "until" timestamptz NOT NULL,
  "endedAt" timestamptz,
  "looks" integer NOT NULL DEFAULT 0,
  "lastLook" timestamptz,
  CHECK ("until" <= "at" + interval '72 hours')
);
CREATE INDEX IF NOT EXISTS "CoworkerRigAccess_open" ON "CoworkerRigAccess" ("organizationId", "jobId") WHERE "endedAt" IS NULL;

-- Sign of life of each worker.
CREATE TABLE IF NOT EXISTS "CoworkerWorker" (
  "id" text NOT NULL PRIMARY KEY,
  "version" text NOT NULL,
  "startedAt" timestamptz NOT NULL,
  "seenAt" timestamptz NOT NULL,
  "stoppedAt" timestamptz
);
-- How often a part failed, by the hour. The name of the part and the kind of fault, never a message.
CREATE TABLE IF NOT EXISTS "CoworkerFault" (
  "hour" timestamptz NOT NULL,
  "part" text NOT NULL,
  "kind" text NOT NULL,
  "n" integer NOT NULL,
  "lastAt" timestamptz NOT NULL,
  PRIMARY KEY ("hour", "part", "kind")
);
-- Something is wrong now. `organizationId` '*': with Forge itself, so it is told to RIG.
CREATE TABLE IF NOT EXISTS "CoworkerAlert" (
  "id" text NOT NULL PRIMARY KEY,
  "organizationId" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('gate','door','line','worker','yes','money-80','money-100','model')),
  "target" text NOT NULL DEFAULT '',
  "n" integer NOT NULL DEFAULT 0,
  "since" timestamptz NOT NULL,
  -- It has been good again since then. Only after some minutes of that it is over, so nobody hears the same thing ten times.
  "calmSince" timestamptz,
  "toldAt" timestamptz,
  "toldTo" text,
  "overAt" timestamptz,
  "overToldAt" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerAlert_open" ON "CoworkerAlert" ("organizationId", "kind", "target") WHERE "overAt" IS NULL;
-- Who is told. For '*' it is someone of RIG, so the firm of that person stands beside.
CREATE TABLE IF NOT EXISTS "CoworkerAlertTo" (
  "organizationId" text NOT NULL PRIMARY KEY,
  "userOrgId" text NOT NULL,
  "userId" text NOT NULL,
  "byUserId" text NOT NULL,
  "at" timestamptz NOT NULL
);
