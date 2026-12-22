-- What a public page said when a person's coworker last looked at it (T05), so the next look can tell what is new.
CREATE TABLE IF NOT EXISTS "CoworkerPage" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "addressHash"    text        NOT NULL,
  "address"        text        NOT NULL,
  "now"            jsonb       NOT NULL,
  -- The copy before that. Used again when the job that looked last did not finish, so its news is not lost.
  "before"         jsonb,
  "beforeAt"       timestamptz,
  "jobId"          text        NOT NULL,
  "lookedAt"       timestamptz NOT NULL,
  -- Since when the page has been far shorter than its copy. It is often a page that did not load.
  "shortSince"     timestamptz,
  PRIMARY KEY ("organizationId", "userId", "addressHash")
);
CREATE INDEX IF NOT EXISTS "CoworkerPage_old" ON "CoworkerPage" ("lookedAt");
