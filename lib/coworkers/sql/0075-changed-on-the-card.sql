-- The person changed the words on a card before they said yes. What was asked for first stays as it was, ended with the
-- reason 'edited'; a new request with their words takes its place and its step id. May run twice.
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "edited" text[];
ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "insteadOf" text;
