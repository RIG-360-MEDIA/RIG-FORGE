-- A sealed record of every step of a file, legal holds, and people putting things right.

-- 9. EVIDENCE: a chain per file. Steps are written by the database itself or by a person with a signed pass. The number of steps and the last seal are copied outside this database daily; only that copy shows a cut tail.
-- UNLOGGED for the same reason as pass_key. Old chains can be checked only with the key file.
CREATE UNLOGGED TABLE seal_key (
  k int PRIMARY KEY,
  secret text NOT NULL
);

-- its own key, numbered, so a changed password does not break old chains
CREATE TABLE custody (
  hash text,
  n int,
  k int NOT NULL,
  what text NOT NULL,
  who text NOT NULL,
  at timestamptz NOT NULL,
  seal text NOT NULL,
  PRIMARY KEY (hash, n)
);

CREATE FUNCTION seal_of (
  c custody,
  b text
)
  RETURNS text
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    encode(sha256 (convert_to(secret || encode(sha256 (convert_to(secret || jsonb_build_array(b, c.hash, c.n,
      c.k, c.what, c.who, extract(epoch FROM c.at))::text, 'UTF8')), 'hex'),
      'UTF8')), 'hex')
  FROM
    seal_key
  WHERE
    k = c.k
$$;

CREATE FUNCTION log_step (
  h text,
  w text,
  u text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  c custody;
  b custody;
BEGIN
  PERFORM
    pg_advisory_xact_lock(78, hashtext(h));
  SELECT
    * INTO b
  FROM
    custody
  WHERE
    hash = h
  ORDER BY
    n DESC
  LIMIT 1;
  c.hash := h;
  c.n := COALESCE(b.n, 0) + 1;
  c.k := (
    SELECT
      max(k)
    FROM
      seal_key);
  c.what := w;
  c.who := u;
  c.at := clock_timestamp();
  c.seal := seal_of (c, COALESCE(b.seal, 'start'));
  INSERT INTO custody
  SELECT
    c.*;
END
$$;

CREATE FUNCTION custody_fixed ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'the custody log is never changed';
END
$$;

CREATE TRIGGER custody_fixed
  BEFORE UPDATE OR DELETE ON custody
  FOR EACH ROW
  EXECUTE FUNCTION custody_fixed ();

CREATE TRIGGER custody_cut
  BEFORE TRUNCATE ON custody
  EXECUTE FUNCTION custody_fixed ();

CREATE FUNCTION custody_ok (
  h text,
  steps int DEFAULT NULL,
  last_seal text DEFAULT NULL
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT
    COALESCE(bool_and(x.good), FALSE)
    AND (steps IS NULL
      OR EXISTS (
        SELECT
          1
        FROM
          custody
        WHERE
          hash = h
          AND n = steps
          AND seal = last_seal))
  FROM (
    SELECT
      seal = seal_of (ROW (c.hash, c.n, c.k, c.what, c.who, c.at, c.seal)::custody, COALESCE(lag(seal) OVER w, 'start'))
      AND n = row_number() OVER w AS good
      FROM
        custody c
      WHERE
        hash = h
WINDOW w AS (ORDER BY n)) x
$$;

CREATE FUNCTION auto_log ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  s text := 'login:' || SESSION_USER;
BEGIN
  IF TG_TABLE_NAME = 'item_version' THEN
    PERFORM
      log_step (NEW.hash, CASE WHEN TG_OP = 'INSERT' THEN
          'received'
        ELSE
          'status ' || NEW.status
        END, s);
  ELSIF TG_TABLE_NAME = 'reading' THEN
    PERFORM
      log_step (NEW.hash, 'read by ' || NEW.reader || ' ' || NEW.reader_version, s);
  ELSIF TG_TABLE_NAME = 'erased' THEN
    PERFORM
      log_step (NEW.hash, 'erased', NEW.by_who);
  ELSE
    PERFORM
      log_step (v.hash, CASE WHEN NEW.deleted_at IS NULL THEN
          'came back'
        ELSE
          'removed: ' || COALESCE(NEW.deleted_by, '')
        END, s)
    FROM ( SELECT DISTINCT
        hash
      FROM
        item_version
      WHERE
        item_id = NEW.id) v;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER auto_log
  AFTER INSERT ON item_version
  FOR EACH ROW
  EXECUTE FUNCTION auto_log ();

CREATE TRIGGER auto_log2
  AFTER UPDATE OF status ON item_version
  FOR EACH ROW
  WHEN (OLD.status <> NEW.status)
  EXECUTE FUNCTION auto_log ();

CREATE TRIGGER auto_log
  AFTER INSERT ON reading
  FOR EACH ROW
  EXECUTE FUNCTION auto_log ();

CREATE TRIGGER auto_log
  AFTER INSERT ON erased
  FOR EACH ROW
  EXECUTE FUNCTION auto_log ();

CREATE TRIGGER auto_log
  AFTER UPDATE OF deleted_at ON item
  FOR EACH ROW
  WHEN (OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION auto_log ();

-- a legal hold, or a keeping time set by law, stops erase and removal. Both cover everything inside.
CREATE TABLE hold (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id bigint NOT NULL,
  item_title text NOT NULL,
  why text NOT NULL,
  who text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_by text,
  ended_why text
);

CREATE INDEX ON hold (item_id)
WHERE
  ended_at IS NULL;

-- rows stay for ever
CREATE FUNCTION up_of (
  i bigint
)
  RETURNS TABLE (
      id bigint
)
  LANGUAGE sql
  STABLE
  AS $$
  WITH RECURSIVE up AS (
    SELECT
      x.id,
      x.parent_item
    FROM
      item x
    WHERE
      x.id = i
    UNION
    SELECT
      x.id,
      x.parent_item
    FROM
      item x
      JOIN up ON x.id = up.parent_item
)
  SELECT
    up.id
  FROM
    up
$$;

CREATE FUNCTION down_of (
  i bigint
)
  RETURNS TABLE (
      id bigint
)
  LANGUAGE sql
  STABLE
  AS $$
  WITH RECURSIVE t AS (
    SELECT
      i id
    UNION
    SELECT
      c.id
    FROM
      item c
      JOIN t ON c.parent_item = t.id
)
  SELECT
    id
  FROM
    t
$$;

CREATE OR REPLACE FUNCTION held (
  i bigint
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT
    EXISTS (
      SELECT
        1
      FROM
        hold
      WHERE
        ended_at IS NULL
        AND (item_id IN (
            SELECT
              id
            FROM
              up_of (i))
            OR item_id IN (
              SELECT
                id
              FROM
                down_of (i))))
$$;

CREATE FUNCTION keep_it ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF held (OLD.id) THEN
    RAISE EXCEPTION 'a legal hold is on this';
  END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      item_care
    WHERE
      item_id IN (
        SELECT
          id
        FROM
          up_of (OLD.id))
        AND keep_until > CURRENT_DATE) THEN
    RAISE EXCEPTION 'the law says keep this longer';
END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER keep_it
  BEFORE DELETE ON item
  FOR EACH ROW
  EXECUTE FUNCTION keep_it ();

-- 10. PEOPLE put things right. Every step needs a signed pass and is logged.
CREATE FUNCTION log_item (
  i bigint,
  w text,
  u text
)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT
    log_step (hash, w, u)
  FROM ( SELECT DISTINCT
      hash
    FROM
      item_version
    WHERE
      item_id = i
    ORDER BY
      HASH) x
$$;

CREATE FUNCTION set_hold (
  pass text,
  i bigint,
  w text
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  n bigint;
BEGIN
  INSERT INTO hold (
    item_id,
    item_title,
    why,
    who)
  SELECT
    id,
    title,
    w,
    u
  FROM
    item
  WHERE
    id = i
  RETURNING
    id INTO STRICT n;
  PERFORM
    log_item (i, 'legal hold ' || n || ': ' || w, u);
  RETURN n;
END
$$;

CREATE FUNCTION end_hold (
  pass text,
  h_id bigint,
  w text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  h hold;
BEGIN
  SELECT
    * INTO STRICT h
  FROM
    hold
  WHERE
    id = h_id
    AND ended_at IS NULL
  FOR UPDATE;
  IF h.who = u THEN
    RAISE EXCEPTION 'a second person must end a hold';
  END IF;
  IF COALESCE(w, '')='' THEN
    RAISE EXCEPTION 'say why';
  END IF;
  UPDATE
    hold
  SET
    ended_at = now(),
    ended_by = u,
    ended_why = w
  WHERE
    id = h_id;
  PERFORM
    log_item (h.item_id, 'hold ' || h_id || ' ended: ' || w, u);
  UPDATE
    item i
  SET
    deleted_at = now(),
    deleted_by = 'sweep'
  WHERE
    i.id IN (
      SELECT
        id
      FROM
        down_of (h.item_id))
    AND i.deleted_at IS NULL
    AND NOT held (i.id)
    AND EXISTS (
      SELECT
        1
      FROM
        item_place p
      WHERE
        p.item_id = i.id)
    AND NOT EXISTS (
      SELECT
        1
      FROM
        item_place p
      WHERE
        p.item_id = i.id
        AND p.gone_at IS NULL);
END
$$;

CREATE TABLE two_people (
  item_id bigint REFERENCES item ON DELETE CASCADE,
  label text,
  until date,
  take_off boolean NOT NULL,
  who text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, label)
);

CREATE FUNCTION fix_care (
  pass text,
  i bigint,
  l text,
  until date DEFAULT NULL,
  take_off boolean DEFAULT FALSE
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  IF until > CURRENT_DATE + interval '40 years' THEN
    RAISE EXCEPTION 'keeping time is too long to be true';
  END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      item_care
    WHERE
      item_id = i
      AND label = l
      AND keep_until > CURRENT_DATE
      AND (take_off
        OR until < keep_until))
    AND NOT EXISTS (
      SELECT
        1
      FROM
        two_people t
      WHERE
        t.item_id = i
        AND t.label = l
        AND t.who <> u
        AND t.take_off = fix_care.take_off
        AND t.until IS NOT DISTINCT FROM fix_care.until
        AND t.at > now() - interval '7 days') THEN
    INSERT INTO two_people
    VALUES (
      i,
      l,
      until,
      take_off,
      u)
  ON CONFLICT (
    item_id,
    label)
    DO UPDATE SET
      until = EXCLUDED.until,
      take_off = EXCLUDED.take_off,
      who = u,
      at = now();
  PERFORM
    log_item (i, 'asked to shorten or remove ' || l, u);
  RETURN 'a second person must agree';
END IF;
  DELETE FROM two_people
  WHERE item_id = i
    AND label = l;
  IF take_off THEN
    UPDATE
      WORK
    SET
      state = 'waiting',
      tries = 0,
      not_before = now(),
      token = NULL
    WHERE
      hash IN (
        SELECT
          hash
        FROM
          item_version
        WHERE
          item_id = i);
    DELETE FROM item_care
    WHERE item_id = i
      AND label = l;
  ELSE
    INSERT INTO item_care
    VALUES (
      i,
      l,
      u,
      until)
  ON CONFLICT (
    item_id,
    label)
    DO UPDATE SET
      keep_until = COALESCE(EXCLUDED.keep_until, item_care.keep_until),
      given_by = CASE WHEN EXCLUDED.keep_until IS NULL THEN
        item_care.given_by
      ELSE
        u
      END;
  END IF;
  PERFORM
    log_item (i, CASE WHEN take_off THEN
        'label off: '
      ELSE
        'label: '
      END || l || COALESCE(' until ' || until, ''), u);
  RETURN 'done';
END
$$;

CREATE FUNCTION fix_revision (
  pass text,
  i bigint,
  g text,
  o int,
  r text DEFAULT NULL
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  UPDATE
    item
  SET
    rev_group = g,
    rev_order = o,
    role = COALESCE(r, role)
  WHERE
    id = i;
  PERFORM
    log_item (i, 'revision ' || COALESCE(g || ' ' || o, 'none'), u);
END
$$;

CREATE FUNCTION trust_recipe (
  pass text,
  r_id bigint,
  m text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  PERFORM
    checker (pass);
  IF m IN ('from_file', 'measured') THEN
    IF (
      SELECT
        model
      FROM
        recipe
      WHERE
        id = r_id) IS DISTINCT FROM 'none' THEN
      RAISE EXCEPTION 'an AI model can never be a source of facts; a plain reader must say model = none';
    END IF;
    IF EXISTS (
      SELECT
        1
      FROM
        seen
      WHERE
        recipe_id = r_id) THEN
    RAISE EXCEPTION 'already used; make a new recipe';
  END IF;
END IF;
  UPDATE
    recipe
  SET
    made = m
  WHERE
    id = r_id;
END
$$;

-- trust can be taken away at any time, and counts at once
CREATE FUNCTION set_kind (
  pass text,
  h text,
  f text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  UPDATE
    original
  SET
    format_id = f
  WHERE
    hash = h;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no such file';
  END IF;
  PERFORM
    log_step (h, 'kind set to ' || f, u);
END
$$;

CREATE FUNCTION release_file (
  pass text,
  h text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  UPDATE
    original
  SET
    state = 'waiting'
  WHERE
    hash = h
    AND state = 'quarantined';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no such file in quarantine';
  END IF;
  UPDATE
    WORK
  SET
    state = 'waiting',
    tries = 0,
    not_before = now(),
    token = NULL
  WHERE
    hash = h;
  PERFORM
    log_step (h, 'released', u);
END
$$;

CREATE FUNCTION add_note (
  pass text,
  i bigint,
  words text,
  sp bigint DEFAULT NULL
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
  n bigint;
BEGIN
  IF NOT can_item (me, i) THEN
    RAISE EXCEPTION 'no such item';
  END IF;
  INSERT INTO note (
    item_id,
    body,
    who,
    spot_id)
  VALUES (
    i,
    words,
    (
      SELECT
        x
      FROM
        unnest(me) x
      WHERE
        x LIKE 'user:%'
      LIMIT 1),
    (
      SELECT
        s.id
      FROM
        spot s
        JOIN reading r ON r.id = s.reading_id
        JOIN item_version v ON v.hash = r.hash
      WHERE
        s.id = sp
        AND v.item_id = i
      LIMIT 1))
RETURNING
  id INTO n;
  RETURN n;
END
$$;

CREATE FUNCTION set_state (
  h text,
  f text,
  s text,
  n text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  o original;
BEGIN
  SELECT
    * INTO STRICT o
  FROM
    original
  WHERE
    hash = h;
  IF o.state = 'quarantined' THEN
    RAISE EXCEPTION 'only a person may release this';
  END IF;
  IF o.format_id <> f AND (
    SELECT
      care
    FROM
      format
    WHERE
      id = o.format_id) IS NOT NULL THEN
    RAISE EXCEPTION 'only a person may change the kind of a careful file';
  END IF;
  IF s = 'ok' AND EXISTS (
    SELECT
      1
    FROM
      reading r
    WHERE
      r.hash = h AND r.live AND NOT tally_ok (r.id)) THEN
    s := 'partial';
    n := 'objects read do not match the separate count';
  END IF;
  UPDATE
    original
  SET
    format_id = f,
    state = s,
    state_note = n
  WHERE
    hash = h;
  IF NOT words_ok (h) THEN
    UPDATE
      original
    SET
      state_note = NULL
    WHERE
      hash = h;
  END IF;
  IF s = 'quarantined' THEN
    PERFORM
      log_step (h, 'put in quarantine', 'login:' || SESSION_USER);
  END IF;
END
$$;
