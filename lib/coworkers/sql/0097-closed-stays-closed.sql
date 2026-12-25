-- Who paused an address other programs can call, and recipes that were removed. Safe to run twice.
-- Undo: drop the column "pausedBy" and the trigger "CoworkerRecipe_gone".
-- Empty: it is not paused, or it was paused before this was kept, or by Forge itself after an older copy was put back.
ALTER TABLE "CoworkerCaller" ADD COLUMN IF NOT EXISTS "pausedBy" text;

-- A recipe that was removed is removed again after an older copy of the database was put back.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"CoworkerGone"'::regclass AND conname = 'CoworkerGone_kind_check' AND pg_get_constraintdef(oid) LIKE '%''recipe''%') THEN
    ALTER TABLE "CoworkerGone" DROP CONSTRAINT IF EXISTS "CoworkerGone_kind_check";
    ALTER TABLE "CoworkerGone" ADD CONSTRAINT "CoworkerGone_kind_check" CHECK ("kind" IN ('job','steps','file','note','schedule','schedule-end','mate','passkey','plugin','caller','switch-off','switch-on','hold-on','hold-off','person','firm','register','register-row','recipe'));
  END IF;
END $$;
DROP TRIGGER IF EXISTS "CoworkerRecipe_gone" ON "CoworkerRecipe";
CREATE TRIGGER "CoworkerRecipe_gone" AFTER DELETE ON "CoworkerRecipe" FOR EACH ROW EXECUTE FUNCTION coworker_gone('recipe','id');
