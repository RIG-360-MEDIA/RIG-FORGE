-- The connection to Autodesk (project files in Autodesk Construction Cloud): one sign-in per person inside their firm, and
-- the firm's switch. Keys are only ever stored locked. Safe to run twice.
-- Undo: DROP TABLE "CoworkerAutodeskSignIn", "CoworkerAutodeskFirm";
CREATE TABLE IF NOT EXISTS "CoworkerAutodeskFirm" (
  "organizationId" text        NOT NULL PRIMARY KEY CHECK ("organizationId" <> ''),
  "on"             boolean     NOT NULL DEFAULT false,
  "byUserId"       text        NOT NULL CHECK ("byUserId" <> ''),
  "changedAt"      timestamptz NOT NULL
);

-- open: the person is at Autodesk. back: they came back, the worker fetches the key. in: signed in. ending: over for everyone
-- here, Autodesk is still to be told. over: it failed or ended; "why" says so to the person.
CREATE TABLE IF NOT EXISTS "CoworkerAutodeskSignIn" (
  "id"             text        NOT NULL PRIMARY KEY,
  "no"             bigserial   NOT NULL,
  "organizationId" text        NOT NULL CHECK ("organizationId" <> ''),
  "userId"         text        NOT NULL CHECK ("userId" <> ''),
  "status"         text        NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','back','in','ending','over')),
  "why"            text,
  "said"           text        CHECK (length("said") <= 300),
  "comments"       boolean     NOT NULL DEFAULT false,
  -- The address of the Autodesk account, as Autodesk says it. Kept only while the person is connected.
  "account"        text        CHECK (length("account") <= 200),
  "redirectUri"    text        NOT NULL,
  "stateHash"      text        UNIQUE,
  "verifier"       text        CHECK ("verifier" LIKE 'v1:%'),
  "code"           text        CHECK ("code" LIKE 'v1:%'),
  "access"         text        CHECK ("access" LIKE 'v1:%'),
  "refresh"        text        CHECK ("refresh" LIKE 'v1:%'),
  "keyEndsAt"      timestamptz,
  "turn"           integer     NOT NULL DEFAULT 0,
  "tries"          integer     NOT NULL DEFAULT 0,
  "busyUntil"      timestamptz,
  "createdAt"      timestamptz NOT NULL,
  "changedAt"      timestamptz NOT NULL,
  CHECK ("status" IN ('in','ending') OR ("access" IS NULL AND "refresh" IS NULL)),
  CHECK ("status" = 'in' OR "account" IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerAutodeskSignIn_one" ON "CoworkerAutodeskSignIn" ("organizationId","userId") WHERE "status" = 'in';
CREATE INDEX IF NOT EXISTS "CoworkerAutodeskSignIn_todo" ON "CoworkerAutodeskSignIn" ("changedAt") WHERE "status" IN ('back','ending');
