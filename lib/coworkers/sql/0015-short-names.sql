-- Files of a job are numbered from 1 (f1, f2 ...). Safe to run again.
ALTER TABLE "CoworkerFile" ADD COLUMN IF NOT EXISTS "no" integer CHECK ("no" >= 1);
UPDATE "CoworkerFile" f SET "no" = n."no" FROM (
  SELECT "organizationId", "id", row_number() OVER (PARTITION BY "organizationId", "jobId" ORDER BY "seq") AS "no" FROM "CoworkerFile" WHERE "jobId" IS NOT NULL
) n WHERE f."organizationId" = n."organizationId" AND f."id" = n."id" AND f."no" IS NULL AND f."jobId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerFile_no" ON "CoworkerFile" ("organizationId", "jobId", "no") WHERE "jobId" IS NOT NULL;
