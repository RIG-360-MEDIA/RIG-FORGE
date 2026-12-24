-- "Wake this talk when a file, an answer or an email comes". The same rows as "look again on Thursday": here "at" is the
-- last moment it waits. A row with "on" is looked at every half minute with plain SQL. May run twice.
ALTER TABLE "CoworkerAgain" ADD COLUMN IF NOT EXISTS "on" text CHECK ("on" IN ('new-file','proposal-reply','question','mail'));
ALTER TABLE "CoworkerAgain" ADD COLUMN IF NOT EXISTS "projectId" text;
ALTER TABLE "CoworkerAgain" ADD COLUMN IF NOT EXISTS "waitId" text REFERENCES "CoworkerReplyWait" ("id") ON DELETE CASCADE;
-- True: "why" is what the person wrote, so it is a task. Else it is the coworker's own note.
ALTER TABLE "CoworkerAgain" ADD COLUMN IF NOT EXISTS "byPerson" boolean NOT NULL DEFAULT false;
ALTER TABLE "CoworkerAgain" ADD COLUMN IF NOT EXISTS "lookedAt" timestamptz;
-- Set when an older copy of the database was put back: only what comes after it counts.
ALTER TABLE "CoworkerAgain" ADD COLUMN IF NOT EXISTS "freshFrom" timestamptz;
CREATE INDEX IF NOT EXISTS "CoworkerAgain_waits" ON "CoworkerAgain" ("lookedAt" NULLS FIRST, "id") WHERE "status" = 'open' AND "on" IS NOT NULL;
