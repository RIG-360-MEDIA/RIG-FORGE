-- Plan P3 S3.01 / AR3-01 (ST2.01.01 table): one row per page of every indexed
-- document, bylaws and NAS: the triage v2 route (keep / convert / ocr /
-- drawing / review) and why, the features it was decided on, and after a
-- re-read the page quality score and verdict. A page with quality_status
-- 'review' is still indexed (quality=review) but never feeds the rules store.
--
-- Written only by the ingest identity (services/ingest/forge_ingest/
-- page_quality.py renders an idempotent load script); no app code reads it yet.
--
-- Additive. Sandbox first, then production with the owner's OK (OWN-08).
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public.page_quality (
  "id"                 TEXT PRIMARY KEY,
  "organization_id"    TEXT NOT NULL DEFAULT 'trijya',
  "corpus"             TEXT NOT NULL,                 -- bylaws | nas
  "server"             TEXT NOT NULL,
  "path"               TEXT NOT NULL,
  "doc_id"             TEXT,
  "sha256"             TEXT,
  "page"               INTEGER NOT NULL,              -- 1-based
  "page_count"         INTEGER NOT NULL,
  "route"              TEXT NOT NULL,                 -- keep | convert | ocr | drawing | review
  "reason"             TEXT NOT NULL,
  "text_layer_score"   DOUBLE PRECISION,
  "script_ratio"       DOUBLE PRECISION NOT NULL DEFAULT 0,
  "legacy_font"        BOOLEAN NOT NULL DEFAULT false,
  "page_width"         DOUBLE PRECISION NOT NULL,
  "page_height"        DOUBLE PRECISION NOT NULL,
  "image_share"        DOUBLE PRECISION NOT NULL DEFAULT 0,
  "digit_count"        INTEGER NOT NULL DEFAULT 0,
  "quality"            DOUBLE PRECISION,
  "quality_status"     TEXT NOT NULL DEFAULT 'pending', -- pending | ok | review
  "review_reasons"     TEXT[] NOT NULL DEFAULT '{}',
  "ocr_engine"         TEXT,
  "ocr_confidence"     DOUBLE PRECISION,
  "disagreement_share" DOUBLE PRECISION,
  "digit_conflicts"    INTEGER NOT NULL DEFAULT 0,
  "triage_version"     TEXT NOT NULL,
  "updated_at"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "page_quality_page_key"
  ON public.page_quality("organization_id", "corpus", "server", "path", "page");
CREATE INDEX IF NOT EXISTS "page_quality_route_idx" ON public.page_quality("corpus", "route");
CREATE INDEX IF NOT EXISTS "page_quality_status_idx" ON public.page_quality("corpus", "quality_status");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'page_quality_route_valid' AND conrelid = 'public.page_quality'::regclass) THEN
    ALTER TABLE public.page_quality ADD CONSTRAINT "page_quality_route_valid"
      CHECK ("route" IN ('keep', 'convert', 'ocr', 'drawing', 'review') AND "page" >= 1 AND "page" <= "page_count");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'page_quality_status_valid' AND conrelid = 'public.page_quality'::regclass) THEN
    ALTER TABLE public.page_quality ADD CONSTRAINT "page_quality_status_valid"
      CHECK ("quality_status" IN ('pending', 'ok', 'review'));
  END IF;
END $$;

-- Server-side only: the app connects as the table owner (bypasses RLS); any
-- client role reaching this table through an API sees nothing.
ALTER TABLE public.page_quality ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'page_quality' AND policyname = 'page_quality_no_client_access') THEN
    CREATE POLICY "page_quality_no_client_access" ON public.page_quality FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
  END IF;
END $$;
