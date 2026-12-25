-- AI Coworkers: more of what the page needs. PROPOSAL for the production session (see 0001). Safe to run twice.
-- "Stop here" under a job that stopped by itself: the card with "Keep going" goes away until the job ends again.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "endSeenAt" timestamptz;
-- "Just ask": a question beside the job. The engine never reads this table, so the job goes on as if nothing was asked.
CREATE TABLE IF NOT EXISTS "CoworkerAside" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "jobId"          text        NOT NULL,
  "question"       text        NOT NULL,
  "answer"         text,
  "status"         text        NOT NULL DEFAULT 'waiting' CHECK ("status" IN ('waiting','done','failed')),
  -- Answered by the program itself, from the plan and the last step. No model was asked.
  "byCode"         boolean     NOT NULL DEFAULT false,
  "notBefore"      timestamptz,
  "createdAt"      timestamptz NOT NULL,
  "answeredAt"     timestamptz,
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);
-- One at a time for each person, so side questions never crowd out the jobs.
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerAside_one" ON "CoworkerAside" ("organizationId", "userId") WHERE "status" = 'waiting';
CREATE INDEX IF NOT EXISTS "CoworkerAside_job" ON "CoworkerAside" ("organizationId", "jobId", "createdAt");
