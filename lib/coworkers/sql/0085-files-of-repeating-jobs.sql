-- Files that belong to a repeating job: a list, a form, a sample. Every run gets a copy of its own, so what one run did
-- with a file stays as it was. They go with the repeating job when it is removed. May run twice.
CREATE TABLE IF NOT EXISTS "CoworkerScheduleFile" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "scheduleId"     text        NOT NULL,
  "name"           text        NOT NULL,
  "type"           text        NOT NULL,
  "size"           integer     NOT NULL,
  "sha256"         text        NOT NULL,
  "bytes"          bytea       NOT NULL,
  "at"             timestamptz NOT NULL,
  FOREIGN KEY ("organizationId","scheduleId") REFERENCES "CoworkerSchedule" ("organizationId","id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerScheduleFile_name" ON "CoworkerScheduleFile" ("organizationId","scheduleId",lower("name"));
-- Set on the copy in a run. Copies in runs long past are emptied: the file itself stands with the repeating job.
ALTER TABLE "CoworkerFile" ADD COLUMN IF NOT EXISTS "scheduleFile" text;
