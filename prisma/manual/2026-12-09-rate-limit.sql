-- Gap A9: shared rate-limit counters (lib/security/rate-limit.ts). One row per
-- key and clock window ('rag-answer:u:<user>:m<minute>'), so a restart or a
-- deploy no longer resets the limits and several app processes share them.
-- Rows past "expiresAt" are swept by the app. No personal data beyond a user
-- or company id inside the key. Additive; safe to run twice.

CREATE TABLE IF NOT EXISTS public."RateLimitCounter" (
  "key"       TEXT PRIMARY KEY,
  "count"     INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX IF NOT EXISTS "RateLimitCounter_expiresAt_idx" ON public."RateLimitCounter"("expiresAt");

ALTER TABLE public."RateLimitCounter" ENABLE ROW LEVEL SECURITY;
