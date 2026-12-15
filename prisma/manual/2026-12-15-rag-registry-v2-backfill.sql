-- Registry v2 backfill (plan P2 ST2.01.01 d-f). DATA CHANGE: "!" in
-- ORDER.txt, applied only with --include-data-changes and the owner's OK
-- (OWN-08), after G-S7.05 PASS and a fresh pg_dump of RagDocument and
-- RagDocumentHistory. Run AFTER 2026-12-15-rag-registry-v2.sql.
--
--   workId       one work per family (familyId), and one per document that
--                has no family. Work ids are derived ('w-' || md5(org:family)),
--                so a re-run gives the same ids.
--   validDuring  [effectiveFrom, next) where next is the effectiveFrom of the
--                document that supersedes it (supersedesId link) or the day
--                after effectiveTo, whichever is earlier; else [effectiveFrom,).
--                No effectiveFrom: left empty.
--
-- Nothing is approved here (f): every backfilled value is also written to
-- RagFieldValue as source 'backfill', reviewStatus 'proposed'. A range the
-- exclusion constraint refuses (it would overlap an APPROVED edition of the
-- same work) is not forced: the column stays empty and the proposal is kept
-- with a reviewNote starting "overlap", for the lineage review pack (S2.02).
-- No row's reviewStatus or version changes. Safe to run twice: rows already
-- backfilled are skipped.
-- Revert: prisma/manual/revert/2026-12-15-rag-registry-v2-backfill.revert.sql.

INSERT INTO public."RagWork" ("id", "organizationId", "title", "jurisdictionState", "jurisdictionCity", "authority", "source")
SELECT DISTINCT ON (d."organizationId", d."familyId")
       'w-' || md5(d."organizationId" || ':' || d."familyId"), d."organizationId", d."title",
       d."jurisdictionState", d."jurisdictionCity", d."authority", 'family'
  FROM public."RagDocument" d
 WHERE d."familyId" IS NOT NULL AND d."workId" IS NULL
 ORDER BY d."organizationId", d."familyId", d."effectiveFrom" DESC NULLS LAST, d."id"
ON CONFLICT ("id") DO NOTHING;

INSERT INTO public."RagWork" ("id", "organizationId", "title", "jurisdictionState", "jurisdictionCity", "authority", "source")
SELECT 'w-' || md5(d."organizationId" || ':doc:' || d."id"), d."organizationId", d."title",
       d."jurisdictionState", d."jurisdictionCity", d."authority", 'document'
  FROM public."RagDocument" d
 WHERE d."familyId" IS NULL AND d."workId" IS NULL
ON CONFLICT ("id") DO NOTHING;

UPDATE public."RagDocument" d
   SET "workId" = CASE WHEN d."familyId" IS NOT NULL
                       THEN 'w-' || md5(d."organizationId" || ':' || d."familyId")
                       ELSE 'w-' || md5(d."organizationId" || ':doc:' || d."id") END
 WHERE d."workId" IS NULL;

INSERT INTO public."RagFieldValue" ("id", "organizationId", "documentId", "field", "value", "valueHash", "source", "extractedBy", "reviewStatus")
SELECT 'fv-' || md5(d."organizationId" || ':' || d."id" || ':workId:backfill'), d."organizationId", d."id", 'workId',
       to_jsonb(d."workId"), md5(to_jsonb(d."workId")::text), 'backfill', 'registry-v2-backfill', 'proposed'
  FROM public."RagDocument" d
 WHERE d."workId" IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public."RagFieldValue" f
                    WHERE f."organizationId" = d."organizationId" AND f."documentId" = d."id" AND f."field" = 'workId' AND f."source" = 'backfill')
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  r    record;
  upto date;
  rng  daterange;
  note text;
BEGIN
  FOR r IN
    SELECT d."id", d."organizationId", d."effectiveFrom", d."effectiveTo",
           (SELECT min(s."effectiveFrom") FROM public."RagDocument" s
             WHERE s."organizationId" = d."organizationId" AND s."supersedesId" = d."id"
               AND s."effectiveFrom" > d."effectiveFrom") AS next_from
      FROM public."RagDocument" d
     WHERE d."validDuring" IS NULL AND d."effectiveFrom" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public."RagFieldValue" f
                        WHERE f."organizationId" = d."organizationId" AND f."documentId" = d."id"
                          AND f."field" = 'validDuring' AND f."source" = 'backfill')
     ORDER BY d."effectiveFrom", d."id"
  LOOP
    upto := LEAST(r.next_from, r."effectiveTo" + 1);
    note := NULL;
    IF upto IS NOT NULL AND upto <= r."effectiveFrom" THEN
      rng := NULL;
      note := 'invalid: ends on or before it starts; left empty for the lineage review (S2.02)';
    ELSE
      rng := daterange(r."effectiveFrom", upto, '[)');
      BEGIN
        UPDATE public."RagDocument" SET "validDuring" = rng WHERE "id" = r."id";
      EXCEPTION WHEN exclusion_violation THEN
        note := 'overlap with an approved edition of the same work: left empty for the lineage review (S2.02)';
      END;
    END IF;
    INSERT INTO public."RagFieldValue" ("id", "organizationId", "documentId", "field", "value", "valueHash", "source", "extractedBy", "reviewStatus", "reviewNote")
    VALUES ('fv-' || md5(r."organizationId" || ':' || r."id" || ':validDuring:backfill'), r."organizationId", r."id", 'validDuring',
            to_jsonb(coalesce(rng::text, '[' || r."effectiveFrom" || ',' || coalesce(upto::text, '') || ')')),
            md5(coalesce(rng::text, r."effectiveFrom"::text || ':' || coalesce(upto::text, ''))), 'backfill', 'registry-v2-backfill', 'proposed', note)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;
