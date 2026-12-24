-- What code found out before the person was asked: a new address, a day that does not fit their words. Written once, with the action.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "notes" jsonb;

-- Its own small guard, so that the big one (0020) stays as it is. Wiping is allowed: the person may want things forgotten.
CREATE OR REPLACE FUNCTION coworker_action_notes_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the notes of an action cannot be changed after it was asked for';
END $$;
DROP TRIGGER IF EXISTS coworker_action_notes_guard ON "CoworkerAction";
CREATE TRIGGER coworker_action_notes_guard BEFORE UPDATE ON "CoworkerAction" FOR EACH ROW WHEN (NEW."notes" IS NOT NULL AND NEW."notes" IS DISTINCT FROM OLD."notes") EXECUTE FUNCTION coworker_action_notes_guard();
