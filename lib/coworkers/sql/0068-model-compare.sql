-- One question to two models, side by side (M12). Safe to run twice.

CREATE TABLE IF NOT EXISTS "CoworkerCompare" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "userId"         text        NOT NULL,
  "question"       text        NOT NULL CHECK (length("question") BETWEEN 1 AND 8000),
  "leftModel"      text        NOT NULL,
  "rightModel"     text        NOT NULL CHECK ("rightModel" <> "leftModel"),
  -- Each side is a small job of its own, so the same rules, limits and records hold for it.
  "leftJob"        text        NOT NULL,
  "rightJob"       text        NOT NULL,
  "pick"           text        CHECK ("pick" IN ('left','right','same')),
  "pickedAt"       timestamptz,
  "at"             timestamptz NOT NULL,
  -- When its talks are deleted the question goes with them.
  FOREIGN KEY ("organizationId", "leftJob")  REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("organizationId", "rightJob") REFERENCES "CoworkerJob" ("organizationId", "id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "CoworkerCompare_person" ON "CoworkerCompare" ("organizationId", "userId", "at" DESC);
