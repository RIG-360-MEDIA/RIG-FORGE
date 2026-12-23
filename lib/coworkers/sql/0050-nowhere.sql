-- AI Coworkers: figures and dates in an action that stand in nothing the job read and that nobody wrote. PROPOSAL (see 0001). Safe to run twice.
-- Written once, with the action, and shown on the card where the person says yes or no.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "nowhere" text[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION coworker_action_nowhere_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."nowhere" IS DISTINCT FROM OLD."nowhere" THEN RAISE EXCEPTION 'an action cannot be changed after it was asked for'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerAction_nowhere_guard" ON "CoworkerAction";
CREATE TRIGGER "CoworkerAction_nowhere_guard" BEFORE UPDATE ON "CoworkerAction" FOR EACH ROW EXECUTE FUNCTION coworker_action_nowhere_guard();
