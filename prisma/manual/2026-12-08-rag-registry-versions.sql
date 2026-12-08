-- Document registry: real dates and version families (client brief 30 Nov
-- 2026, steps 1-2; gaps B7, I-5). Run AFTER 2026-12-08-rag-registry.sql.
--
-- dateSource says where effectiveFrom / year came from:
--   title_page           the document's own notification / G.O. / "w.e.f." date
--   gazette_ref          the gazette issue it was printed in
--   file_name_estimated  a date or year in the file name (estimate)
--   folder_estimated     a year in a folder name (estimate)
--   manual               set by a person
-- familyId groups the versions of one instrument (editions, and the G.O.s
-- and amendments to them); supersedesId points from a later edition to the
-- one it replaces; amendsId from an amendment / G.O. to the edition it
-- amends. status gains 'amended' (in force, but parts replaced by a later
-- G.O. or amendment). Links are machine PROPOSALS with evidence until a
-- person approves the row (reviewStatus); nothing here approves anything.
--
-- sourceUrl / publishedOn / downloadedAt: where and when a file came from
-- (brief step 1). The NAS crawler has no web source today, so they start
-- empty and are filled by hand or by a future web crawler.
--
-- Additive. Sandbox first (scripts/sandbox-apply-sql.ts rewrites public. to
-- dev_perm.), then production with the owner's OK, then nothing else: the
-- Prisma model already has these fields. Safe to run twice.

ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "dateSource"   TEXT;
ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "familyId"     TEXT;
ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "amendsId"     TEXT;
ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "sourceUrl"    TEXT;
ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "publishedOn"  DATE;
ALTER TABLE public."RagDocument" ADD COLUMN IF NOT EXISTS "downloadedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "RagDocument_familyId_idx" ON public."RagDocument"("familyId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_dateSource_valid' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_dateSource_valid" CHECK ("dateSource" IS NULL OR "dateSource" IN
      ('title_page', 'gazette_ref', 'file_name_estimated', 'folder_estimated', 'manual'));
  END IF;
  -- A date with no source is not allowed: every date says where it came from.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_date_has_source' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_date_has_source" CHECK (
      ("effectiveFrom" IS NULL AND "year" IS NULL) OR "dateSource" IS NOT NULL) NOT VALID;
  END IF;
  -- status gains 'amended'. Dropped and re-added with the wider list (same name).
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_status_valid' AND conrelid = 'public."RagDocument"'::regclass
             AND pg_get_constraintdef(oid) NOT LIKE '%amended%') THEN
    ALTER TABLE public."RagDocument" DROP CONSTRAINT "RagDocument_status_valid";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_status_valid' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_status_valid" CHECK ("status" IN ('draft', 'notified', 'amended', 'superseded', 'withdrawn', 'unknown'));
  END IF;
  -- A document never supersedes or amends itself.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagDocument_no_self_link' AND conrelid = 'public."RagDocument"'::regclass) THEN
    ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_no_self_link" CHECK (
      ("supersedesId" IS NULL OR "supersedesId" <> "id") AND ("amendsId" IS NULL OR "amendsId" <> "id"));
  END IF;
END $$;
