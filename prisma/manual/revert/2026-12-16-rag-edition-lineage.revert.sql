-- Undo of 2026-12-16-rag-edition-lineage.sql (data only; the schema is not touched).
-- Restores every field the forward file changed, from its "RagDocumentHistory" rows
-- (changedBy 't4-lineage-20261216', {field: [before, after]}), only where the field still
-- holds the forward file's value (a later reviewed change is never overwritten).
-- Re-runnable: a second run finds nothing at its "after" value. Nothing is deleted; one
-- ':revert' history row per restored document records the undo.

CREATE TEMP TABLE IF NOT EXISTS t4_edition_undo ON COMMIT DROP AS
SELECT h."documentId", jsonb_object_agg(f.key, f.value) AS "change"
FROM public."RagDocumentHistory" h, jsonb_each(h."change") f
WHERE h."changedBy" = 't4-lineage-20261216' AND h."id" NOT LIKE '%:revert'
GROUP BY h."documentId";

INSERT INTO public."RagDocumentHistory" ("id", "organizationId", "documentId", "changedBy", "change", "reason")
SELECT 't4-lineage-20261216:' || d."id" || ':revert', d."organizationId", d."id", 't4-lineage-20261216', u."change",
       'T4 lineage undo: fields restored to their values before 2026-12-16-rag-edition-lineage.sql'
FROM t4_edition_undo u
JOIN public."RagDocument" d ON d."id" = u."documentId"
WHERE (u."change" ? 'status' AND d."status" IS NOT DISTINCT FROM u."change"->'status'->>1)
   OR (u."change" ? 'familyId' AND d."familyId" IS NOT DISTINCT FROM u."change"->'familyId'->>1)
   OR (u."change" ? 'supersedesId' AND d."supersedesId" IS NOT DISTINCT FROM u."change"->'supersedesId'->>1)
   OR (u."change" ? 'year' AND d."year"::text IS NOT DISTINCT FROM u."change"->'year'->>1)
   OR (u."change" ? 'dateSource' AND d."dateSource" IS NOT DISTINCT FROM u."change"->'dateSource'->>1)
ON CONFLICT ("id") DO NOTHING;

UPDATE public."RagDocument" d
SET "status"       = CASE WHEN u."change" ? 'status' AND d."status" IS NOT DISTINCT FROM u."change"->'status'->>1
                          THEN u."change"->'status'->>0 ELSE d."status" END,
    "familyId"     = CASE WHEN u."change" ? 'familyId' AND d."familyId" IS NOT DISTINCT FROM u."change"->'familyId'->>1
                          THEN u."change"->'familyId'->>0 ELSE d."familyId" END,
    "supersedesId" = CASE WHEN u."change" ? 'supersedesId' AND d."supersedesId" IS NOT DISTINCT FROM u."change"->'supersedesId'->>1
                          THEN u."change"->'supersedesId'->>0 ELSE d."supersedesId" END,
    "year"         = CASE WHEN u."change" ? 'year' AND d."year"::text IS NOT DISTINCT FROM u."change"->'year'->>1
                          THEN (u."change"->'year'->>0)::int ELSE d."year" END,
    "dateSource"   = CASE WHEN u."change" ? 'dateSource' AND d."dateSource" IS NOT DISTINCT FROM u."change"->'dateSource'->>1
                          THEN u."change"->'dateSource'->>0 ELSE d."dateSource" END,
    "version"      = d."version" + 1,
    "updatedAt"    = CURRENT_TIMESTAMP
FROM t4_edition_undo u
WHERE d."id" = u."documentId"
  AND ((u."change" ? 'status' AND d."status" IS NOT DISTINCT FROM u."change"->'status'->>1)
    OR (u."change" ? 'familyId' AND d."familyId" IS NOT DISTINCT FROM u."change"->'familyId'->>1)
    OR (u."change" ? 'supersedesId' AND d."supersedesId" IS NOT DISTINCT FROM u."change"->'supersedesId'->>1)
    OR (u."change" ? 'year' AND d."year"::text IS NOT DISTINCT FROM u."change"->'year'->>1)
    OR (u."change" ? 'dateSource' AND d."dateSource" IS NOT DISTINCT FROM u."change"->'dateSource'->>1));
