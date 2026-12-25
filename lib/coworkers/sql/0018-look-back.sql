-- AI Coworkers: an action whose answer got lost is looked up again. PROPOSAL (see 0001). Safe to run twice.
-- "told": the coworker was already told "not sure", so its talk must read the same on a second run; the news comes as a message.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "told" boolean NOT NULL DEFAULT false;
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "looks" smallint NOT NULL DEFAULT 0;
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "lookAt" timestamptz;
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "clearedAt" timestamptz;
CREATE INDEX IF NOT EXISTS "CoworkerAction_lookAt_idx" ON "CoworkerAction" ("lookAt") WHERE "lookAt" IS NOT NULL;
-- 'news': Forge itself tells the coworker something it found out later: {"step","state"}.
ALTER TABLE "CoworkerMessage" ADD COLUMN IF NOT EXISTS "news" jsonb;
ALTER TABLE "CoworkerMessage" DROP CONSTRAINT IF EXISTS "CoworkerMessage_role_check";
ALTER TABLE "CoworkerMessage" ADD CONSTRAINT "CoworkerMessage_role_check" CHECK ("role" IN ('person','coworker','note','asks','news'));
