-- Bulk-approval reset (plan P2 ST2.03.03 c; MC-07). DATA CHANGE: "!" in
-- ORDER.txt, applied only with --include-data-changes and the owner's OK
-- (OWN-08), after G-S7.05 PASS and a fresh pg_dump of the registry tables.
-- Run AFTER 2026-12-15-rag-registry-v2.sql.
--
-- "approved" must mean a person reviewed it; 128 "unknown" rows were approved
-- in bulk. This file copies every filter field of the v1 registry
-- (jurisdictionState, jurisdictionCity, docType, status, instrumentKind) into
-- RagFieldValue as source 'legacy', and approves a value only when a PERSON
-- reviewed it by hand in the v1 registry history:
--   - a history row that changed that field, or
--   - a one-by-one accept ("accept in registry review", the screen's own reason).
-- Bulk accepts, the proposer scripts, ingest and the AI reviewer
-- ('claude-for-owner') are not a person's review. Everything else is
-- 'proposed' and goes to the field review queue.
--
-- No RagDocument row changes: today's answers (flag REGISTRY_APPROVAL_V2 off)
-- are not affected. With the flag on, only approved values are hard filters.
-- Safe to run twice (unique key + ON CONFLICT). A field that already has an
-- approved value (from the review queue) gets its legacy value as 'proposed'.
-- Revert: prisma/manual/revert/2026-12-15-rag-approved-reset.revert.sql.

INSERT INTO public."RagFieldValue" ("id", "organizationId", "documentId", "field", "value", "valueHash", "source", "extractedBy",
                                    "reviewStatus", "reviewedBy", "reviewedAt", "reviewNote")
SELECT 'fv-' || md5(d."organizationId" || ':' || d."id" || ':' || f.field || ':legacy:' || f.value::text),
       d."organizationId", d."id", f.field, f.value, md5(f.value::text), 'legacy', 'approved-reset',
       CASE WHEN r."changedBy" IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM public."RagFieldValue" a
               WHERE a."organizationId" = d."organizationId" AND a."documentId" = d."id" AND a."field" = f.field AND a."reviewStatus" = 'approved')
            THEN 'approved' ELSE 'proposed' END,
       CASE WHEN r."changedBy" IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM public."RagFieldValue" a
               WHERE a."organizationId" = d."organizationId" AND a."documentId" = d."id" AND a."field" = f.field AND a."reviewStatus" = 'approved')
            THEN r."changedBy" END,
       CASE WHEN r."changedBy" IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM public."RagFieldValue" a
               WHERE a."organizationId" = d."organizationId" AND a."documentId" = d."id" AND a."field" = f.field AND a."reviewStatus" = 'approved')
            THEN r."createdAt" END,
       CASE WHEN r."changedBy" IS NOT NULL
            THEN 'legacy: reviewed by hand in the v1 registry (' || coalesce(r."reason", '') || ')'
            ELSE 'legacy: v1 value, not reviewed by a person (bulk, machine or AI)' END
  FROM public."RagDocument" d
 CROSS JOIN LATERAL (VALUES ('jurisdictionState', to_jsonb(d."jurisdictionState")),
                            ('jurisdictionCity',  to_jsonb(d."jurisdictionCity")),
                            ('docType',           to_jsonb(d."docType")),
                            ('status',            to_jsonb(d."status")),
                            ('instrumentKind',    to_jsonb(d."instrumentKind"))) AS f(field, value)
  LEFT JOIN LATERAL (
        SELECT h."changedBy", h."createdAt", h."reason"
          FROM public."RagDocumentHistory" h
         WHERE h."organizationId" = d."organizationId" AND h."documentId" = d."id"
           AND h."changedBy" IS NOT NULL
           AND h."changedBy" NOT IN ('proposer', 'ingest', 'script', 'system', 'registry-v2-backfill')
           AND h."changedBy" NOT LIKE 'claude%'
           AND coalesce(h."reason", '') NOT ILIKE '%bulk%'
           AND ((h."change" -> f.field) IS NOT NULL OR h."reason" = 'accept in registry review')
         ORDER BY h."createdAt" DESC
         LIMIT 1) r ON true
 WHERE d."reviewStatus" <> 'rejected'
   AND f.value IS NOT NULL AND f.value <> 'null'::jsonb
ON CONFLICT DO NOTHING;
