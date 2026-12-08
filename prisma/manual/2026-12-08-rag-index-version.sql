-- Index version registry (gap F3): which embedder, vector size and chunker
-- built each collection. The app compares its settings with the live row at
-- first use and refuses search on a mismatch (a model change without a
-- rebuild returned nonsense before). Later (P3) aliases point at versioned
-- collections and the promotion gate records its gold-set result here.
--
-- Sandbox first (public. -> dev_perm.), then production with the owner's OK.
-- Safe to run twice. The seed rows describe the collections as built today.

CREATE TABLE IF NOT EXISTS public."RagIndexVersion" (
  "id"             TEXT PRIMARY KEY,
  "collection"     TEXT NOT NULL,
  "alias"          TEXT,
  "embedder"       TEXT NOT NULL,
  "dims"           INTEGER NOT NULL,
  "queryPrefix"    TEXT,
  "passagePrefix"  TEXT,
  "chunker"        TEXT NOT NULL,
  "qdrantVersion"  TEXT,
  "live"           BOOLEAN NOT NULL DEFAULT false,
  "goldResult"     JSONB,
  "notes"          TEXT,
  "builtAt"        TIMESTAMP(3),
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "RagIndexVersion_one_live_per_collection" ON public."RagIndexVersion"("collection") WHERE "live";

INSERT INTO public."RagIndexVersion" ("id", "collection", "embedder", "dims", "queryPrefix", "passagePrefix", "chunker", "qdrantVersion", "live", "notes")
VALUES
  ('seed-trijya_bylaws_e5', 'trijya_bylaws_e5', 'intfloat/multilingual-e5-large', 1024, 'query: ', 'passage: ', 'chunk.ts v1 (1200/150, paragraph)', '1.19.1', true, 'recorded 2026-12-08 from the live collection'),
  ('seed-nas_documents_e5', 'nas_documents_e5', 'intfloat/multilingual-e5-large', 1024, 'query: ', 'passage: ', 'nas_indexer chunk_text v1 (1200/150)', '1.19.1', true, 'recorded 2026-12-08 from the live collection'),
  ('seed-dev_trijya_bylaws_e5', 'dev_trijya_bylaws_e5', 'intfloat/multilingual-e5-large', 1024, 'query: ', 'passage: ', 'copy of trijya_bylaws_e5', '1.19.1', true, 'dev copy restored from the 2026-12-08 backup'),
  ('seed-dev_nas_documents_e5', 'dev_nas_documents_e5', 'intfloat/multilingual-e5-large', 1024, 'query: ', 'passage: ', 'copy of nas_documents_e5', '1.19.1', true, 'dev copy restored from the 2026-12-08 backup')
ON CONFLICT ("id") DO NOTHING;

ALTER TABLE public."RagIndexVersion" ENABLE ROW LEVEL SECURITY;
