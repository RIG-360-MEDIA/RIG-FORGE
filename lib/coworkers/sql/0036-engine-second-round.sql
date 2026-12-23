-- How many tools the job's model sees at once: fixed at the first run, like the room, so a second run shows the same.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "toolsAtOnce" integer CHECK ("toolsAtOnce" BETWEEN 1 AND 200);
-- A stronger model the person allowed for the moments when the job is stuck. Forge decides when, not the weaker model.
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "strongModelId" text;
