-- AI Coworkers: added tools, what the admin is told about them. PROPOSAL for the production session (see 0001). Safe to run twice.
-- What was taken out of the texts of a service, or left out, and why: [{ action, what }].
ALTER TABLE "CoworkerPlugin" ADD COLUMN IF NOT EXISTS "notes" jsonb NOT NULL DEFAULT '[]';
