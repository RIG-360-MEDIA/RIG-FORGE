-- AI Coworkers: a note by email when a job waits and the person has not looked, and their answer back into the job. Safe to run twice.
-- off: no notes. short: says only that a coworker waits. whole: also the task and the question.
ALTER TABLE "CoworkerPerson" ADD COLUMN IF NOT EXISTS "mailNotes" text NOT NULL DEFAULT 'off';
ALTER TABLE "CoworkerPerson" DROP CONSTRAINT IF EXISTS "CoworkerPerson_mailNotes_check";
ALTER TABLE "CoworkerPerson" ADD CONSTRAINT "CoworkerPerson_mailNotes_check" CHECK ("mailNotes" IN ('off','short','whole'));
-- Why the notes do not go out, such as "Google is not connected".
ALTER TABLE "CoworkerPerson" ADD COLUMN IF NOT EXISTS "mailNotesWhy" text;

CREATE TABLE IF NOT EXISTS "CoworkerMailNote" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "jobId"          text        NOT NULL,
  -- The unread line under the bell this email stands for. One email for each.
  "bellId"         text        NOT NULL,
  -- Stands in the subject. An answer that carries it belongs to this job.
  "mark"           text        NOT NULL UNIQUE CHECK (length("mark") = 26),
  "state"          text        NOT NULL CHECK ("state" IN ('sending','sent')),
  "at"             timestamptz NOT NULL,
  "sentAt"         timestamptz,
  "mailId"         text,
  UNIQUE ("organizationId", "bellId"),
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "CoworkerMailNote_person" ON "CoworkerMailNote" ("organizationId", "userId", "at");

-- One row for each answer: the database itself refuses the same email twice.
CREATE TABLE IF NOT EXISTS "CoworkerMailAnswer" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "mailId"         text        NOT NULL,
  "jobId"          text        NOT NULL,
  -- held: it carries the mark, but somebody else sent it. Nobody opened it, and it never becomes the person's words.
  "state"          text        NOT NULL CHECK ("state" IN ('taken','refused','held','put-away')),
  "why"            text,
  "from"           text        NOT NULL,
  "mailAt"         timestamptz NOT NULL,
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "userId", "mailId"),
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);
