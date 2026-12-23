-- AI Coworkers: tables taken out of the files of a job: bills of quantities, quotes, lists. The rows stay here and are
-- worked on by code; a coworker sees only the few it asks for. PROPOSAL for the production session (see 0001). Safe to run twice.
CREATE TABLE IF NOT EXISTS "CoworkerTable" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  -- The job the person started, never a helper's.
  "jobId"          text        NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  -- What a coworker calls it: table1, table2 …
  "no"             integer     NOT NULL CHECK ("no" >= 1),
  -- The step that made it, and which one of that step: a repeated step finds its tables and never makes them again.
  "actionId"       text        NOT NULL,
  "part"           integer     NOT NULL CHECK ("part" >= 0),
  "name"           text        NOT NULL,
  -- The file it came from (f1, f2 …). Empty when it was put together from other tables.
  "file"           text        NOT NULL DEFAULT '',
  "columns"        jsonb       NOT NULL CHECK (jsonb_typeof("columns") = 'array'),
  -- Each row: its number in the file, then its cells.
  "rows"           jsonb       NOT NULL CHECK (jsonb_typeof("rows") = 'array'),
  "notes"          text[]      NOT NULL DEFAULT '{}',
  "createdAt"      timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerTable_no" ON "CoworkerTable" ("organizationId", "jobId", "no");
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerTable_step_once" ON "CoworkerTable" ("organizationId", "actionId", "part");
