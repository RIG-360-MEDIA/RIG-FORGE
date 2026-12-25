-- AI Coworkers: what a step opened or listed, so that the program can count what was really read. PROPOSAL (see 0001).
-- Safe to run twice.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "cover" jsonb;
