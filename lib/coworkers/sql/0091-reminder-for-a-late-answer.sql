-- An answer that did not come in time: "Write a reminder" starts one job. Kept here, so a second press gives the same job.
-- May run twice.
ALTER TABLE "CoworkerReplyWait" ADD COLUMN IF NOT EXISTS "nudgeJobId" text;
