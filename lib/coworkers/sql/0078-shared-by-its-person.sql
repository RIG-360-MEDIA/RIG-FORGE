-- A note for a project or the firm that a coworker wrote down waits with its person first. Only when they pass it on does
-- whoever decides see it. May run twice.
-- Undo: ALTER TABLE "CoworkerNote" DROP COLUMN "passedOn";
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "passedOn" boolean NOT NULL DEFAULT false;
