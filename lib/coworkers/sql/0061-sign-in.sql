-- AI Coworkers: signing in to a tool server that wants it (the open MCP standard, OAuth 2.1). PROPOSAL for the production
-- session (see 0001). Safe to run twice. One sign-in per connection, made by an admin, used by the whole firm, like a key.
-- The key it gives (access token) is kept locked in "CoworkerPlugin"."secret". Everything secret here is locked the same way.
CREATE TABLE IF NOT EXISTS "CoworkerSignIn" (
  "id"             text        NOT NULL PRIMARY KEY,
  "no"             bigserial   NOT NULL,
  "organizationId" text        NOT NULL,
  -- Not tied to the plugin's row: when that is removed, the service must still be told that the sign-in is over.
  "pluginId"       text        NOT NULL,
  "userId"         text        NOT NULL,
  -- asked: the worker makes it ready. open: the admin has the address. back: they came back, the worker fetches the key.
  -- in: signed in. ending: the service must be told. over: nothing left, or it did not work ("why").
  "status"         text        NOT NULL DEFAULT 'asked' CHECK ("status" IN ('asked','open','back','in','ending','over')),
  "why"            text,
  "said"           text,
  "redirectUri"    text        NOT NULL,
  -- The tool server this is for, and the sign-in server it named, exactly as they were when it began.
  "resource"       text,
  "issuer"         text,
  "server"         jsonb,
  "clientId"       text,
  "clientSecret"   text,
  "clientAuth"     text,
  "scope"          text,
  -- Rights the service asked for later, for the next sign-in.
  "wants"          text,
  "address"        text,
  "stateHash"      text,
  "verifier"       text,
  "code"           text,
  "refresh"        text,
  -- Only while "ending": the key that must be given back.
  "access"         text,
  "keyEndsAt"      timestamptz,
  "tries"          integer     NOT NULL DEFAULT 0,
  "busyUntil"      timestamptz,
  "createdAt"      timestamptz NOT NULL,
  "changedAt"      timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerSignIn_under_way" ON "CoworkerSignIn" ("organizationId", "pluginId") WHERE "status" IN ('asked','open','back');
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerSignIn_in" ON "CoworkerSignIn" ("organizationId", "pluginId") WHERE "status" = 'in';
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerSignIn_state" ON "CoworkerSignIn" ("stateHash") WHERE "stateHash" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "CoworkerSignIn_to_do" ON "CoworkerSignIn" ("changedAt") WHERE "status" IN ('asked','back','ending');

-- Under which number a sign-in server knows Forge. It belongs to that one server and is never shown to another.
CREATE TABLE IF NOT EXISTS "CoworkerSignInClient" (
  "organizationId" text        NOT NULL,
  "pluginId"       text        NOT NULL,
  "issuer"         text        NOT NULL,
  "redirectUri"    text        NOT NULL,
  "clientId"       text        NOT NULL,
  "clientSecret"   text,
  "clientAuth"     text,
  -- admin: typed in by an admin. asked: the server gave it when Forge asked for one.
  "from"           text        NOT NULL CHECK ("from" IN ('admin','asked')),
  "createdAt"      timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "pluginId", "issuer", "redirectUri")
);

-- A tool asked the person to open an address. What the person said to that; a coworker can never say it for them.
CREATE TABLE IF NOT EXISTS "CoworkerOpened" (
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "actionId"       text        NOT NULL,
  "key"            text        NOT NULL,
  "said"           text        NOT NULL CHECK ("said" IN ('opened','no')),
  "at"             timestamptz NOT NULL,
  PRIMARY KEY ("organizationId", "actionId", "key")
);
