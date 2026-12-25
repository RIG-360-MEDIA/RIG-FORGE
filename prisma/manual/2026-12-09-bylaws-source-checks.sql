-- Bylaws freshness (source watcher, step 4): one row per official source the
-- box watcher (scripts/bylaws-watch/watcher.py, daily on TRIJYA-3) checks.
-- An answer says when the library was last checked for its state
-- (lib/registry/freshness.ts); the monitor alerts on an overdue state or a
-- broken source. Holds URLs and counts only, never page text.
--
-- Additive. Sandbox first (scripts/ops/apply-sandbox-sql.mjs), then production
-- with the owner's OK. Safe to run twice.

CREATE TABLE IF NOT EXISTS public."BylawsSourceCheck" (
  "id"                  TEXT PRIMARY KEY,
  "organizationId"      TEXT NOT NULL DEFAULT 'trijya',
  "sourceId"            TEXT NOT NULL,             -- sources.json id, e.g. uk-housing-go
  "state"               TEXT NOT NULL DEFAULT '',  -- '' = national (BIS, India Code)
  "authority"           TEXT,
  "listingUrl"          TEXT NOT NULL,
  "lastCheckedAt"       TIMESTAMP(3),
  "lastOkAt"            TIMESTAMP(3),
  "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
  "lastError"           TEXT,                      -- at most 300 characters
  "linkCount"           INTEGER,
  "maxLinkCount"        INTEGER,
  "newItems"            INTEGER NOT NULL DEFAULT 0, -- files queued for review at the last check
  "createdAt"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "BylawsSourceCheck_org_source_key" ON public."BylawsSourceCheck"("organizationId", "sourceId");
CREATE INDEX IF NOT EXISTS "BylawsSourceCheck_org_state_idx" ON public."BylawsSourceCheck"("organizationId", "state");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'BylawsSourceCheck_failures_valid' AND conrelid = 'public."BylawsSourceCheck"'::regclass) THEN
    ALTER TABLE public."BylawsSourceCheck" ADD CONSTRAINT "BylawsSourceCheck_failures_valid" CHECK ("consecutiveFailures" >= 0);
  END IF;
END $$;
