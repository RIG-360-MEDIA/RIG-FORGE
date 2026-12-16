-- Edition lineage links (quality-fix T4; owner decision 16 Dec 2026, "ok to everything" and
-- "Hide them": program/decisions/2026-12-16-owner-hide-superseded-editions.md).
--
-- DATA CHANGE ("!" in ORDER.txt): applied only through the gated production SQL batch
-- (sandbox first, OWN-08, fresh dump, tested undo). Nothing is deleted. Each changed row gets
-- one "RagDocumentHistory" row (changedBy 't4-lineage-20261216', {field: [before, after]}),
-- which the undo (revert/2026-12-16-rag-edition-lineage.revert.sql) restores from.
-- Re-runnable: every write is guarded by the row's current value; a second run changes nothing.
-- Each row is matched by id AND file name: a row renamed since the 15 Dec export is left alone.
--
-- What it does, for 7 reviewed edition pairs (review and reasons:
-- program/evidence/QUALITY-FIX/T4/lineage-review.md; 5 candidate pairs rejected there):
--   1. the successor edition gets a family when it has none, and supersedesId when empty;
--   2. the older edition (and its same-content copies) gets status 'superseded' and the
--      successor's family, so the payload projection (lib/registry/payload.ts) marks it
--      superseded by the successor and search hides it (RAG_EDITION_POLICY);
--   3. the undated Guwahati 2014 bye-laws get the year of their name (file_name_estimated),
--      so they can be the family's dated edition in force.
-- After applying: re-sync the payloads (scripts/registry-sync-payload.ts; see lineage-review.md).

CREATE TEMP TABLE IF NOT EXISTS t4_edition_link (
  "olderId"        TEXT PRIMARY KEY,
  "olderFile"      TEXT NOT NULL,
  "newerId"        TEXT NOT NULL,
  "newerFile"      TEXT NOT NULL,
  "newFamily"      TEXT NOT NULL,
  "setsSupersedes" BOOLEAN NOT NULL,
  "reason"         TEXT NOT NULL
) ON COMMIT DROP;

INSERT INTO t4_edition_link VALUES
  ('cmxeodkm50080pg0zmj30hfvh', 'Uniform_byelaws_DCR.pdf', 'cmxeo7853001ipg0z1vxuam0t', 'UDCPR Updated 30.01.22 (1).pdf', 'fam-mh-udcpr-2020', true,
   'T4 lineage: Maharashtra Municipal Council standardised DCPR (2013, Feb 2018 compilation) replaced by UDCPR 2020 (updated 30.01.2022)'),
  ('cmxeo96hl003ipg0znbvu49ae', 'Building_Bye_Laws.pdf', 'cmxep2p27000pqx4hjfrekb1w', '2012-06-01-258-English.pdf', 'fam-mp-bvr-2012', true,
   'T4 lineage: MP Bhumi Vikas Rules 1984 replaced by MP Bhumi Vikas Rules 2012'),
  ('cmxeodmj50082pg0zcaknb0l6', 'Model Rajasthan Building By Law-2013.pdf', 'cmxeogs9c00bapg0zkk4nm7l5', 'unified building bye laws 2017.pdf', 'fam-rj-building-regulations', true,
   'T4 lineage: Model Rajasthan Building Regulations 2013 replaced by Rajasthan Unified Building Regulations 2017'),
  ('cmxeo8f6b002qpg0z595wquy2', '23-II-2.(G.O).pdf', 'cmxeoanbf0050pg0zcjoeks8q', 'TNCDRBR-2019 building bye laws.pdf', 'fam-tn-building-rules', true,
   'T4 lineage: Tamil Nadu 2010 development rules G.O. (Gazette 16.06.2010) replaced by TN Combined Development and Building Rules 2019'),
  ('cmxeoeegi008upg0zs0sdwlhq', 'Affordable Housing-EWS & LIG.pdf', 'cmxep2p260001qx4hmngup1u0', 'uttarpradesh bylaws.pdf', 'fam-up-bbl-2008', false,
   'T4 lineage: UP affordable housing (EWS/LIG) standards bye-law 2009 replaced by UP Building Construction and Development Byelaws 2025'),
  ('cmxeou8tl003sbg3w68r2rcb9', 'Affordable Housing-EWS & LIG.pdf', 'cmxep2p260001qx4hmngup1u0', 'uttarpradesh bylaws.pdf', 'fam-up-bbl-2008', false,
   'T4 lineage: same-content copy of the UP EWS/LIG bye-law 2009, replaced by UP Byelaws 2025'),
  ('cmxeor70v000ibg3wusf372ns', 'tbp Building Byelaws-2006.pdf', 'cmxeo83fj002epg0z56qdhfdw', 'GUWAHATI-BUILDING-CONSTRUCTION-BYELAWS-2014.pdf', 'fam-guwahati-building-bylaws', true,
   'T4 lineage: Guwahati revised building bye-laws 2006 (3rd ed. 2008) replaced by Guwahati Building Construction (Regulation) Bye-laws 2014'),
  ('cmxeocvbz007apg0z5duzidbc', 'CompoundingBye-Laws.pdf', 'cmxeosw9k002cbg3wbaop78rc', 'COMPOUNDING  awas vikas.pdf', 'fam-uk-compounding-amendment-2003', true,
   'T4 lineage: MDDA compounding bye-laws of the U.P. period (1998) replaced by the Uttaranchal compounding bye-laws 2003 (only its Dec 2003 amendment text is in the library)'),
  ('cmxep2p29001iqx4hd1w03ab8', 'SHAMAN_BYE_LAWS.pdf', 'cmxeosw9k002cbg3wbaop78rc', 'COMPOUNDING  awas vikas.pdf', 'fam-uk-compounding-amendment-2003', false,
   'T4 lineage: same-content copy of the MDDA U.P.-period compounding bye-laws, replaced by the Uttaranchal compounding bye-laws 2003')
ON CONFLICT ("olderId") DO NOTHING;

-- 1. Successor: family when it has none, supersedesId when empty (history first, before values).
INSERT INTO public."RagDocumentHistory" ("id", "organizationId", "documentId", "changedBy", "change", "reason")
SELECT 't4-lineage-20261216:' || n."id" || ':newer', n."organizationId", n."id", 't4-lineage-20261216',
       jsonb_strip_nulls(jsonb_build_object(
         'familyId', CASE WHEN n."familyId" IS NULL THEN jsonb_build_array(NULL::text, l."newFamily") END,
         'supersedesId', CASE WHEN n."supersedesId" IS NULL AND l."olderId" IS NOT NULL THEN jsonb_build_array(NULL::text, l."olderId") END)),
       'T4 lineage (owner decision 16 Dec 2026): successor edition of ' || l."olderFile"
FROM (SELECT DISTINCT ON ("newerId") "newerId", "newerFile", "newFamily",
             CASE WHEN "setsSupersedes" THEN "olderId" END AS "olderId", "olderFile"
      FROM t4_edition_link ORDER BY "newerId", "setsSupersedes" DESC, "olderId") l
JOIN public."RagDocument" n ON n."id" = l."newerId" AND n."fileName" = l."newerFile"
WHERE n."familyId" IS NULL OR (n."supersedesId" IS NULL AND l."olderId" IS NOT NULL)
ON CONFLICT ("id") DO NOTHING;

UPDATE public."RagDocument" n
SET "familyId"     = COALESCE(n."familyId", l."newFamily"),
    "supersedesId" = COALESCE(n."supersedesId", l."olderId"),
    "version"      = n."version" + 1,
    "updatedAt"    = CURRENT_TIMESTAMP
FROM (SELECT DISTINCT ON ("newerId") "newerId", "newerFile", "newFamily",
             CASE WHEN "setsSupersedes" THEN "olderId" END AS "olderId"
      FROM t4_edition_link ORDER BY "newerId", "setsSupersedes" DESC, "olderId") l
WHERE n."id" = l."newerId" AND n."fileName" = l."newerFile"
  AND (n."familyId" IS NULL OR (n."supersedesId" IS NULL AND l."olderId" IS NOT NULL));

-- 2. Older edition and its copies: superseded, in the successor's family.
INSERT INTO public."RagDocumentHistory" ("id", "organizationId", "documentId", "changedBy", "change", "reason")
SELECT 't4-lineage-20261216:' || o."id" || ':older', o."organizationId", o."id", 't4-lineage-20261216',
       jsonb_strip_nulls(jsonb_build_object(
         'status', CASE WHEN o."status" <> 'superseded' THEN jsonb_build_array(o."status", 'superseded') END,
         'familyId', CASE WHEN o."familyId" IS DISTINCT FROM n."familyId" THEN jsonb_build_array(o."familyId", n."familyId") END)),
       l."reason"
FROM t4_edition_link l
JOIN public."RagDocument" o ON o."id" = l."olderId" AND o."fileName" = l."olderFile"
JOIN public."RagDocument" n ON n."id" = l."newerId" AND n."fileName" = l."newerFile"
WHERE n."familyId" IS NOT NULL AND (o."status" <> 'superseded' OR o."familyId" IS DISTINCT FROM n."familyId")
ON CONFLICT ("id") DO NOTHING;

UPDATE public."RagDocument" o
SET "status"    = 'superseded',
    "familyId"  = n."familyId",
    "version"   = o."version" + 1,
    "updatedAt" = CURRENT_TIMESTAMP
FROM t4_edition_link l
JOIN public."RagDocument" n ON n."id" = l."newerId" AND n."fileName" = l."newerFile"
WHERE o."id" = l."olderId" AND o."fileName" = l."olderFile"
  AND n."familyId" IS NOT NULL AND (o."status" <> 'superseded' OR o."familyId" IS DISTINCT FROM n."familyId");

-- 3. Guwahati 2014 bye-laws: the year of the name, marked as an estimate.
INSERT INTO public."RagDocumentHistory" ("id", "organizationId", "documentId", "changedBy", "change", "reason")
SELECT 't4-lineage-20261216:' || d."id" || ':date', d."organizationId", d."id", 't4-lineage-20261216',
       jsonb_build_object('year', jsonb_build_array(NULL::int, 2014), 'dateSource', jsonb_build_array(d."dateSource", 'file_name_estimated')),
       'T4 lineage: undated successor edition dated from its file name (estimate)'
FROM public."RagDocument" d
WHERE d."id" = 'cmxeo83fj002epg0z56qdhfdw' AND d."fileName" = 'GUWAHATI-BUILDING-CONSTRUCTION-BYELAWS-2014.pdf'
  AND d."year" IS NULL AND d."effectiveFrom" IS NULL
ON CONFLICT ("id") DO NOTHING;

UPDATE public."RagDocument" d
SET "year" = 2014, "dateSource" = 'file_name_estimated', "version" = d."version" + 1, "updatedAt" = CURRENT_TIMESTAMP
WHERE d."id" = 'cmxeo83fj002epg0z56qdhfdw' AND d."fileName" = 'GUWAHATI-BUILDING-CONSTRUCTION-BYELAWS-2014.pdf'
  AND d."year" IS NULL AND d."effectiveFrom" IS NULL;
