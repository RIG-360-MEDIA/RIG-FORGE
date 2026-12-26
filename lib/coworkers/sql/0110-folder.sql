-- The lasting folder of a person's coworkers: files that stay from job to job, as on a computer of their own. Seen by this
-- person and their coworkers only. A file of a project is seen in jobs of that project only. Safe to run twice.
-- Undo: DROP TABLE "CoworkerFolderFile";
CREATE TABLE IF NOT EXISTS "CoworkerFolderFile" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL CHECK ("organizationId" <> ''),
  "userId"         text        NOT NULL CHECK ("userId" <> ''),
  "projectId"      text,
  "name"           text        NOT NULL,
  "type"           text        NOT NULL,
  "size"           integer     NOT NULL,
  "sha256"         text        NOT NULL,
  "bytes"          bytea       NOT NULL,
  "by"             text        NOT NULL CHECK ("by" IN ('person','coworker')),
  -- The step that put it there: the same step run again after a crash finds what it did.
  "stepId"         text,
  "at"             timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerFolderFile_name" ON "CoworkerFolderFile" ("organizationId","userId",COALESCE("projectId",''),lower("name"));
