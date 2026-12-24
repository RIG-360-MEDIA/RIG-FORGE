-- Reminders for a list of dates, and a watch over everything that goes on by itself. Safe to run again.
CREATE TABLE IF NOT EXISTS "CoworkerReminder" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "title"          text        NOT NULL,
  -- Text that lies ready for that day. It is only shown; nothing sends it.
  "draft"          text,
  -- The talk it came from. Empty: the person made it on the page.
  "jobId"          text,
  -- "Wait for the approval of drawing 12 from Ravi": who and what, both word for word from what was said.
  "waitPerson"     text,
  "waitSubject"    text,
  "label"          smallint    NOT NULL DEFAULT 0,
  "fromOutside"    boolean     NOT NULL DEFAULT false,
  "createdAt"      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerReminder_person" ON "CoworkerReminder" ("organizationId","userId","createdAt");
CREATE TABLE IF NOT EXISTS "CoworkerReminderDate" (
  "id"             text        NOT NULL PRIMARY KEY,
  "reminderId"     text        NOT NULL REFERENCES "CoworkerReminder" ("id") ON DELETE CASCADE,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "what"           text        NOT NULL,
  -- Indian day and time: '2027-01-12', '10:00'.
  "on"             text        NOT NULL,
  "time"           text        NOT NULL,
  "daysBefore"     smallint,
  -- The words that name this day, as they were said or as they stand in the paper.
  "quote"          text,
  "state"          text        NOT NULL DEFAULT 'open' CHECK ("state" IN ('open','told','done','dropped')),
  "movedFrom"      text,
  -- When the bell rings next. Empty: not any more.
  "ringAt"         timestamptz,
  "rungAt"         timestamptz
);
CREATE INDEX IF NOT EXISTS "CoworkerReminderDate_due" ON "CoworkerReminderDate" ("ringAt") WHERE "ringAt" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "CoworkerReminderDate_list" ON "CoworkerReminderDate" ("reminderId");

-- Each worker program says that it is there. The web app can so see when none is.
CREATE TABLE IF NOT EXISTS "CoworkerAlive" (
  "worker"         text        NOT NULL PRIMARY KEY,
  "at"             timestamptz NOT NULL
);
-- What the watch found and told: each thing once, until it is over.
CREATE TABLE IF NOT EXISTS "CoworkerFinding" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "kind"           text        NOT NULL,
  -- The job or repeating job it is about.
  "about"          text        NOT NULL,
  "foundAt"        timestamptz NOT NULL,
  "toldAt"         timestamptz,
  "overAt"         timestamptz,
  PRIMARY KEY ("organizationId","userId","kind","about")
);

-- What failed in the last week, for the admins.
CREATE INDEX IF NOT EXISTS "CoworkerAction_failed" ON "CoworkerAction" ("createdAt") WHERE "status" IN ('failed','unsure');
