-- Plan ST0.02.06 (RT2-08, RT3-05): runtime kill-switch.
--   FlagOverride:      the current override set, one row per flag (the plan's
--                      flag_override: flag name, value, set_by, set_at, reason).
--                      Read by the flags loader at most every 60 s; wins over
--                      config/flags.json and env.
--   FlagOverrideAudit: append-only, one row per attempt (allowed or refused):
--                      who, why, before/after sets, the resulting config_hash
--                      and code_tree_hash, service ages. Flag names, values and
--                      hashes only; never a secret.
-- Additive. Sandbox first, then production with the owner's OK (OWN-08); the
-- app reads these tables only when FORGE_KILL_SWITCH=1. Safe to run twice.
-- RLS: the app connects as the table owner (bypasses RLS); explicit deny-all
-- policy for the Supabase client roles (anon, authenticated), where they exist.

CREATE TABLE IF NOT EXISTS public."FlagOverride" (
  "name"   TEXT PRIMARY KEY,
  "value"  TEXT NOT NULL,
  "setBy"  TEXT NOT NULL,
  "setAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reason" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public."FlagOverrideAudit" (
  "id"           TEXT PRIMARY KEY,
  "action"       TEXT NOT NULL,
  "setBy"        TEXT NOT NULL,
  "reason"       TEXT NOT NULL,
  "preset"       TEXT,
  "before"       JSONB NOT NULL,
  "after"        JSONB NOT NULL,
  "allowed"      BOOLEAN NOT NULL,
  "refusal"      TEXT,
  "codeTreeHash" TEXT,
  "configHash"   TEXT,
  "services"     JSONB,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "FlagOverrideAudit_createdAt_idx" ON public."FlagOverrideAudit"("createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FlagOverrideAudit_action_valid' AND conrelid = 'public."FlagOverrideAudit"'::regclass) THEN
    ALTER TABLE public."FlagOverrideAudit" ADD CONSTRAINT "FlagOverrideAudit_action_valid" CHECK ("action" IN ('set', 'preset', 'refused'));
  END IF;
END $$;

-- Append-only: no UPDATE or DELETE on the audit.
CREATE OR REPLACE FUNCTION public.flag_override_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'FlagOverrideAudit is append-only';
END $$;
DROP TRIGGER IF EXISTS "FlagOverrideAudit_append_only" ON public."FlagOverrideAudit";
CREATE TRIGGER "FlagOverrideAudit_append_only" BEFORE UPDATE OR DELETE ON public."FlagOverrideAudit"
  FOR EACH ROW EXECUTE FUNCTION public.flag_override_audit_append_only();

ALTER TABLE public."FlagOverride" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."FlagOverrideAudit" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public."FlagOverride"'::regclass AND polname = 'FlagOverride_no_client_access') THEN
    CREATE POLICY "FlagOverride_no_client_access" ON public."FlagOverride" AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public."FlagOverrideAudit"'::regclass AND polname = 'FlagOverrideAudit_no_client_access') THEN
    CREATE POLICY "FlagOverrideAudit_no_client_access" ON public."FlagOverrideAudit" AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
  END IF;
END $$;
