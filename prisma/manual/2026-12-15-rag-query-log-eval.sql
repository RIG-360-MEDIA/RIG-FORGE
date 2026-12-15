-- Plan S0.08 / 03 I-10 (RT1-02, RT2-07): signed eval traffic in RagQueryLog.
-- An eval row stores the question only as its SHA-256 and as age ciphertext
-- to the owner's public key ("question" is NULL); it never holds answer or
-- passage text (RagQueryLog never did). A CHECK makes a plaintext eval row
-- impossible at the database, whatever the app does.
--
-- Additive: new nullable/defaulted columns, "question" loses NOT NULL (old
-- rows all keep their text; normal rows must still have one, by the CHECK).
-- Sandbox first (scripts/ops/apply-manual-sql.mjs --schema dev_perm), then
-- production with the owner's OK (OWN-08). Safe to run twice.

ALTER TABLE public."RagQueryLog" ADD COLUMN IF NOT EXISTS "isEval" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public."RagQueryLog" ADD COLUMN IF NOT EXISTS "evalRunId" TEXT;
ALTER TABLE public."RagQueryLog" ADD COLUMN IF NOT EXISTS "questionSha256" TEXT;
ALTER TABLE public."RagQueryLog" ADD COLUMN IF NOT EXISTS "questionEnc" BYTEA;
ALTER TABLE public."RagQueryLog" ALTER COLUMN "question" DROP NOT NULL;

CREATE INDEX IF NOT EXISTS "RagQueryLog_isEval_createdAt_idx" ON public."RagQueryLog"("isEval", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RagQueryLog_eval_no_plaintext' AND conrelid = 'public."RagQueryLog"'::regclass) THEN
    ALTER TABLE public."RagQueryLog" ADD CONSTRAINT "RagQueryLog_eval_no_plaintext" CHECK (
      CASE WHEN "isEval"
        THEN "question" IS NULL AND "questionSha256" IS NOT NULL AND "questionEnc" IS NOT NULL
        ELSE "question" IS NOT NULL
      END);
  END IF;
END $$;
