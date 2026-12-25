-- AI Coworkers: figures and dates in an action that stand in nothing the job read and that nobody wrote. PROPOSAL (see 0001). Safe to run twice.
-- Written once, with the action, and shown on the card where the person says yes or no.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "nowhere" text[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION coworker_action_nowhere_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- One exception, as in 0022: a forgotten value may be taken out of an action that has ended, and nothing put in.
  IF NEW."nowhere" IS DISTINCT FROM OLD."nowhere" AND NOT (NEW."wipedAt" IS NOT NULL AND NEW."wipedAt" IS DISTINCT FROM OLD."wipedAt" AND NEW."status" = OLD."status"
    AND OLD."status" IN ('done','failed','rejected','expired','cancelled','refused','unsure') AND coworker_only_wiped(to_jsonb(OLD."nowhere"), to_jsonb(NEW."nowhere"))) THEN RAISE EXCEPTION 'an action cannot be changed after it was asked for'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerAction_nowhere_guard" ON "CoworkerAction";
CREATE TRIGGER "CoworkerAction_nowhere_guard" BEFORE UPDATE ON "CoworkerAction" FOR EACH ROW EXECUTE FUNCTION coworker_action_nowhere_guard();
