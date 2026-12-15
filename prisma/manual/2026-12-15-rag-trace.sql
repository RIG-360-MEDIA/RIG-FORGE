-- Plan S0.08 (ST0.08.01; RC-X3, gap G3): per-stage trace of each RAG request,
-- one row per stage event (route, scope, search, filter, version, rerank,
-- context, generation, check, guards, answer, shelf), linked to its
-- RagQueryLog row. Payloads hold ids, counts, scores and labels only: never
-- question, answer or passage text, never auth data (lib/rag/trace-schema.ts).
-- Written only when RAG_TRACE=1 (lib/rag/trace-sink-pg.ts); without it the
-- table stays empty. Deleted with its RagQueryLog row (ON DELETE CASCADE), so
-- the rag-retention cron's window applies; a shorter trace window waits for
-- decision D-12.
--
-- Additive. Sandbox first, then production with the owner's OK (OWN-08).
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public."RagTrace" (
  "id"             BIGSERIAL PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "queryLogId"     TEXT NOT NULL,
  "runId"          TEXT,                 -- eval run id for signed eval traffic, else NULL
  "stage"          TEXT NOT NULL,
  "payload"        JSONB NOT NULL,
  "ms"             INTEGER,              -- milliseconds since the request started
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "RagTrace_queryLogId_idx" ON public."RagTrace"("queryLogId");
CREATE INDEX IF NOT EXISTS "RagTrace_createdAt_idx" ON public."RagTrace"("createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagTrace_queryLogId_fkey' AND conrelid = 'public."RagTrace"'::regclass) THEN
    ALTER TABLE public."RagTrace" ADD CONSTRAINT "RagTrace_queryLogId_fkey"
      FOREIGN KEY ("queryLogId") REFERENCES public."RagQueryLog"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Row-level security: no client role may read or write it (the app connects
-- as the table owner, which bypasses RLS). Explicit deny-all policy for the
-- Supabase client roles (anon, authenticated), where they exist.
ALTER TABLE public."RagTrace" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public."RagTrace"'::regclass AND polname = 'RagTrace_no_client_access') THEN
    CREATE POLICY "RagTrace_no_client_access" ON public."RagTrace" AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
  END IF;
END $$;
