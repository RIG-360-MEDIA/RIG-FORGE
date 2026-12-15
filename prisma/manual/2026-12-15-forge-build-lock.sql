-- Plan ST0.02.04 (C-04): a t3 index build (S1.02, S2.07, S3.04, S6.07, E2 collections)
-- holds a row here from start to end, with a heartbeat. scripts/deploy-check.mjs refuses
-- a deploy while an unreleased row exists; a row with no heartbeat for 30 minutes is
-- reported as stale (cleared by hand after checking the build), never silently ignored.
-- No personal data. Additive; safe to run twice.

CREATE TABLE IF NOT EXISTS public."ForgeBuildLock" (
  "id"          TEXT PRIMARY KEY,
  "kind"        TEXT NOT NULL,
  "holder"      TEXT NOT NULL,
  "startedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "heartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "releasedAt"  TIMESTAMP(3)
);

CREATE INDEX IF NOT EXISTS "ForgeBuildLock_releasedAt_idx" ON public."ForgeBuildLock"("releasedAt");

ALTER TABLE public."ForgeBuildLock" ENABLE ROW LEVEL SECURITY;
