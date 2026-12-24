-- What a new rule would have done, while it only watches. No words of a job: the rule, the step, and what it would have
-- done with it. What the person did later stands with the step itself.
CREATE TABLE IF NOT EXISTS "CoworkerWouldHave" (
  "organizationId" text        NOT NULL,
  "jobId"          text        NOT NULL,
  -- The step it is about: the id of an action, or a key of the rule's own when there is no action.
  "step"           text        NOT NULL CHECK (length("step") BETWEEN 1 AND 200),
  "rule"           text        NOT NULL CHECK (length("rule") BETWEEN 1 AND 40),
  "would"          text        NOT NULL CHECK ("would" IN ('refuse','ask','stop','shorten','tell')),
  "createdAt"      timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "rule", "jobId", "step"),
  FOREIGN KEY ("organizationId", "jobId") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "CoworkerWouldHave_when" ON "CoworkerWouldHave" ("organizationId", "createdAt");
