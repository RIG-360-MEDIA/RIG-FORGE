-- AI Coworkers: models, spending and model calls. PROPOSAL for the production session (see 0001). Safe to run twice.
-- Money is kept in whole micro-rupees (1 rupee = 1,000,000), so nothing is lost to rounding.

-- The model list is data, not code. organizationId '*' is RIG's list for every firm.
CREATE TABLE IF NOT EXISTS "CoworkerModel" (
  "organizationId" text    NOT NULL,
  "id"             text    NOT NULL,
  "name"           text    NOT NULL,
  -- The service's own name for the model, its address, and which stored key to use (a name, never the key).
  "remoteModel"    text    NOT NULL,
  "address"        text    NOT NULL,
  "keyRef"         text,
  "isPrivate"      boolean NOT NULL DEFAULT false,
  "workAllowed"    boolean NOT NULL DEFAULT false,
  "paidNoTraining" boolean NOT NULL DEFAULT false,
  "seesPictures"   boolean NOT NULL DEFAULT false,
  "contextTokens"  integer NOT NULL CHECK ("contextTokens" BETWEEN 1000 AND 10000000),
  "maxOutput"      integer NOT NULL CHECK ("maxOutput" BETWEEN 1 AND 1000000),
  "inMicros"       bigint  NOT NULL CHECK ("inMicros" >= 0),   -- per 1,000 tokens read
  "outMicros"      bigint  NOT NULL CHECK ("outMicros" >= 0),  -- per 1,000 tokens written
  -- What it passed the set jobs for (M04): 'chat','tools','browser','desktop','hindi'.
  "marks"          text[]  NOT NULL DEFAULT '{}',
  "backupId"       text,
  "enabled"        boolean NOT NULL DEFAULT false,
  PRIMARY KEY ("organizationId", "id"),
  -- Only RIG can call a model private (M06).
  CHECK (NOT "isPrivate" OR "organizationId" = '*'),
  CHECK ("isPrivate" OR "address" LIKE 'https://%')
);

-- The person's choice for a job (M01). The engine cannot set it.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "modelId" text;

CREATE TABLE IF NOT EXISTS "CoworkerBudget" (
  "organizationId" text   NOT NULL,
  "scope"          text   NOT NULL CHECK ("scope" IN ('job','user','firm')),
  -- A job or person, or '*' for "each job" / "each person" / the firm itself.
  "target"         text   NOT NULL DEFAULT '*',
  "limitMicros"    bigint NOT NULL CHECK ("limitMicros" >= 0),
  PRIMARY KEY ("organizationId", "scope", "target")
);

CREATE TABLE IF NOT EXISTS "CoworkerModelCall" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "jobId"          text        NOT NULL,
  "userId"         text        NOT NULL,
  "requestKey"     text        NOT NULL,
  "requestHash"    text        NOT NULL,
  "modelId"        text        NOT NULL,
  "status"         text        NOT NULL CHECK ("status" IN ('running','done','failed')),
  "reservedMicros" bigint      NOT NULL CHECK ("reservedMicros" >= 0),
  -- While running, and after a failure with unknown cost, the full reserved amount counts as spent.
  "costMicros"     bigint      CHECK ("costMicros" >= 0),
  "tokensIn"       integer,
  "tokensOut"      integer,
  "answer"         jsonb,
  "reason"         text,
  "createdAt"      timestamptz NOT NULL,
  "finishedAt"     timestamptz,
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE,
  UNIQUE ("organizationId", "jobId", "requestKey", "modelId")
);
CREATE INDEX IF NOT EXISTS "CoworkerModelCall_spend" ON "CoworkerModelCall" ("organizationId", "createdAt");
