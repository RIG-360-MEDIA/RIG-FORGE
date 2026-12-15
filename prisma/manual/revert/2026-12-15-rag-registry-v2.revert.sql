-- Revert of 2026-12-15-rag-registry-v2.sql (plan AR2-14). Not in ORDER.txt:
-- applied by hand. Run the backfill revert first. Drops the v2 tables,
-- columns and constraints; the reviewStatus check goes back to the v1 list
-- (fails, and changes nothing, while a row is 'draft'). btree_gist stays
-- installed (an extension may be used by other objects; dropping it is a
-- separate decision).

DROP TABLE IF EXISTS public."RagTableReview";
DROP TABLE IF EXISTS public.page_quality;
DROP TABLE IF EXISTS public."RagCopyCluster";
DROP TABLE IF EXISTS public."RagFieldValue";
DROP FUNCTION IF EXISTS public.rag_field_value_one_approved();
DROP TABLE IF EXISTS public."RagWork";

ALTER TABLE public."RagDocument" DROP CONSTRAINT IF EXISTS "RagDocument_no_overlapping_in_force";
ALTER TABLE public."RagDocument" DROP CONSTRAINT IF EXISTS "RagDocument_inherits_no_self";
ALTER TABLE public."RagDocument" DROP CONSTRAINT IF EXISTS "RagDocument_amendsIds_no_self";
ALTER TABLE public."RagDocument" DROP CONSTRAINT IF EXISTS "RagDocument_validDuring_not_empty";
ALTER TABLE public."RagDocument" DROP CONSTRAINT IF EXISTS "RagDocument_instrumentKind_valid";
DROP INDEX IF EXISTS public."RagDocument_copyClusterId_idx";
DROP INDEX IF EXISTS public."RagDocument_workId_idx";
ALTER TABLE public."RagDocument" DROP COLUMN IF EXISTS "copyClusterId";
ALTER TABLE public."RagDocument" DROP COLUMN IF EXISTS "instrumentKind";
ALTER TABLE public."RagDocument" DROP COLUMN IF EXISTS "amendsIds";
ALTER TABLE public."RagDocument" DROP COLUMN IF EXISTS "validDuring";
ALTER TABLE public."RagDocument" DROP COLUMN IF EXISTS "workId";

ALTER TABLE public."RagDocument" DROP CONSTRAINT IF EXISTS "RagDocument_reviewStatus_valid";
ALTER TABLE public."RagDocument" ADD CONSTRAINT "RagDocument_reviewStatus_valid" CHECK ("reviewStatus" IN ('proposed', 'approved', 'rejected'));
