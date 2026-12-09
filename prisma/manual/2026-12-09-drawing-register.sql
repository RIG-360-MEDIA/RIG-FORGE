-- Drawing register and transmittals per project: sheets (A-101 ...) with their
-- revisions, and every transmittal with the revision of each sheet it carried
-- (lib/drawings/rules.ts). Revisions, transmittals and their items are
-- append-only records; sheets are editable.
--
-- Additive. Sandbox first (scripts/ops/apply-sandbox-sql.mjs), then production
-- with the owner's OK. Safe to run twice.

CREATE TABLE IF NOT EXISTS public."DrawingSheet" (
  "id"              TEXT PRIMARY KEY,
  "organizationId"  TEXT NOT NULL DEFAULT 'rig360',
  "projectId"       TEXT NOT NULL,
  "number"          TEXT NOT NULL,
  "title"           TEXT NOT NULL,
  "discipline"      TEXT,
  "currentRevision" TEXT,
  "status"          TEXT NOT NULL DEFAULT 'wip',
  "nasPath"         TEXT,
  "createdBy"       TEXT NOT NULL,
  "updatedBy"       TEXT NOT NULL,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "DrawingSheet_project_number_key" ON public."DrawingSheet"("projectId", "number");
CREATE INDEX IF NOT EXISTS "DrawingSheet_org_project_idx" ON public."DrawingSheet"("organizationId", "projectId");

CREATE TABLE IF NOT EXISTS public."DrawingRevision" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'rig360',
  "projectId"      TEXT NOT NULL,
  "sheetId"        TEXT NOT NULL,
  "code"           TEXT NOT NULL,
  "date"           DATE NOT NULL,
  "description"    TEXT,
  "nasPath"        TEXT,
  "createdBy"      TEXT NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "DrawingRevision_sheet_code_key" ON public."DrawingRevision"("sheetId", "code");
CREATE INDEX IF NOT EXISTS "DrawingRevision_org_project_idx" ON public."DrawingRevision"("organizationId", "projectId");

CREATE TABLE IF NOT EXISTS public."Transmittal" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'rig360',
  "projectId"      TEXT NOT NULL,
  "number"         TEXT NOT NULL,
  "date"           DATE NOT NULL,
  "toName"         TEXT NOT NULL,
  "toCompany"      TEXT,
  "purpose"        TEXT NOT NULL,
  "note"           TEXT,
  "acknowledgedOn" DATE,
  "createdBy"      TEXT NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "Transmittal_project_number_key" ON public."Transmittal"("projectId", "number");
CREATE INDEX IF NOT EXISTS "Transmittal_org_project_idx" ON public."Transmittal"("organizationId", "projectId");

CREATE TABLE IF NOT EXISTS public."TransmittalItem" (
  "id"             TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL DEFAULT 'rig360',
  "projectId"      TEXT NOT NULL,
  "transmittalId"  TEXT NOT NULL,
  "sheetId"        TEXT NOT NULL,
  "revision"       TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "TransmittalItem_transmittal_sheet_key" ON public."TransmittalItem"("transmittalId", "sheetId");
CREATE INDEX IF NOT EXISTS "TransmittalItem_org_project_idx" ON public."TransmittalItem"("organizationId", "projectId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DrawingSheet_status_valid' AND conrelid = 'public."DrawingSheet"'::regclass) THEN
    ALTER TABLE public."DrawingSheet" ADD CONSTRAINT "DrawingSheet_status_valid"
      CHECK ("status" IN ('wip', 'for_approval', 'for_construction', 'superseded', 'void'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Transmittal_purpose_valid' AND conrelid = 'public."Transmittal"'::regclass) THEN
    ALTER TABLE public."Transmittal" ADD CONSTRAINT "Transmittal_purpose_valid"
      CHECK ("purpose" IN ('for_approval', 'for_construction', 'for_information', 'for_tender'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Transmittal_number_format' AND conrelid = 'public."Transmittal"'::regclass) THEN
    ALTER TABLE public."Transmittal" ADD CONSTRAINT "Transmittal_number_format" CHECK ("number" ~ '^T-[0-9]{3,}$');
  END IF;
END $$;

-- Server access is the table owner (bypasses RLS); this closes the anon REST surface.
ALTER TABLE public."DrawingSheet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."DrawingRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Transmittal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TransmittalItem" ENABLE ROW LEVEL SECURITY;
