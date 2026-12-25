-- Registers: whether text from outside may stand in a name or a column, and rows that were deleted for good. Safe to run twice.
-- Undo: drop the column "outside", the trigger "CoworkerRegisterRow_gone" and the function coworker_register_row_gone.
ALTER TABLE "CoworkerRegister" ADD COLUMN IF NOT EXISTS "outside" boolean NOT NULL DEFAULT false;

-- A row that was deleted with its history is deleted again after an older copy of the database was put back.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"CoworkerGone"'::regclass AND conname = 'CoworkerGone_kind_check' AND pg_get_constraintdef(oid) LIKE '%''register-row''%') THEN
    ALTER TABLE "CoworkerGone" DROP CONSTRAINT IF EXISTS "CoworkerGone_kind_check";
    ALTER TABLE "CoworkerGone" ADD CONSTRAINT "CoworkerGone_kind_check" CHECK ("kind" IN ('job','steps','file','note','schedule','schedule-end','mate','passkey','plugin','caller','switch-off','switch-on','hold-on','hold-off','person','firm','register','register-row'));
  END IF;
  -- What was looked at after something was forgotten: the older values of registers too.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"CoworkerEndedSeen"'::regclass AND conname = 'CoworkerEndedSeen_what_check' AND pg_get_constraintdef(oid) LIKE '%''register''%') THEN
    ALTER TABLE "CoworkerEndedSeen" DROP CONSTRAINT IF EXISTS "CoworkerEndedSeen_what_check";
    ALTER TABLE "CoworkerEndedSeen" ADD CONSTRAINT "CoworkerEndedSeen_what_check" CHECK ("what" IN ('mate','repeat','caller','rule','call','computer','mail','answer','board','reminder','register'));
  END IF;
END $$;

-- When the whole register goes, its own line is enough.
CREATE OR REPLACE FUNCTION coworker_register_row_gone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "CoworkerRegister" WHERE "id" = OLD."registerId") AND NOT coworker_firm_goes(OLD."organizationId") THEN
    INSERT INTO "CoworkerGone" ("organizationId","kind","ref") VALUES (OLD."organizationId", 'register-row', OLD."id");
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS "CoworkerRegisterRow_gone" ON "CoworkerRegisterRow";
CREATE TRIGGER "CoworkerRegisterRow_gone" AFTER DELETE ON "CoworkerRegisterRow" FOR EACH ROW EXECUTE FUNCTION coworker_register_row_gone();
