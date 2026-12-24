-- Once a week Forge looks round for one person: what is still open and nobody took up. Counted by code. May run twice.
CREATE TABLE IF NOT EXISTS "CoworkerWeekRound" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- Switched off by the person.
  "off"            boolean     NOT NULL DEFAULT false,
  -- The Monday of the week that was looked at last, such as 2027-01-04.
  "week"           text,
  "at"             timestamptz,
  -- What was told in that week.
  "lines"          jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- Everything told so far, by its number, so that nothing is told twice.
  "said"           text[]      NOT NULL DEFAULT '{}',
  PRIMARY KEY ("organizationId", "userId")
);
