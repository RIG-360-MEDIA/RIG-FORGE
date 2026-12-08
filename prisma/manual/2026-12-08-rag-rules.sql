-- Rules database (gap D1, invariant I-4): numeric bylaw rules as data, each
-- row approved by a person and cited to a page, so an answer's figure comes
-- from a row, never from a model's reading of a table.
--
-- Plot area is stored in square metres as a numrange ('[150,250)': 150 up to
-- but not including 250; upper NULL = open top band). Road width in metres.
-- No extension needed: approved bands for the same case may not overlap,
-- enforced by a trigger (btree_gist would affect the shared database).
-- Approved rows are immutable: a change is a new row that supersedes it.
--
-- Sandbox first (public. -> dev_perm.), then production with the owner's OK.
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public."RuleTable" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'trijya',
  "documentId"     TEXT NOT NULL,                 -- RagDocument.id
  "pageFrom"       INTEGER NOT NULL,
  "pageTo"         INTEGER NOT NULL,
  "title"          TEXT,
  "parameterKinds" TEXT[] NOT NULL DEFAULT '{}',
  "notes"          TEXT,
  "reviewStatus"   TEXT NOT NULL DEFAULT 'proposed',
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public."Rule" (
  "id"               TEXT PRIMARY KEY,
  "organizationId"   TEXT NOT NULL DEFAULT 'trijya',
  "ruleTableId"      TEXT,
  "documentId"       TEXT NOT NULL,
  "parameter"        TEXT NOT NULL,
  "useType"          TEXT NOT NULL,              -- residential, commercial, ...
  "terrain"          TEXT,                       -- plains | hills | NULL (both)
  "plotAreaRange"    NUMRANGE,                   -- square metres; NULL = any plot
  "roadWidthRange"   NUMRANGE,                   -- metres; NULL = any road
  "otherConditions"  JSONB,
  "value"            NUMERIC,
  "valueText"        TEXT,                       -- when the rule is not one number ("as per NBC")
  "unitPrinted"      TEXT,
  "unitSi"           TEXT NOT NULL,              -- ratio | percent | m | count | storeys | none
  "page"             INTEGER NOT NULL,
  "bbox"             JSONB,
  "originalText"     TEXT NOT NULL,              -- the row as printed
  "originalLanguage" TEXT,
  "effectiveFrom"    DATE,
  "effectiveTo"      DATE,
  "supersedesRuleId" TEXT,
  "reviewStatus"     TEXT NOT NULL DEFAULT 'proposed',
  "reviewedBy"       TEXT,
  "reviewedAt"       TIMESTAMP(3),
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "Rule_lookup_idx" ON public."Rule"("documentId", "parameter", "useType", "reviewStatus");
CREATE INDEX IF NOT EXISTS "RuleTable_documentId_idx" ON public."RuleTable"("documentId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_parameter_valid' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_parameter_valid" CHECK ("parameter" IN
      ('far', 'ground_coverage', 'setback_front', 'setback_rear', 'setback_side1', 'setback_side2', 'height', 'floors', 'parking', 'other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_unit_valid' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_unit_valid" CHECK ("unitSi" IN ('ratio', 'percent', 'm', 'count', 'storeys', 'none'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_review_valid' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_review_valid" CHECK ("reviewStatus" IN ('proposed', 'approved', 'rejected', 'superseded'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_value_or_text' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_value_or_text" CHECK ("value" IS NOT NULL OR coalesce(length(trim("valueText")), 0) > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_sane_values' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_sane_values" CHECK (
      "value" IS NULL OR "value" >= 0 AND (
        ("parameter" = 'far' AND "value" <= 20) OR
        ("parameter" = 'ground_coverage' AND "value" <= 100) OR
        ("parameter" NOT IN ('far', 'ground_coverage'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Rule_terrain_valid' AND conrelid = 'public."Rule"'::regclass) THEN
    ALTER TABLE public."Rule" ADD CONSTRAINT "Rule_terrain_valid" CHECK ("terrain" IS NULL OR "terrain" IN ('plains', 'hills'));
  END IF;
END $$;

-- Approved rows: no overlapping bands for the same case and period, and no
-- edits to what they say.
CREATE OR REPLACE FUNCTION public.rule_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."reviewStatus" = 'approved' THEN
    IF NEW."value" IS DISTINCT FROM OLD."value" OR NEW."valueText" IS DISTINCT FROM OLD."valueText"
       OR NEW."plotAreaRange" IS DISTINCT FROM OLD."plotAreaRange" OR NEW."roadWidthRange" IS DISTINCT FROM OLD."roadWidthRange"
       OR NEW."parameter" IS DISTINCT FROM OLD."parameter" OR NEW."useType" IS DISTINCT FROM OLD."useType"
       OR NEW."terrain" IS DISTINCT FROM OLD."terrain" OR NEW."unitSi" IS DISTINCT FROM OLD."unitSi"
       OR NEW."documentId" IS DISTINCT FROM OLD."documentId" OR NEW."page" IS DISTINCT FROM OLD."page"
       OR NEW."originalText" IS DISTINCT FROM OLD."originalText" THEN
      RAISE EXCEPTION 'An approved rule cannot be edited; add a new row that supersedes it';
    END IF;
    IF NEW."reviewStatus" NOT IN ('approved', 'superseded') THEN
      RAISE EXCEPTION 'An approved rule can only become superseded';
    END IF;
  END IF;
  IF NEW."reviewStatus" = 'approved' THEN
    PERFORM pg_advisory_xact_lock(hashtext(NEW."documentId" || '|' || NEW."parameter" || '|' || NEW."useType"));
    -- A NULL range means "any", so it overlaps every band.
    IF EXISTS (
      SELECT 1 FROM "Rule" r
      WHERE r."id" <> NEW."id" AND r."reviewStatus" = 'approved'
        AND r."documentId" = NEW."documentId" AND r."parameter" = NEW."parameter" AND r."useType" = NEW."useType"
        AND (r."terrain" IS NULL OR NEW."terrain" IS NULL OR r."terrain" = NEW."terrain")
        AND (r."plotAreaRange" IS NULL OR NEW."plotAreaRange" IS NULL OR r."plotAreaRange" && NEW."plotAreaRange")
        AND (r."roadWidthRange" IS NULL OR NEW."roadWidthRange" IS NULL OR r."roadWidthRange" && NEW."roadWidthRange")
        AND daterange(r."effectiveFrom", r."effectiveTo", '[]') && daterange(NEW."effectiveFrom", NEW."effectiveTo", '[]')
    ) THEN
      RAISE EXCEPTION 'Overlaps an approved rule for the same document, parameter, use, terrain, plot band, road band and period';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "Rule_guard" ON public."Rule";
CREATE TRIGGER "Rule_guard" BEFORE INSERT OR UPDATE ON public."Rule"
  FOR EACH ROW EXECUTE FUNCTION public.rule_guard();

ALTER TABLE public."RuleTable" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Rule" ENABLE ROW LEVEL SECURITY;
