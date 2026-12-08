-- Registry row for the hybrid (dense + BM25 sparse) dev copy of the bylaws
-- index (gap C4, plan ST2.4.1). Built by services/rag-core/scripts/
-- build_hybrid_collection.py from dev_trijya_bylaws_e5: same ids, dense
-- vectors and payload; named sparse vector "bm25" (Qdrant IDF modifier).
--
-- Sandbox only for now (public. -> dev_perm.); dev collections have no
-- production row. Safe to run twice.

INSERT INTO public."RagIndexVersion" ("id", "collection", "embedder", "dims", "queryPrefix", "passagePrefix", "chunker", "qdrantVersion", "live", "notes", "builtAt")
VALUES (
  'dev_trijya_bylaws_e5_hybrid-v1', 'dev_trijya_bylaws_e5_hybrid', 'intfloat/multilingual-e5-large', 1024, 'query: ', 'passage: ',
  'copy of dev_trijya_bylaws_e5 (chunk.ts v1)', '1.19.1', true,
  'dense + payload copied from dev_trijya_bylaws_e5; sparse "bm25" = rag-core bm25-v1:textnorm-v1:blake2b32:k1=1.2:b=0.75 (avgdl in ~/forge-rag-core/builds/dev_trijya_bylaws_e5_hybrid.json on t3)',
  CURRENT_TIMESTAMP
)
ON CONFLICT ("id") DO NOTHING;
