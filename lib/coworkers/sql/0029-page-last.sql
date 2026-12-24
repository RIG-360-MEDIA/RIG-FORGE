-- AI Coworkers: the last parts of the page. PROPOSAL for the production session (see 0001). Safe to run twice.
-- Every text and tool list a coworker someone made has had. A change can be taken back, and a job keeps the one it began with.
ALTER TABLE "CoworkerMate" ADD COLUMN IF NOT EXISTS "version" integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS "CoworkerMateVersion" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "mateId"         text        NOT NULL REFERENCES "CoworkerMate" ("id") ON DELETE CASCADE,
  "no"             integer     NOT NULL CHECK ("no" > 0),
  "name"           text        NOT NULL,
  "does"           text        NOT NULL,
  "instructions"   text        NOT NULL,
  "tools"          text[]      NOT NULL,
  "createdAt"      timestamptz NOT NULL,
  PRIMARY KEY ("mateId", "no")
);
-- Those made before this file: what they are now is kept as well.
INSERT INTO "CoworkerMateVersion" ("organizationId","userId","mateId","no","name","does","instructions","tools","createdAt")
  SELECT m."organizationId", m."userId", m."id", m."version", m."name", m."does", m."instructions", m."tools", m."changedAt" FROM "CoworkerMate" m ON CONFLICT DO NOTHING;
-- Fixed at the first run of the job, like what is remembered.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "mateVersion" integer;
CREATE INDEX IF NOT EXISTS "CoworkerJob_mateVersion" ON "CoworkerJob" ("organizationId", "coworkerId", "mateVersion") WHERE "mateVersion" IS NOT NULL;

-- What filled the model's memory at this call: rules, tools, what is remembered, the talk, results. Counts only, never text.
ALTER TABLE "CoworkerModelCall" ADD COLUMN IF NOT EXISTS "fill" jsonb;

-- Thumbs up or down under an answer. `counts` is false when the answer said something that was not so, or something ran
-- after a no: such a mark says nothing about how good the coworker is.
CREATE TABLE IF NOT EXISTS "CoworkerMark" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "jobId"          text        NOT NULL,
  "messageId"      text        NOT NULL REFERENCES "CoworkerMessage" ("id") ON DELETE CASCADE,
  "coworkerId"     text        NOT NULL,
  "good"           boolean     NOT NULL,
  "why"            text        CHECK ("why" IN ('wrong','not-all','not-asked','unclear','slow')),
  "words"          text        CHECK (length("words") <= 500),
  "counts"         boolean     NOT NULL,
  "createdAt"      timestamptz NOT NULL,
  "changedAt"      timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "userId", "messageId"),
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "CoworkerMark_time" ON "CoworkerMark" ("organizationId", "createdAt");

-- The three steps of the first visit were put away.
ALTER TABLE "CoworkerPerson" ADD COLUMN IF NOT EXISTS "welcomedAt" timestamptz;
