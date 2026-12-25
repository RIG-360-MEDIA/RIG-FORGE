-- AI Coworkers: a card for each job that ended, made by code from what was stored: what was asked, made, sent, agreed,
-- refused, failed and left undone. PROPOSAL (see 0001). Safe to run twice.
CREATE TABLE IF NOT EXISTS "CoworkerJobCard" (
  "jobId"          text        NOT NULL PRIMARY KEY REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "projectId"      text,
  "coworkerId"     text        NOT NULL,
  "card"           jsonb       NOT NULL,
  "sound"          text,
  "label"          smallint    NOT NULL,
  "fromOutside"    boolean     NOT NULL,
  "endedAt"        timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerJobCard_of" ON "CoworkerJobCard" ("organizationId", "userId", "endedAt" DESC);
