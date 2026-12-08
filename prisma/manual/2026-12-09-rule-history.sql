-- Rules review (plan S1.5.2): a version column on Rule and RuleTable, and an
-- append-only record of every change made to a
-- Rule or RuleTable row in the admin rules screen (add, edit, approve, reject,
-- supersede), with who made it. The Rule_guard trigger (2026-12-08-rag-rules.sql)
-- still decides what may change; this only records what did.
--
-- Additive. Apply after 2026-12-08-rag-rules.sql. Sandbox first
-- (scripts/ops/apply-sandbox-sql.mjs), then production with the owner's OK.
-- Safe to run twice.

-- Optimistic locking for the review screen: an edit names the version it was
-- made on; a stale one is refused. Not one of the guarded fields, so the
-- Rule_guard trigger lets it change on approved rows.
ALTER TABLE public."Rule" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public."RuleTable" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS public."RuleHistory" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "ruleId"         TEXT,                      -- NULL for a RuleTable change
  "ruleTableId"    TEXT,
  "documentId"     TEXT NOT NULL,
  "action"         TEXT NOT NULL,             -- create | edit | approve | reject | supersede | table_create | table_edit
  "changedBy"      TEXT,
  "change"         JSONB NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "RuleHistory_documentId_idx" ON public."RuleHistory"("documentId", "createdAt");
CREATE INDEX IF NOT EXISTS "RuleHistory_ruleId_idx" ON public."RuleHistory"("ruleId");

CREATE OR REPLACE FUNCTION public.rule_history_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'RuleHistory is append-only';
END $$;
DROP TRIGGER IF EXISTS "RuleHistory_append_only" ON public."RuleHistory";
CREATE TRIGGER "RuleHistory_append_only" BEFORE UPDATE OR DELETE ON public."RuleHistory"
  FOR EACH ROW EXECUTE FUNCTION public.rule_history_append_only();

ALTER TABLE public."RuleHistory" ENABLE ROW LEVEL SECURITY;
