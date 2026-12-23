-- AI Coworkers: reminders ("when X comes up, tell me Y"), phrases of a note, and what the program found by itself for a
-- message. PROPOSAL (see 0001). Safe to run twice.
-- What somebody would say when this note matters, shown to the person.
ALTER TABLE "CoworkerNote" ADD COLUMN IF NOT EXISTS "phrases" text[] NOT NULL DEFAULT '{}' CHECK (cardinality("phrases") <= 5);
-- Added to what the model reads with this message: reminders, and older talks when the message asks about them. Stored,
-- so a second run reads the same.
ALTER TABLE "CoworkerMessage" ADD COLUMN IF NOT EXISTS "extra" text;

CREATE TABLE IF NOT EXISTS "CoworkerReminder" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- Only in jobs of this project, when set.
  "projectId"      text,
  "phrases"        text[]      NOT NULL CHECK (cardinality("phrases") BETWEEN 1 AND 5),
  "say"            text        NOT NULL CHECK (length("say") BETWEEN 1 AND 500),
  "until"          date,
  -- How many more times. Empty: no end.
  "left"           integer     CHECK ("left" >= 0),
  "status"         text        NOT NULL CHECK ("status" IN ('proposed','on','paused')),
  "fromOutside"    boolean     NOT NULL DEFAULT false,
  "jobId"          text,
  "createdAt"      timestamptz NOT NULL,
  "lastAt"         timestamptz,
  "told"           integer     NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS "CoworkerReminder_of" ON "CoworkerReminder" ("organizationId", "userId", "status");
-- Once in each job, not at every message.
CREATE TABLE IF NOT EXISTS "CoworkerReminderTold" (
  "organizationId" text        NOT NULL,
  "reminderId"     text        NOT NULL REFERENCES "CoworkerReminder" ("id") ON DELETE CASCADE,
  "jobId"          text        NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("reminderId", "jobId")
);
