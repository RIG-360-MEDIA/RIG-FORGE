-- What happened inside Forge and was given to a standing job: each thing once. Safe to run again.
CREATE TABLE IF NOT EXISTS "CoworkerHappened" (
  "organizationId" text        NOT NULL,
  "scheduleId"     text        NOT NULL,
  -- What it was: 'file:…', 'proposal:…:ACCEPTED', 'ticket:…', 'comment:…'.
  "key"            text        NOT NULL,
  -- The run it was given to. When that run broke, it is given again, three times at most.
  "jobId"          text        NOT NULL,
  "tries"          smallint    NOT NULL DEFAULT 1,
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("organizationId","scheduleId","key"),
  FOREIGN KEY ("organizationId","scheduleId") REFERENCES "CoworkerSchedule" ("organizationId","id") ON DELETE CASCADE
);
