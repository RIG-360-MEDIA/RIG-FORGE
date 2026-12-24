-- Up to where the words of a person in a talk were read for promises that code alone does not see. May run twice.
CREATE TABLE IF NOT EXISTS "CoworkerPromiseLook" (
  "jobId"          text        NOT NULL PRIMARY KEY REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- Empty: tried, not finished.
  "upTo"           timestamptz,
  "tries"          integer     NOT NULL DEFAULT 0,
  "found"          integer     NOT NULL DEFAULT 0,
  "at"             timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerPromiseLook_of" ON "CoworkerPromiseLook" ("organizationId", "userId");
