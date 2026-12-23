-- AI Coworkers: "wait for this person's answer about this, until that day". Safe to run twice.
CREATE TABLE IF NOT EXISTS "CoworkerReplyWait" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  -- The job in which the person asked for it.
  "jobId"          text,
  "name"           text        NOT NULL,
  "address"        text        NOT NULL CHECK ("address" = lower("address")),
  "about"          text        NOT NULL CHECK (length("about") BETWEEN 1 AND 200),
  -- The person's own sentence.
  "quote"          text        NOT NULL,
  "until"          timestamptz,
  "state"          text        NOT NULL CHECK ("state" IN ('waiting','came','over','stopped')),
  -- Only newer emails count.
  "since"          timestamptz NOT NULL,
  "lateAt"         timestamptz,
  -- What they wrote, word for word, and what it seems to say.
  "sentence"       text,
  "hint"           text        CHECK ("hint" IN ('approved','declined','unclear')),
  "cameAt"         timestamptz,
  "mailId"         text,
  -- An email in this name came that Google could not confirm.
  "doubtAt"        timestamptz,
  "createdAt"      timestamptz NOT NULL,
  "changedAt"      timestamptz,
  CHECK ("state" <> 'came' OR ("sentence" IS NOT NULL AND "mailId" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "CoworkerReplyWait_person" ON "CoworkerReplyWait" ("organizationId", "userId", "state");
