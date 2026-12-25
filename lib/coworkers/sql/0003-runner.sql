-- AI Coworkers: running jobs. PROPOSAL for the production session (see 0001). Safe to run twice.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "answer" text;
-- Who is running the job now, and until when. A runner that dies loses the job when this passes.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "leaseBy" text;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "leaseUntil" timestamptz;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "runs" integer NOT NULL DEFAULT 0;
-- For fair turns between firms and people.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "lastRunAt" timestamptz;
CREATE INDEX IF NOT EXISTS "CoworkerJob_open" ON "CoworkerJob" ("status", "leaseUntil") WHERE "status" IN ('queued','working','waiting');
CREATE INDEX IF NOT EXISTS "CoworkerJob_children" ON "CoworkerJob" ("organizationId", "parentJobId") WHERE "parentJobId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "CoworkerJob_firm_turn" ON "CoworkerJob" ("organizationId", "lastRunAt");
CREATE INDEX IF NOT EXISTS "CoworkerJob_person_turn" ON "CoworkerJob" ("organizationId", "userId", "lastRunAt");
