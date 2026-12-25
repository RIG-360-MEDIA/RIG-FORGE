-- Which version of the coworkers program began a job. When an answer looks odd later, this says which program gave it.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "engineVersion" text;
DO $$ BEGIN
  ALTER TABLE "CoworkerJob" ADD CONSTRAINT "CoworkerJob_engine_version_short" CHECK (length("engineVersion") <= 64);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
