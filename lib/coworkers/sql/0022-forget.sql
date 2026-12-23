-- AI Coworkers: forgetting for real. PROPOSAL (see 0001). Safe to run twice.
-- One secret per firm, made by the program. With it a sum of a word can be compared, but not turned back into the word.
CREATE TABLE IF NOT EXISTS "CoworkerMemoryKey" (
  "organizationId" text NOT NULL PRIMARY KEY,
  "secret"         text NOT NULL
);

-- What was forgotten, without its words: only keyed sums, so it is not learned again and late copies can still be wiped.
CREATE TABLE IF NOT EXISTS "CoworkerForgotten" (
  "id"             text        NOT NULL PRIMARY KEY,
  "organizationId" text        NOT NULL,
  "scope"          text        NOT NULL CHECK ("scope" IN ('me','project','firm')),
  "userId"         text        NOT NULL,
  "projectId"      text,
  "subject"        text        NOT NULL,
  -- values: numbers, addresses and names. rare: words this person hardly uses elsewhere. words: all that say something.
  "values"         text[]      NOT NULL,
  "rare"           text[]      NOT NULL,
  "words"          text[]      NOT NULL,
  "need"           integer     NOT NULL CHECK ("need" >= 1),
  -- Messages it was said in. Nothing is learned from them again.
  "sources"        text[]      NOT NULL DEFAULT '{}',
  "at"             timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS "CoworkerForgotten_of" ON "CoworkerForgotten" ("organizationId", "scope", "userId", "projectId");

-- Jobs that still have to be wiped: those at work are done when they end, so a second run of them reads the same until then.
CREATE TABLE IF NOT EXISTS "CoworkerForgetJob" (
  "organizationId" text    NOT NULL,
  "jobId"          text    NOT NULL REFERENCES "CoworkerJob" ("id") ON DELETE CASCADE,
  "forgottenId"    text    NOT NULL REFERENCES "CoworkerForgotten" ("id") ON DELETE CASCADE,
  -- This job was given the note, or it was said there: here one rare word is enough to know it by.
  "linked"         boolean NOT NULL,
  PRIMARY KEY ("jobId", "forgottenId")
);

ALTER TABLE "CoworkerAction" ADD COLUMN IF NOT EXISTS "wipedAt" timestamptz;

-- Is `new` the same as `old`, but for places where words were taken out? Nothing may be added or changed.
CREATE OR REPLACE FUNCTION coworker_only_wiped(old jsonb, new jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  k text;
  part text;
  rest text;
  at integer;
BEGIN
  IF old IS NOT DISTINCT FROM new THEN RETURN true; END IF;
  IF old IS NULL OR new IS NULL OR jsonb_typeof(old) <> jsonb_typeof(new) THEN RETURN false; END IF;
  IF jsonb_typeof(old) = 'object' THEN
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(old) x) IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(new) x) THEN RETURN false; END IF;
    FOR k IN SELECT jsonb_object_keys(old) LOOP
      IF NOT coworker_only_wiped(old -> k, new -> k) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  ELSIF jsonb_typeof(old) = 'array' THEN
    IF jsonb_array_length(old) <> jsonb_array_length(new) THEN RETURN false; END IF;
    FOR at IN 0 .. jsonb_array_length(old) - 1 LOOP
      IF NOT coworker_only_wiped(old -> at, new -> at) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  ELSIF jsonb_typeof(old) = 'string' THEN
    IF new #>> '{}' IN ('forgotten@example.invalid', 'https://example.invalid/forgotten') THEN RETURN true; END IF;
    IF strpos(new #>> '{}', '[forgotten]') = 0 THEN RETURN false; END IF;
    -- What is left must stand in the old text, in the same order.
    rest := old #>> '{}';
    FOREACH part IN ARRAY string_to_array(new #>> '{}', '[forgotten]') LOOP
      at := strpos(rest, part);
      IF part <> '' AND at = 0 THEN RETURN false; END IF;
      IF part <> '' THEN rest := substr(rest, at + length(part)); END IF;
    END LOOP;
    RETURN true;
  END IF;
  RETURN false;
END $$;

-- As before, and one exception: when the person has something forgotten, words may be taken out of an action that has
-- ended. What it was, its state and its sum stay, and nothing can be put in.
CREATE OR REPLACE FUNCTION coworker_action_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."organizationId", NEW."jobId", NEW."tool", NEW."action", NEW."risk", NEW."hash", NEW."fit")
     IS DISTINCT FROM (OLD."id", OLD."organizationId", OLD."jobId", OLD."tool", OLD."action", OLD."risk", OLD."hash", OLD."fit") THEN
    RAISE EXCEPTION 'an action cannot be changed after it was asked for';
  END IF;
  IF (NEW."args", NEW."summary", NEW."fitWhy") IS DISTINCT FROM (OLD."args", OLD."summary", OLD."fitWhy") AND NOT (
       NEW."wipedAt" IS NOT NULL AND NEW."wipedAt" IS DISTINCT FROM OLD."wipedAt" AND NEW."status" = OLD."status"
       AND OLD."status" IN ('done','failed','rejected','expired','cancelled','refused','unsure')
       AND coworker_only_wiped(OLD."args", NEW."args") AND coworker_only_wiped(to_jsonb(OLD."summary"), to_jsonb(NEW."summary"))
       AND coworker_only_wiped(to_jsonb(OLD."fitWhy"), to_jsonb(NEW."fitWhy"))) THEN
    RAISE EXCEPTION 'an action cannot be changed after it was asked for';
  END IF;
  IF OLD."wipedAt" IS NOT NULL AND NEW."wipedAt" IS NULL THEN
    RAISE EXCEPTION 'an action cannot be changed after it was asked for';
  END IF;
  IF NEW."status" = OLD."status" THEN RETURN NEW; END IF;
  IF NOT (
       (OLD."status" = 'waiting'  AND NEW."status" IN ('approved','rejected','expired','cancelled'))
    OR (OLD."status" = 'waiting'  AND NEW."status" = 'done' AND OLD."risk" = 'D' AND (OLD."tool" = 'person' OR (OLD."tool" = 'team' AND OLD."action" = 'question')))
    OR (OLD."status" = 'approved' AND NEW."status" IN ('running','expired','cancelled'))
    OR (OLD."status" = 'running'  AND NEW."status" IN ('done','failed','unsure','refused'))
    OR (OLD."status" = 'unsure'   AND NEW."status" IN ('done','failed'))
  ) THEN
    RAISE EXCEPTION 'action cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."tool" = 'person' AND NEW."status" IN ('approved','running') THEN
    RAISE EXCEPTION 'a question is answered, not approved';
  END IF;
  RETURN NEW;
END $$;
