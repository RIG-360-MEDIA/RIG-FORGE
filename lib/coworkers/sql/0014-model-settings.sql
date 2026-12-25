-- How each model wants to be asked: warmth, thinking, room for thinking. Checked by lib/coworkers/model-settings.ts.
-- Safe to run again. An empty value sends nothing, so the service uses its own defaults.
ALTER TABLE "CoworkerModel" ADD COLUMN IF NOT EXISTS "settings" jsonb NOT NULL DEFAULT '{}';
