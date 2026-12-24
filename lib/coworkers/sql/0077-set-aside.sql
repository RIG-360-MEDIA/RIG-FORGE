-- A yes card that was set aside: the work goes on beside it. What the coworker was told about it then stays so in its talk;
-- how it ended comes as a message, once.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "asideAt" timestamptz;
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "asideTold" timestamptz;
CREATE INDEX IF NOT EXISTS "CoworkerAction_aside" ON "CoworkerAction" ("organizationId","jobId") WHERE "asideAt" IS NOT NULL AND "asideTold" IS NULL;
