-- Cards a coworker or Forge puts before a person: work found on the side, a skill worth keeping, better wording. Nothing on
-- a card happens before the person presses. Safe to run again.
CREATE TABLE IF NOT EXISTS "CoworkerOffer" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "kind"           text        NOT NULL CHECK ("kind" IN ('work','goal-met','skill','skill-change','skill-keep','skill-unused','wording','book','repeat','own-word')),
  -- Where it comes from. The thing itself, not its title: the same mail in other words is still the same mail.
  "jobId"          text,
  "scheduleId"     text,
  "source"         text        NOT NULL,
  -- From the record, never from the model: what was read and when.
  "sourceLine"     text,
  "coworkerId"     text,
  "title"          text        NOT NULL,
  "why"            text        NOT NULL,
  "body"           jsonb       NOT NULL,
  "fromOutside"    boolean     NOT NULL DEFAULT false,
  "label"          smallint    NOT NULL DEFAULT 0,
  "status"         text        NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','yes','no','gone')),
  "words"          text,
  "createdAt"      timestamptz NOT NULL,
  "endedAt"        timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerOffer_once" ON "CoworkerOffer" ("organizationId","userId","kind","source") WHERE "status" = 'open';
CREATE INDEX IF NOT EXISTS "CoworkerOffer_person" ON "CoworkerOffer" ("organizationId","userId","kind","createdAt");
CREATE INDEX IF NOT EXISTS "CoworkerOffer_job" ON "CoworkerOffer" ("organizationId","jobId");

-- Kinds of cards that went quiet for a person because nobody took them, with the reason. The person can turn them on again.
CREATE TABLE IF NOT EXISTS "CoworkerOfferKind" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "kind"           text        NOT NULL,
  "offWhy"         text,
  "offAt"          timestamptz,
  -- Answers before this do not count any more.
  "freshFrom"      timestamptz,
  PRIMARY KEY ("organizationId","userId","kind")
);

-- The line "Do this again by itself?" stood under this job: once for each person, coworker and kind of work.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "repeatShownAt" timestamptz;
CREATE INDEX IF NOT EXISTS "CoworkerJob_repeat_shown" ON "CoworkerJob" ("organizationId","userId","coworkerId","repeatShownAt") WHERE "repeatShownAt" IS NOT NULL;
