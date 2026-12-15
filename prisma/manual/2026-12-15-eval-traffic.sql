-- Plan 03 I-10 / ST0.08.02 (RT2-07, RT3-13, RT3-19): eval traffic.
--   EvalNonce: single-use request nonces, claimed atomically
--              (INSERT ... ON CONFLICT DO NOTHING RETURNING), pruned by the
--              app after 10 minutes (twice the 5-minute signature window).
--   EvalAudit: one row per accepted or rejected eval request: account, route,
--              request/response sizes, outcome, reason, answer SHA-256, run
--              id, document ids returned. Never question or answer text.
--
-- Additive. Sandbox first, then production with the owner's OK (OWN-08).
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public."EvalNonce" (
  "nonce"  TEXT PRIMARY KEY,
  "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "EvalNonce_seenAt_idx" ON public."EvalNonce"("seenAt");

CREATE TABLE IF NOT EXISTS public."EvalAudit" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "accountId"      TEXT,
  "route"          TEXT NOT NULL,          -- bylaws_tab | chat_docs
  "requestBytes"   INTEGER NOT NULL,
  "responseBytes"  INTEGER,
  "outcome"        TEXT NOT NULL,          -- accepted | rejected | scope_alert
  "reason"         TEXT,
  "answerSha256"   TEXT,
  "runId"          TEXT,
  "docIds"         JSONB,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "EvalAudit_createdAt_idx" ON public."EvalAudit"("createdAt");
CREATE INDEX IF NOT EXISTS "EvalAudit_accountId_createdAt_idx" ON public."EvalAudit"("accountId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EvalAudit_outcome_valid' AND conrelid = 'public."EvalAudit"'::regclass) THEN
    ALTER TABLE public."EvalAudit" ADD CONSTRAINT "EvalAudit_outcome_valid" CHECK ("outcome" IN ('accepted', 'rejected', 'scope_alert'));
  END IF;
END $$;

-- Row-level security: no client role may read or write them (the app
-- connects as the table owner, which bypasses RLS). Explicit deny-all policy
-- for the Supabase client roles (anon, authenticated), where they exist.
ALTER TABLE public."EvalNonce" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."EvalAudit" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public."EvalNonce"'::regclass AND polname = 'EvalNonce_no_client_access') THEN
    CREATE POLICY "EvalNonce_no_client_access" ON public."EvalNonce" AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public."EvalAudit"'::regclass AND polname = 'EvalAudit_no_client_access') THEN
    CREATE POLICY "EvalAudit_no_client_access" ON public."EvalAudit" AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
  END IF;
END $$;
