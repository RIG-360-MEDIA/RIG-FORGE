-- Windows programs an admin lets coworkers use, besides the three that Forge Helper knows by itself. Each person still ticks
-- them on their own PC. May run twice. Undo: drop the table.
CREATE TABLE IF NOT EXISTS "CoworkerProgram" (
  "organizationId" text NOT NULL CHECK ("organizationId" <> ''),
  -- Short and readable: the coworker calls the program by it.
  "id"        text        NOT NULL CHECK ("id" <> ''),
  "name"      text        NOT NULL CHECK (char_length("name") BETWEEN 1 AND 60),
  "path"      text        NOT NULL CHECK (char_length("path") BETWEEN 1 AND 240),
  -- The name in its digital signature, letter for letter. The PC checks it before every use.
  "signer"    text        NOT NULL CHECK (char_length("signer") BETWEEN 1 AND 120),
  -- It draws its own screen: a place without a named button may be pressed, with a card each time.
  "drawn"     boolean     NOT NULL DEFAULT false,
  "byUserId"  text        NOT NULL,
  "createdAt" timestamptz NOT NULL,
  PRIMARY KEY ("organizationId","id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerProgram_path" ON "CoworkerProgram" ("organizationId", lower("path"));
