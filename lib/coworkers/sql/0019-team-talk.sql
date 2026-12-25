-- As before, and: a helper's question to the coworker that leads is closed by its answer, without ever running anything.
CREATE OR REPLACE FUNCTION coworker_action_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."organizationId", NEW."jobId", NEW."tool", NEW."action", NEW."risk", NEW."args", NEW."hash", NEW."summary")
     IS DISTINCT FROM (OLD."id", OLD."organizationId", OLD."jobId", OLD."tool", OLD."action", OLD."risk", OLD."args", OLD."hash", OLD."summary") THEN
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
