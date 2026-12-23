-- AI Coworkers: a change can be taken back, a send carries its proof, and a job has a short title. PROPOSAL (see 0001). Safe to run twice.
-- "wayBack": what would take this change back, written once by the tool when it happened: {"tool","action","args","risk","summary","hash"}.
-- "undoes": this action takes that one back. It is an action like any other, with its own yes.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "proof" text;
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "wayBack" jsonb;
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "undoes" text;
-- One at a time, and never again once it happened or may have happened.
CREATE UNIQUE INDEX IF NOT EXISTS "CoworkerAction_undoes_key" ON "CoworkerAction" ("organizationId", "undoes") WHERE "undoes" IS NOT NULL AND "status" IN ('waiting','approved','running','done','unsure');

CREATE OR REPLACE FUNCTION coworker_action_undo_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."undoes" IS DISTINCT FROM OLD."undoes" THEN RAISE EXCEPTION 'an action cannot be changed after it was asked for'; END IF;
  -- Once written it may only be wiped, never changed.
  IF OLD."wayBack" IS NOT NULL AND NEW."wayBack" IS NOT NULL AND NEW."wayBack" IS DISTINCT FROM OLD."wayBack" THEN RAISE EXCEPTION 'the way back of a step cannot be changed'; END IF;
  IF OLD."proof" IS NOT NULL AND NEW."proof" IS NOT NULL AND NEW."proof" IS DISTINCT FROM OLD."proof" THEN RAISE EXCEPTION 'the proof of a step cannot be changed'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "CoworkerAction_undo_guard" ON "CoworkerAction";
CREATE TRIGGER "CoworkerAction_undo_guard" BEFORE UPDATE ON "CoworkerAction" FOR EACH ROW EXECUTE FUNCTION coworker_action_undo_guard();

ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "title" text CHECK (char_length("title") BETWEEN 1 AND 80);
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "titleBy" text CHECK ("titleBy" IN ('model','words','person'));
