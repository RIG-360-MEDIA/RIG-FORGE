-- Revert of 2026-12-15-rag-registry-v2-backfill.sql (plan AR2-14). Not in
-- ORDER.txt: applied by hand (sandbox-apply-sql.ts in the sandbox; in
-- production only with the owner's OK). Clears exactly what the backfill
-- wrote: a workId / validDuring still equal to its 'backfill' proposal, the
-- backfill proposals, and the derived works no document points at any more.
-- Values a person changed since are left alone.

UPDATE public."RagDocument" d SET "workId" = NULL
 WHERE EXISTS (SELECT 1 FROM public."RagFieldValue" f
                WHERE f."organizationId" = d."organizationId" AND f."documentId" = d."id" AND f."field" = 'workId'
                  AND f."source" = 'backfill' AND f."value" = to_jsonb(d."workId"));

UPDATE public."RagDocument" d SET "validDuring" = NULL
 WHERE d."validDuring" IS NOT NULL
   AND EXISTS (SELECT 1 FROM public."RagFieldValue" f
                WHERE f."organizationId" = d."organizationId" AND f."documentId" = d."id" AND f."field" = 'validDuring'
                  AND f."source" = 'backfill' AND f."reviewNote" IS NULL AND f."value" = to_jsonb(d."validDuring"::text));

DELETE FROM public."RagFieldValue" WHERE "source" = 'backfill' AND "extractedBy" = 'registry-v2-backfill';

DELETE FROM public."RagWork" w
 WHERE w."source" IN ('family', 'document')
   AND NOT EXISTS (SELECT 1 FROM public."RagDocument" d WHERE d."workId" = w."id");
