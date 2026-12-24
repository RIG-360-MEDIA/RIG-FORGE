-- Every page a job read, word for word as it was then (F21). A quote is checked against this copy, never against what a
-- model says the page said. Kept 90 days, and gone at once with its job. Safe to run twice.
CREATE TABLE IF NOT EXISTS "CoworkerKeptPage" (
  "organizationId" text        NOT NULL,
  -- The job the person started, also when a helper read the page.
  "jobId"          text        NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "userId"         text        NOT NULL,
  -- P1, P2 … in this job.
  "no"             integer     NOT NULL,
  -- The address that was asked for, and the one it ended at.
  "asked"          text        NOT NULL,
  "address"        text        NOT NULL,
  "askedHash"      text        NOT NULL,
  "addressHash"    text        NOT NULL,
  "textHash"       text        NOT NULL,
  "title"          text        NOT NULL,
  "text"           text        NOT NULL,
  "links"          jsonb       NOT NULL DEFAULT '[]',
  "notes"          text[]      NOT NULL DEFAULT '{}',
  "readAt"         timestamptz NOT NULL,
  -- It opened then and does not open any more.
  "goneAt"         timestamptz,
  PRIMARY KEY ("organizationId", "jobId", "no")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerKeptPage_once" ON "CoworkerKeptPage" ("organizationId", "jobId", "askedHash", "textHash");
CREATE INDEX IF NOT EXISTS "CoworkerKeptPage_old" ON "CoworkerKeptPage" ("readAt");
