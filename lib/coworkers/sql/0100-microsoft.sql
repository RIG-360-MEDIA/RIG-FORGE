-- Microsoft 365: one sign-in for each person inside their firm, and the switch of the firm. Safe to run twice.
-- Undo: drop both tables. Everybody is signed out then; at Microsoft nothing changes.

-- Off until an admin turns it on. No row: off.
CREATE TABLE IF NOT EXISTS "CoworkerMicrosoftFirm" (
  "organizationId" text        NOT NULL PRIMARY KEY CHECK ("organizationId" <> ''),
  "on"             boolean     NOT NULL DEFAULT false,
  "byUserId"       text        NOT NULL,
  "changedAt"      timestamptz NOT NULL
);

-- The keys are locked with the firm's own key and bound to this person. "ask…": a sign-in that is under way; the one before it goes on until the new one is good.
CREATE TABLE IF NOT EXISTS "CoworkerMicrosoft" (
  "organizationId" text        NOT NULL CHECK ("organizationId" <> ''),
  "userId"         text        NOT NULL CHECK ("userId" <> ''),
  "account"        text,
  "parts"          text[]      NOT NULL DEFAULT '{}' CHECK ("parts" <@ ARRAY['files','mail','calendar']),
  "granted"        text[]      NOT NULL DEFAULT '{}' CHECK ("granted" <@ ARRAY['files','mail','calendar']),
  "refresh"        text        CHECK ("refresh" LIKE 'v1:%'),
  "access"         text        CHECK ("access" LIKE 'v1:%'),
  "accessEndsAt"   timestamptz,
  "busyUntil"      timestamptz,
  "why"            text,
  -- Since when the account and its parts are as they are. A yes given before that does not count for them.
  "since"          timestamptz NOT NULL,
  "ask"            text        CHECK ("ask" IN ('open','back')),
  "askParts"       text[],
  "askState"       text        UNIQUE,
  "askVerifier"    text        CHECK ("askVerifier" LIKE 'v1:%'),
  "askCode"        text        CHECK ("askCode" LIKE 'v1:%'),
  "askReturn"      text,
  "askedAt"        timestamptz,
  "askTries"       integer     NOT NULL DEFAULT 0,
  "askBusyUntil"   timestamptz,
  "createdAt"      timestamptz NOT NULL,
  "changedAt"      timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "userId")
);
CREATE INDEX IF NOT EXISTS "CoworkerMicrosoft_ask" ON "CoworkerMicrosoft" ("askedAt") WHERE "ask" IS NOT NULL;
