-- Limits for the money models cost, asking for more, and one note when most of it is used (M07). Safe to run twice.

ALTER TABLE "CoworkerBudget" ADD COLUMN IF NOT EXISTS "setBy" text;
ALTER TABLE "CoworkerBudget" ADD COLUMN IF NOT EXISTS "setAt" timestamptz;

-- Why a job stands still: whose limit, or what its model may not read. The page shows the right way on from it.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "stands" jsonb;

-- A job stands still because a limit is reached, and its person asks an admin for more.
CREATE TABLE IF NOT EXISTS "CoworkerMoneyAsk" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "jobId"          text        NOT NULL,
  "userId"         text        NOT NULL,
  "scope"          text        NOT NULL CHECK ("scope" IN ('job','user','firm')),
  "words"          text        NOT NULL DEFAULT '' CHECK (length("words") <= 500),
  "state"          text        NOT NULL DEFAULT 'asked' CHECK ("state" IN ('asked','raised','refused','over')),
  "at"             timestamptz NOT NULL,
  "answeredBy"     text,
  "answeredAt"     timestamptz,
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerMoneyAsk_open" ON "CoworkerMoneyAsk" ("organizationId", "jobId") WHERE "state" = 'asked';

-- Each limit is spoken of once in its time. A raised limit counts as a new one.
CREATE TABLE IF NOT EXISTS "CoworkerMoneyNote" (
  "organizationId" text        NOT NULL,
  "scope"          text        NOT NULL,
  "target"         text        NOT NULL,
  "period"         text        NOT NULL,
  "limitMicros"    bigint      NOT NULL,
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "scope", "target", "period", "limitMicros")
);
