-- The list of changes for the search index: one counter per file, one tick per file and index build.
--
-- Why a counter: two workers may hold old and new text of the same file at the same time. The index only takes a
-- text whose counter is higher than the one it has. Why per build: while a new build is made beside the one in use,
-- a change counts as done only for the build that has it.

CREATE TABLE index_file (
  hash text PRIMARY KEY,
  n bigint NOT NULL DEFAULT 1,
  at timestamptz NOT NULL DEFAULT now(),
  by_tx xid8 NOT NULL DEFAULT pg_current_xact_id()
);

CREATE INDEX ON index_file (at);

CREATE TABLE index_done (
  build_id bigint NOT NULL REFERENCES index_build ON DELETE CASCADE,
  hash text NOT NULL,
  n bigint NOT NULL,
  entries int NOT NULL CHECK (entries >= 0),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (build_id, hash)
);

-- Who is working on what. A worker that dies loses its claim after a while and another one takes over.
CREATE TABLE index_claim (
  build_id bigint NOT NULL REFERENCES index_build ON DELETE CASCADE,
  hash text NOT NULL,
  token uuid NOT NULL,
  until timestamptz NOT NULL,
  tries int NOT NULL DEFAULT 1,
  error text,
  PRIMARY KEY (build_id, hash)
);

-- Files that left the index completely. Too many in a week stops the worker until a person has looked.
CREATE TABLE index_emptied (
  build_id bigint NOT NULL REFERENCES index_build ON DELETE CASCADE,
  hash text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  ok_by text,
  PRIMARY KEY (build_id, hash)
);

-- The row lock on index_file makes changes to one file wait for each other, so no counter can be skipped.
-- Inside one transaction the counter moves once: all its changes become visible together.
CREATE FUNCTION count_change ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  INSERT INTO index_file AS f (hash)
  VALUES (NEW.hash)
ON CONFLICT (hash)
  DO UPDATE SET
    n = f.n + 1, at = now(), by_tx = pg_current_xact_id()
  WHERE
    f.by_tx <> pg_current_xact_id();
  RETURN NULL;
END
$$;

CREATE TRIGGER count_change
  AFTER INSERT ON index_job
  FOR EACH ROW
  EXECUTE FUNCTION count_change ();

CREATE FUNCTION index_open (b bigint)
  RETURNS bigint
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT
    count(*)
  FROM
    index_file f
    LEFT JOIN index_done d ON d.build_id = b
      AND d.hash = f.hash
  WHERE
    COALESCE(d.n, 0) < f.n
$$;

CREATE FUNCTION take_index (b bigint, how_many int, minutes int DEFAULT 10)
  RETURNS TABLE (hash text, n bigint, token uuid)
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM index_build WHERE id = b) THEN
    RAISE EXCEPTION 'no such build';
  END IF;
  RETURN QUERY
  WITH free AS (
    SELECT f.hash, f.n
    FROM index_file f
      LEFT JOIN index_done d ON d.build_id = b AND d.hash = f.hash
      LEFT JOIN index_claim c ON c.build_id = b AND c.hash = f.hash
    WHERE COALESCE(d.n, 0) < f.n
      AND (c.hash IS NULL OR (c.until < now() AND c.tries < 6))
    ORDER BY f.at
    LIMIT least(how_many, 500)
    FOR UPDATE OF f SKIP LOCKED),
  mine AS (
    INSERT INTO index_claim AS k (build_id, hash, token, until)
    SELECT b, free.hash, gen_random_uuid(), now() + make_interval(mins => minutes) FROM free
    ON CONFLICT ON CONSTRAINT index_claim_pkey DO UPDATE
      SET token = gen_random_uuid(), until = EXCLUDED.until, tries = k.tries + 1
      WHERE k.until < now()
    RETURNING k.hash, k.token)
  SELECT free.hash, free.n, mine.token FROM free JOIN mine ON mine.hash = free.hash;
END
$$;

-- Asked before a file is taken out of the index completely. False means: stop, a person must look.
CREATE FUNCTION index_may_empty (b bigint, h text)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  gone bigint;
  known bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(79, b::int);
  IF NOT EXISTS (SELECT 1 FROM index_done d WHERE d.build_id = b AND d.hash = h AND d.entries > 0) THEN
    RETURN TRUE;
  END IF;
  SELECT count(*) INTO gone
  FROM index_emptied e
  WHERE e.build_id = b AND e.at > now() - interval '7 days' AND e.ok_by IS NULL AND e.hash <> h;
  SELECT count(*) INTO known FROM index_done d WHERE d.build_id = b AND d.entries > 0;
  IF gone + 1 > 20 AND (gone + 1) * 20 > known + gone THEN
    RETURN FALSE;
  END IF;
  INSERT INTO index_emptied (build_id, hash) VALUES (b, h)
  ON CONFLICT (build_id, hash) DO UPDATE SET at = now(), ok_by = NULL;
  RETURN TRUE;
END
$$;

CREATE FUNCTION allow_emptying (pass text, b bigint)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  k bigint;
BEGIN
  UPDATE index_emptied SET ok_by = u WHERE build_id = b AND ok_by IS NULL;
  GET DIAGNOSTICS k = ROW_COUNT;
  DELETE FROM index_claim WHERE build_id = b AND error = 'brake';
  INSERT INTO review (what, what_id, decision, who) VALUES ('index_brake', b, 'let go', u);
  RETURN k;
END
$$;

-- Only the holder of the claim can tick a file off, and only up to the counter it has read.
CREATE FUNCTION finish_index (b bigint, h text, upto bigint, tok uuid, how_many int)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  DELETE FROM index_claim c WHERE c.build_id = b AND c.hash = h AND c.token = tok;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  INSERT INTO index_done AS d (build_id, hash, n, entries) VALUES (b, h, upto, how_many)
  ON CONFLICT (build_id, hash) DO UPDATE
    SET n = EXCLUDED.n, entries = EXCLUDED.entries, at = now()
    WHERE d.n <= EXCLUDED.n;
  UPDATE index_job j SET done_at = now()
  WHERE j.hash = h AND j.done_at IS NULL
    AND EXISTS (SELECT 1 FROM index_file f WHERE f.hash = h AND f.n = upto);
  RETURN TRUE;
END
$$;

CREATE FUNCTION fail_index (b bigint, h text, tok uuid, why text)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  UPDATE index_claim c
  SET error = left(why, 500), token = gen_random_uuid(),
    until = CASE WHEN why = 'brake' THEN 'infinity' ELSE now() + make_interval(secs => 15 * power(3, c.tries)) END
  WHERE c.build_id = b AND c.hash = h AND c.token = tok;
  RETURN FOUND;
END
$$;

-- "Look at this file again", used by the nightly compare. After a restore from an older copy the index may hold
-- higher counters than the database; "above" lifts the counter over what was found there, or the fix would be ignored.
CREATE FUNCTION index_again (hs text[], why text, above bigint[] DEFAULT NULL)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  k int;
BEGIN
  INSERT INTO index_job (hash, why) SELECT DISTINCT x, left(index_again.why, 60) FROM unnest(hs) x ORDER BY x;
  GET DIAGNOSTICS k = ROW_COUNT;
  UPDATE index_file f SET n = greatest(f.n, a.n + 1) FROM unnest(hs, above) a (hash, n) WHERE a.hash = f.hash AND a.n >= f.n;
  RETURN k;
END
$$;
