/**
 * The tables of the page part as its own SQL makes them (0027 to 0029), so that forgetting in them is proven before the
 * two parts meet. When those files are in lib/coworkers/sql, this one can go: they do nothing twice.
 */
export const PAGE_TABLES: readonly string[] = [
  `ALTER TABLE "CoworkerPerson" ADD COLUMN IF NOT EXISTS "notices" text NOT NULL DEFAULT 'all'`,
  `ALTER TABLE "CoworkerFile" ADD COLUMN IF NOT EXISTS "wantText" timestamptz`,
  `ALTER TABLE "CoworkerFile" ADD COLUMN IF NOT EXISTS "whyNoText" text`,
  `ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "endSeenAt" timestamptz`,
  `CREATE TABLE IF NOT EXISTS "CoworkerAside" (  "id" text NOT NULL PRIMARY KEY,  "organizationId" text NOT NULL,  "userId" text NOT NULL,  "jobId" text NOT NULL,  "question" text NOT NULL,  "answer" text,  "status" text NOT NULL DEFAULT 'waiting' CHECK ("status" IN ('waiting','done','failed')),  "byCode" boolean NOT NULL DEFAULT false,  "notBefore" timestamptz,  "createdAt" timestamptz NOT NULL,  "answeredAt" timestamptz,  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE )`,
  `ALTER TABLE "CoworkerMate" ADD COLUMN IF NOT EXISTS "version" integer NOT NULL DEFAULT 1`,
  `CREATE TABLE IF NOT EXISTS "CoworkerMateVersion" (  "organizationId" text NOT NULL,  "userId" text NOT NULL,  "mateId" text NOT NULL REFERENCES "CoworkerMate" ("id") ON DELETE CASCADE,  "no" integer NOT NULL CHECK ("no" > 0),  "name" text NOT NULL,  "does" text NOT NULL,  "instructions" text NOT NULL,  "tools" text[] NOT NULL,  "createdAt" timestamptz NOT NULL,  PRIMARY KEY ("mateId", "no") )`,
  `ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "mateVersion" integer`,
  `ALTER TABLE "CoworkerModelCall" ADD COLUMN IF NOT EXISTS "fill" jsonb`,
  `CREATE TABLE IF NOT EXISTS "CoworkerMark" (  "organizationId" text NOT NULL,  "userId" text NOT NULL,  "jobId" text NOT NULL,  "messageId" text NOT NULL REFERENCES "CoworkerMessage" ("id") ON DELETE CASCADE,  "coworkerId" text NOT NULL,  "good" boolean NOT NULL,  "why" text CHECK ("why" IN ('wrong','not-all','not-asked','unclear','slow')),  "words" text CHECK (length("words") <= 500),  "counts" boolean NOT NULL,  "createdAt" timestamptz NOT NULL,  "changedAt" timestamptz NOT NULL,  PRIMARY KEY ("organizationId", "userId", "messageId"),  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE )`,
  `ALTER TABLE "CoworkerPerson" ADD COLUMN IF NOT EXISTS "welcomedAt" timestamptz`,
]
