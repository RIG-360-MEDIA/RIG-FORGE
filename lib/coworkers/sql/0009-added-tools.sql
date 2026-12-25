-- Tools an admin adds (T35), and coworkers people make themselves (W12).

CREATE TABLE IF NOT EXISTS "CoworkerPlugin" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  -- mcp: a tool server. service: a web service described by the admin. social: a social media account.
  "kind"           text        NOT NULL CHECK ("kind" IN ('mcp','service','social')),
  "name"           text        NOT NULL CHECK (length("name") BETWEEN 1 AND 60),
  "address"        text        NOT NULL,
  -- Locked with Forge's own key. Never sent back to any page.
  "secret"         text        CHECK ("secret" IS NULL OR "secret" LIKE 'v1:%'),
  "secretHeader"   text        NOT NULL DEFAULT 'authorization',
  "settings"       jsonb       NOT NULL DEFAULT '{}',
  -- What the admin accepted, word for word, with the risk they gave each action.
  "actions"        jsonb       NOT NULL DEFAULT '[]',
  -- What the server says now, waiting for the admin.
  "seen"           jsonb,
  -- checking: the worker looks at it. review: an admin decides. changed: it is not what was accepted, so it is not used.
  "status"         text        NOT NULL CHECK ("status" IN ('checking','review','on','off','changed')),
  "statusReason"   text,
  "version"        integer     NOT NULL DEFAULT 0,
  "older"          jsonb       NOT NULL DEFAULT '[]',
  "createdBy"      text        NOT NULL,
  "createdAt"      timestamptz NOT NULL,
  "changedAt"      timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerPlugin_name" ON "CoworkerPlugin" ("organizationId", lower("name"));

CREATE TABLE IF NOT EXISTS "CoworkerMate" (
  "id"             text        NOT NULL PRIMARY KEY CHECK ("id" LIKE 'own-%'),
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "name"           text        NOT NULL CHECK (length("name") BETWEEN 1 AND 40),
  "does"           text        NOT NULL CHECK (length("does") BETWEEN 1 AND 160),
  "instructions"   text        NOT NULL CHECK (length("instructions") BETWEEN 1 AND 6000),
  -- Groups of tools, by name. What each group holds is in the code, so a group can never grow by editing this row.
  "tools"          text[]      NOT NULL,
  "removedAt"      timestamptz,
  "createdAt"      timestamptz NOT NULL,
  "changedAt"      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerMate_of" ON "CoworkerMate" ("organizationId", "userId");
