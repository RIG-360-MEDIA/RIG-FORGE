-- Step 3: editions registry (authority tree, works, expressions, relations, applicability).
-- Additive only: seven NEW objects, no existing table or column is touched. RagDocument stays the file register;
-- the only links into it are foreign keys from the new tables.
-- IDEMPOTENT: every statement is IF NOT EXISTS / OR REPLACE / guarded, so applying it twice, or applying it by hand
-- and later through scripts/ops/apply-manual-sql.mjs, changes nothing the second time.
-- Status and kind columns are TEXT with CHECK constraints (not Postgres enums) so they are easy to extend.
-- Every table: organizationId (like RagDocument), source (who/what loaded the row), loadedAt.
-- Order: sandbox first, then production with the owner's OK. Data is loaded separately (load_step3.py --commit).
--
-- ROLLBACK (new objects only):
--   DROP VIEW IF EXISTS public."RagRelationCrossState";
--   DROP TABLE IF EXISTS public."RagApplicability", public."RagRelation", public."RagExpressionDocument",
--                        public."RagExpression", public."RagWork", public."RagAuthority";

BEGIN;

-- 1. Authority tree: India > state/UT > development authority / city; central bodies hang off India.
CREATE TABLE IF NOT EXISTS public."RagAuthority" (
  "id"             TEXT PRIMARY KEY,                       -- 'IN', 'IN-UT', 'IN-UT:MDDA', 'IN:BIS'
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "parentId"       TEXT REFERENCES public."RagAuthority"("id"),
  "name"           TEXT NOT NULL,
  "type"           TEXT NOT NULL CHECK ("type" IN ('country','state','ut','authority','city')),
  "note"           TEXT,
  "evidence"       JSONB,
  "confidence"     TEXT CHECK ("confidence" IN ('high','medium','low')),
  "source"         TEXT NOT NULL DEFAULT 'step3',
  "loadedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("parentId" IS NULL) = ("id" = 'IN'))
);
CREATE INDEX IF NOT EXISTS "RagAuthority_parentId_idx" ON public."RagAuthority"("parentId");

-- 2. Work: one legal instrument (or lineage of one instrument) per authority.
CREATE TABLE IF NOT EXISTS public."RagWork" (
  "id"             TEXT PRIMARY KEY,                       -- 'work:IN-UT:uttarakhand-building-...'
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "authorityId"    TEXT NOT NULL REFERENCES public."RagAuthority"("id"),
  "stateCode"      TEXT NOT NULL,                          -- jurisdiction of the instrument; 'IN' for central
  "title"          TEXT NOT NULL,
  "familyIds"      TEXT[] NOT NULL DEFAULT '{}',           -- existing RagDocument.familyId values
  "inLibrary"      BOOLEAN NOT NULL DEFAULT true,          -- false: only pending editions are known
  "evidence"       JSONB,
  "confidence"     TEXT CHECK ("confidence" IN ('high','medium','low')),
  "source"         TEXT NOT NULL DEFAULT 'step3',
  "loadedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "RagWork_authorityId_idx" ON public."RagWork"("authorityId");

-- 3. Expression: one edition / content unit of a work.
CREATE TABLE IF NOT EXISTS public."RagExpression" (
  "id"                   TEXT PRIMARY KEY,                 -- 'exp:<short doc id>' or 'exp:pending:<state>:<n>'
  "organizationId"       TEXT NOT NULL DEFAULT 'trijya',
  "workId"               TEXT NOT NULL REFERENCES public."RagWork"("id"),
  "authorityId"          TEXT NOT NULL REFERENCES public."RagAuthority"("id"),   -- issuer
  "scopeAuthorityId"     TEXT NOT NULL REFERENCES public."RagAuthority"("id"),   -- where it applies
  "kind"                 TEXT NOT NULL CHECK ("kind" IN ('base','amendment','consolidated','translation','model','code',
                           'master_plan','zoning','order','circular','guidance','gazette','bill','other','draft')),
  "title"                TEXT NOT NULL,
  "editionDate"          TEXT,                             -- ISO date or partial (YYYY, YYYY-MM)
  "editionDatePrecision" TEXT NOT NULL DEFAULT 'none' CHECK ("editionDatePrecision" IN ('day','month','year','none')),
  "editionDateSource"    TEXT,
  "language"             TEXT,
  "inLibrary"            BOOLEAN NOT NULL DEFAULT true,
  "flag"                 TEXT,                             -- 'not in library' for pending editions
  "status"               TEXT NOT NULL CHECK ("status" IN ('in_force','in_force_amended','superseded','historical',
                           'draft','model_only','not_applicable','unknown')),
  "statusRegistry"       TEXT,                             -- RagDocument.status of the canonical document
  "statusBasis"          TEXT,
  "statusGrade"          TEXT NOT NULL CHECK ("statusGrade" IN ('fact','claim','n/a')),
  "statusEvidence"       JSONB,
  "taintedBySpotCheck"   TEXT,                             -- non-null: cites a failed spot-check row; forces claim
  "familyId"             TEXT,
  "canonicalDocumentId"  TEXT REFERENCES public."RagDocument"("id"),
  "processingStatus"     TEXT NOT NULL DEFAULT 'text_ready' CHECK ("processingStatus" IN ('text_ready','pending_ocr',
                           'pending_font_conversion','partial_ocr_needed','no_pdf','not_ingested')),
  "officialUrl"          TEXT,
  "urlClass"             TEXT CHECK ("urlClass" IN ('official','third_party','none')),
  "sourceNote"           TEXT,
  "asOfRole"             TEXT,                             -- principal / amendment / draft_ignore / superseded / ...
  "priority"             INTEGER,                          -- pending editions: 1 = SP 7:2026 first
  "needsHuman"           BOOLEAN NOT NULL DEFAULT false,
  "evidence"             JSONB,
  "confidence"           TEXT CHECK ("confidence" IN ('high','medium','low')),
  "source"               TEXT NOT NULL DEFAULT 'step3',
  "loadedAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("inLibrary" OR "canonicalDocumentId" IS NULL),
  CHECK ("inLibrary" OR "flag" = 'not in library')
);
CREATE INDEX IF NOT EXISTS "RagExpression_workId_idx" ON public."RagExpression"("workId");
CREATE INDEX IF NOT EXISTS "RagExpression_authorityId_status_idx" ON public."RagExpression"("authorityId","status");
CREATE INDEX IF NOT EXISTS "RagExpression_canonicalDocumentId_idx" ON public."RagExpression"("canonicalDocumentId");

-- 3b. Every registry document sits in exactly one expression (UNIQUE on documentId).
CREATE TABLE IF NOT EXISTS public."RagExpressionDocument" (
  "expressionId"     TEXT NOT NULL REFERENCES public."RagExpression"("id"),
  "documentId"       TEXT NOT NULL REFERENCES public."RagDocument"("id"),
  "organizationId"   TEXT NOT NULL DEFAULT 'trijya',
  "role"             TEXT NOT NULL CHECK ("role" IN ('canonical','copy_byte_identical','part')),
  "sha256"           TEXT,
  "language"         TEXT,
  "pages"            INTEGER,
  "textLayer"        TEXT,
  "processingStatus" TEXT NOT NULL,
  "source"           TEXT NOT NULL DEFAULT 'step3',
  "loadedAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("expressionId","documentId"),
  CONSTRAINT "RagExpressionDocument_documentId_key" UNIQUE ("documentId")
);

-- 4. Relation: typed, evidenced edge between expressions.
-- amends / replaces / draft_of / translation_of / consolidates point from the newer or derived expression
-- to the older or source one; same_content_as is stored once with from < to.
CREATE TABLE IF NOT EXISTS public."RagRelation" (
  "id"                 TEXT PRIMARY KEY,
  "organizationId"     TEXT NOT NULL DEFAULT 'trijya',
  "type"               TEXT NOT NULL CHECK ("type" IN ('amends','replaces','consolidates','draft_of','translation_of','same_content_as')),
  "fromExpressionId"   TEXT NOT NULL REFERENCES public."RagExpression"("id"),
  "toExpressionId"     TEXT NOT NULL REFERENCES public."RagExpression"("id"),
  "grade"              TEXT NOT NULL CHECK ("grade" IN ('fact','claim')),
  "confidence"         TEXT NOT NULL CHECK ("confidence" IN ('high','medium','low')),
  "basis"              TEXT[] NOT NULL,
  "evidence"           JSONB NOT NULL CHECK (jsonb_typeof("evidence") = 'array' AND jsonb_array_length("evidence") > 0),
  "targetMatch"        TEXT,
  "taintedBySpotCheck" BOOLEAN NOT NULL DEFAULT false,
  "notes"              TEXT,
  "source"             TEXT NOT NULL DEFAULT 'step3',
  "loadedAt"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("fromExpressionId" <> "toExpressionId"),
  CHECK ("grade" = 'claim' OR "confidence" IN ('high','medium')),
  CHECK (NOT "taintedBySpotCheck" OR "grade" = 'claim'),
  CONSTRAINT "RagRelation_type_from_to_key" UNIQUE ("type","fromExpressionId","toExpressionId")
);
CREATE INDEX IF NOT EXISTS "RagRelation_fromExpressionId_type_idx" ON public."RagRelation"("fromExpressionId","type");
CREATE INDEX IF NOT EXISTS "RagRelation_toExpressionId_type_idx" ON public."RagRelation"("toExpressionId","type");

-- A state's rules are never superseded or amended by another state's. This view must stay empty.
CREATE OR REPLACE VIEW public."RagRelationCrossState" AS
SELECT r."id", r."type", f."authorityId" AS "fromAuthority", t."authorityId" AS "toAuthority"
FROM public."RagRelation" r
JOIN public."RagExpression" f ON f."id" = r."fromExpressionId"
JOIN public."RagExpression" t ON t."id" = r."toExpressionId"
JOIN public."RagWork" fw ON fw."id" = f."workId"
JOIN public."RagWork" tw ON tw."id" = t."workId"
WHERE r."type" IN ('replaces','amends','consolidates','draft_of')
  AND fw."stateCode" <> tw."stateCode" AND fw."stateCode" <> 'IN' AND tw."stateCode" <> 'IN';

-- 5. Applicability: as-of resolution per authority. One row per (authority, work, expression, role, asOf).
CREATE TABLE IF NOT EXISTS public."RagApplicability" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "authorityId"    TEXT NOT NULL REFERENCES public."RagAuthority"("id"),
  "workId"         TEXT REFERENCES public."RagWork"("id"),
  "expressionId"   TEXT REFERENCES public."RagExpression"("id"),
  "role"           TEXT NOT NULL CHECK ("role" IN ('principal','amendment','pending_amendment','pending_latest_edition',
                     'draft_ignore','superseded_do_not_use','unknown_status','model_fallback','nbc_withdrawn','nbc_successor_pending')),
  "ordinal"        INTEGER NOT NULL DEFAULT 0,
  "asOf"           DATE NOT NULL,
  "note"           TEXT,
  "evidence"       JSONB,
  "confidence"     TEXT CHECK ("confidence" IN ('high','medium','low')),
  "source"         TEXT NOT NULL DEFAULT 'step3',
  "loadedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RagApplicability_auth_work_expr_role_asOf_key" UNIQUE ("authorityId","workId","expressionId","role","asOf")
);
CREATE INDEX IF NOT EXISTS "RagApplicability_authorityId_asOf_role_idx" ON public."RagApplicability"("authorityId","asOf","role");

-- Same belt-and-braces as prisma/rls/enable-rls-all.sql: Prisma connects as owner (bypasses RLS); this only closes
-- the anon/authenticated REST surface. Idempotent.
ALTER TABLE public."RagAuthority"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RagWork"               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RagExpression"         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RagExpressionDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RagRelation"           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RagApplicability"      ENABLE ROW LEVEL SECURITY;

COMMIT;
