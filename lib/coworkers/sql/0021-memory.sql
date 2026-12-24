-- AI Coworkers: memory that is chosen, dated and can be found however it is spelled. PROPOSAL (see 0001). Safe to run twice.
-- How the words of the note sound, made by code (memory-sound.ts), so "chhat", "chat" and the Hindi spelling find each other.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "sound" text;
-- The person's own words that prove it.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "quote" text CHECK (length("quote") <= 600);
-- person: typed on the page. coworker: written down during a job. learned: found in what the person typed, after a talk.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "writtenBy" text CHECK ("writtenBy" IN ('person','coworker','learned'));
UPDATE "CoworkerNote" SET "writtenBy" = CASE WHEN "jobId" IS NULL THEN 'person' ELSE 'coworker' END WHERE "writtenBy" IS NULL;
-- personal: never handed to work that goes to people outside the firm.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "area" text NOT NULL DEFAULT 'work' CHECK ("area" IN ('work','contact','personal'));
-- A rule: given to every job, not only when it fits.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "always" boolean NOT NULL DEFAULT false;
-- When it was said, and from when to when it was true. An ended note has "status" old, "trueUntil" and "endedBy", and is kept.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "saidAt" timestamptz;
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "trueFrom" date;
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "trueUntil" date;
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "endedBy" text;
-- How often it was handed to a job, when last, and how often the person said it was wrong.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "used" integer NOT NULL DEFAULT 0;
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "usedAt" timestamptz;
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "wrong" integer NOT NULL DEFAULT 0;

-- Which job was given which note. Forgetting follows it, and the page shows it.
CREATE TABLE IF NOT EXISTS "CoworkerNoteUse" (
  "organizationId" text        NOT NULL,
  "jobId"          text        NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "noteId"         text        NOT NULL,
  -- start: handed over when the job began. search: the coworker looked it up.
  "place"          text        NOT NULL CHECK ("place" IN ('start','search')),
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("jobId", "noteId", "place")
);
CREATE INDEX IF NOT EXISTS "CoworkerNoteUse_note" ON "CoworkerNoteUse" ("organizationId", "noteId");
