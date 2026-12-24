-- What one run of a repeating job may cost and how long it may work. Set by the person; fixed on the run when it starts,
-- so changing it later changes the next run. It can only make the firm's own limits smaller. May run twice.
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "mostMicros" bigint CHECK ("mostMicros" > 0);
ALTER TABLE "CoworkerSchedule" ADD COLUMN IF NOT EXISTS "mostMinutes" integer CHECK ("mostMinutes" > 0);
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "mostMicros" bigint CHECK ("mostMicros" > 0);
ALTER TABLE "CoworkerJob" ADD COLUMN IF NOT EXISTS "mostMinutes" integer CHECK ("mostMinutes" > 0);
