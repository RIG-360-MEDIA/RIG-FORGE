-- Engine v2: waiting for a model that is away, a plan the person sees first, questions to the person, and a no with words.
-- Safe to run again.
-- How much the job's model can read at once (tokens). Fixed at the first run, so a second run folds at the same places.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "room" integer;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "notBefore" timestamptz;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "awaySince" timestamptz;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "awayTries" integer NOT NULL DEFAULT 0;
-- Runs that ended only because the model was away do not count against the limit on restarts.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "awayRuns" integer NOT NULL DEFAULT 0;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "planFirst" text CHECK ("planFirst" IN ('asked','agreed'));
-- Values a helper must give back one by one, and what it gave. How often its work was sent back.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "give" text[];
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "fields" jsonb;
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "again" integer NOT NULL DEFAULT 0;
-- What the person wrote with their no.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "words" text CHECK (length("words") <= 2000);

-- As before, and: a question to the person is closed by their answer, without ever running anything.
CREATE OR REPLACE FUNCTION coworker_action_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."organizationId", NEW."jobId", NEW."tool", NEW."action", NEW."risk", NEW."args", NEW."hash", NEW."summary")
     IS DISTINCT FROM (OLD."id", OLD."organizationId", OLD."jobId", OLD."tool", OLD."action", OLD."risk", OLD."args", OLD."hash", OLD."summary") THEN
    RAISE EXCEPTION 'an action cannot be changed after it was asked for';
  END IF;
  IF NEW."status" = OLD."status" THEN RETURN NEW; END IF;
  IF NOT (
       (OLD."status" = 'waiting'  AND NEW."status" IN ('approved','rejected','expired','cancelled'))
    OR (OLD."status" = 'waiting'  AND NEW."status" = 'done' AND OLD."tool" = 'person' AND OLD."risk" = 'D')
    OR (OLD."status" = 'approved' AND NEW."status" IN ('running','expired','cancelled'))
    OR (OLD."status" = 'running'  AND NEW."status" IN ('done','failed','unsure','refused'))
    OR (OLD."status" = 'unsure'   AND NEW."status" IN ('done','failed'))
  ) THEN
    RAISE EXCEPTION 'action cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."tool" = 'person' AND NEW."status" IN ('approved','running') THEN
    RAISE EXCEPTION 'a question is answered, not approved';
  END IF;
  RETURN NEW;
END $$;
