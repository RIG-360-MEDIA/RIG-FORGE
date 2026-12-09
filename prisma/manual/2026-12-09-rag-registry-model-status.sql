-- Document registry: status gains 'model' (registry fixes, 9 Dec 2026).
-- Run AFTER 2026-12-08-rag-registry-versions.sql.
--
-- A model or guidance text is not law anywhere by itself: BIS SP 73:2023
-- "Standardized Development and Building Regulations" and its state copies
-- "for adoption by the State of X", the TCPO Model Building Bye-Laws 2016, a
-- CPWD compendium of design norms, an IRC policy paper. It is neither
-- notified nor a draft of a notified instrument. Until now such rows
-- were 'unknown' (or wrongly 'notified'). The new value lets the registry say
-- what they are; search already keeps model_regulation documents out of a
-- state's in-force search (lib/rag/versions.ts registryStateScope).
--
-- Widens RagDocument_status_valid only (same name). Re-runnable; changes no rows.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_status_valid' AND conrelid = 'public."RagDocument"'::regclass
             AND pg_get_constraintdef(oid) NOT LIKE '%''model''%') THEN
    ALTER TABLE public."RagDocument" DROP CONSTRAINT "RagDocument_status_valid";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_status_valid' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_status_valid" CHECK ("status" IN ('draft', 'notified', 'amended', 'superseded', 'withdrawn', 'unknown', 'model'));
  END IF;
END $$;
