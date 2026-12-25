-- Ready steps for a website, taken by the program from what a job really did. Nothing runs before the person keeps it.
CREATE TABLE IF NOT EXISTS "CoworkerRecipe" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL CHECK ("organizationId" <> ''),
  "userId"         text        NOT NULL CHECK ("userId" <> ''),
  "jobId"          text        NOT NULL,
  "site"           text        NOT NULL CHECK (length("site") BETWEEN 1 AND 300),
  "name"           text        NOT NULL CHECK (length("name") BETWEEN 1 AND 120),
  "steps"          jsonb       NOT NULL,
  "inputs"         jsonb       NOT NULL,
  "status"         text        NOT NULL CHECK ("status" IN ('suggested','kept')),
  "createdAt"      timestamptz NOT NULL,
  "keptAt"         timestamptz,
  "ranAt"          timestamptz,
  "missedAt"       timestamptz,
  CHECK (("status" = 'kept') = ("keptAt" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "CoworkerRecipe_of" ON "CoworkerRecipe" ("organizationId", "userId", "site");

-- What the person saw and kept is what runs: the steps can never change afterwards.
CREATE OR REPLACE FUNCTION coworker_recipe_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."organizationId", NEW."userId", NEW."site", NEW."name", NEW."steps", NEW."inputs") IS DISTINCT FROM (OLD."id", OLD."organizationId", OLD."userId", OLD."site", OLD."name", OLD."steps", OLD."inputs")
     OR (OLD."status" = 'kept' AND NEW."status" <> 'kept') THEN
    RAISE EXCEPTION 'a recipe cannot be changed';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerRecipe_guard" ON "CoworkerRecipe";
CREATE TRIGGER "CoworkerRecipe_guard" BEFORE UPDATE ON "CoworkerRecipe" FOR EACH ROW EXECUTE FUNCTION coworker_recipe_guard();
