-- Fields described by rows, real tables, cards, search views, the processing line, source sweeps.

-- ===== ORGANISING, ENRICHING, RUNNING, MEASURING
-- A. ANY KIND OF DATA: fields are described by rows, values are checked on write. No new table per client.
CREATE TABLE prop_def (
  item_type text REFERENCES item_type,
  name text,
  label text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('text', 'number', 'date', 'choice',
    'yesno', 'list')),
  unit text,
  choices text[],
  required boolean NOT NULL DEFAULT FALSE,
  can_filter boolean NOT NULL DEFAULT FALSE,
  PRIMARY KEY (item_type, name)
);

-- where each value came from, and how sure we are
CREATE TABLE prop_source (
  item_id bigint REFERENCES item ON DELETE CASCADE,
  name text,
  made_by text NOT NULL,
  sure real CHECK (sure BETWEEN 0 AND 1),
  page int,
  checked_by text,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, name)
);

CREATE FUNCTION check_props ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  k text;
  v jsonb;
  d prop_def;
BEGIN
  FOR k,
  v IN
  SELECT
    *
  FROM
    jsonb_each(NEW.details)
    LOOP
      SELECT
        * INTO d
      FROM
        prop_def
      WHERE
        item_type = NEW.type_id
        AND name = k;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'unknown field % for %', k, NEW.type_id;
      END IF;
      IF jsonb_typeof(v) <> (
        CASE d.kind
        WHEN 'number' THEN
          'number'
        WHEN 'yesno' THEN
          'boolean'
        WHEN 'list' THEN
          'array'
        ELSE
          'string'
        END) THEN
      RAISE EXCEPTION 'field % must be a %', k, d.kind;
      END IF;
      IF d.kind = 'date' THEN
        IF NOT v #>> '{}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
          RAISE EXCEPTION 'date % must be yyyy-mm-dd', k;
        END IF;
        PERFORM
          (v #>> '{}')::date;
      END IF;
      IF d.kind = 'choice' AND NOT COALESCE((v #>> '{}') = ANY (d.choices), FALSE) THEN
        RAISE EXCEPTION '% is not allowed for %', v, k;
      END IF;
    END LOOP;
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM prop_source p
    WHERE p.item_id = NEW.id
      AND NEW.details -> p.name IS DISTINCT FROM OLD.details -> p.name;
  END IF;
  RETURN NEW;
END
$$;

-- a changed value loses its old "checked by"
CREATE TRIGGER check_props
  BEFORE INSERT OR UPDATE OF details,
  type_id ON item
  FOR EACH ROW
  EXECUTE FUNCTION check_props ();

CREATE INDEX item_details ON item USING gin (details jsonb_path_ops);

-- B. TABLES AS REAL TABLES (bylaw tables, spreadsheets, lab results, price lists)
CREATE TABLE grid (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reading_id bigint NOT NULL REFERENCES reading ON DELETE CASCADE,
  piece_id bigint,
  title text,
  notes text,
  page_from int,
  page_to int,
  sheet text,
  hidden boolean NOT NULL DEFAULT FALSE,
  continues bigint,
  checks_passed boolean,
  problem text,
  UNIQUE (reading_id, id),
  FOREIGN KEY (reading_id, piece_id) REFERENCES piece (reading_id, id) ON DELETE CASCADE,
  FOREIGN KEY (reading_id, continues) REFERENCES grid (reading_id, id) ON DELETE SET NULL (continues)
);

CREATE INDEX ON grid (reading_id);

CREATE TABLE grid_col (
  grid_id bigint REFERENCES grid ON DELETE CASCADE,
  n int,
  header_path text[] NOT NULL,
  means text,
  unit text,
  samples text[],
  PRIMARY KEY (grid_id, n)
);

CREATE INDEX ON grid_col (means, grid_id);

CREATE TABLE grid_cell (
  grid_id bigint REFERENCES grid ON DELETE CASCADE,
  r int,
  c int,
  raw text NOT NULL,
  num numeric,
  rng numrange,
  day date,
  page int,
  box numeric[],
  doubt boolean NOT NULL DEFAULT FALSE,
  formula text,
  span_r int,
  span_c int,
  hidden boolean NOT NULL DEFAULT FALSE,
  PRIMARY KEY (grid_id, r, c),
  FOREIGN KEY (grid_id, c) REFERENCES grid_col (grid_id, n) ON DELETE CASCADE
);

CREATE FUNCTION cell_true ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW.num IS NOT NULL AND NOT NEW.num = ANY (numbers (NEW.raw)) THEN
    NEW.doubt := TRUE;
  END IF;
  RETURN NEW;
END
$$;

-- keep it, but never quote it without a warning
CREATE TRIGGER cell_true
  BEFORE INSERT ON grid_cell
  FOR EACH ROW
  EXECUTE FUNCTION cell_true ();

CREATE FUNCTION no_edit ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_TABLE_NAME = 'grid' AND (to_jsonb (NEW) - 'continues') = (to_jsonb (OLD) - 'continues') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'read tables are never edited; make a new reading';
END
$$;

CREATE FUNCTION closed_reading ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  rid bigint;
  g jsonb := to_jsonb (NEW);
BEGIN
  rid := COALESCE((g ->> 'reading_id')::bigint, (
    SELECT
      reading_id
    FROM grid
    WHERE
      id = (g ->> 'grid_id')::bigint));
  IF EXISTS (
    SELECT
      1
    FROM
      reading
    WHERE
      id = rid
      AND live) THEN
  RAISE EXCEPTION 'this reading is in use; make a new one';
END IF;
  IF TG_TABLE_NAME = 'grid' THEN
    IF g ->> 'piece_id' IS NULL THEN
      RAISE EXCEPTION 'a table needs its passage';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER closed_reading
  BEFORE INSERT ON piece
  FOR EACH ROW
  EXECUTE FUNCTION closed_reading ();

CREATE TRIGGER closed_reading
  BEFORE INSERT ON grid
  FOR EACH ROW
  EXECUTE FUNCTION closed_reading ();

CREATE TRIGGER closed_reading
  BEFORE INSERT ON grid_cell
  FOR EACH ROW
  EXECUTE FUNCTION closed_reading ();

CREATE TRIGGER no_edit
  BEFORE UPDATE ON grid
  FOR EACH ROW
  EXECUTE FUNCTION no_edit ();

CREATE TRIGGER no_edit
  BEFORE UPDATE ON grid_col
  FOR EACH ROW
  EXECUTE FUNCTION no_edit ();

CREATE TRIGGER no_edit
  BEFORE UPDATE ON grid_cell
  FOR EACH ROW
  EXECUTE FUNCTION no_edit ();

-- every page has a record, also a page nobody could read
CREATE TABLE page (
  reading_id bigint REFERENCES reading ON DELETE CASCADE,
  n int,
  how text NOT NULL CHECK (how IN ('text', 'font_fixed', 'scan_read', 'not_read')),
  score real,
  picture text,
  PRIMARY KEY (reading_id, n)
);

-- one row with its full headings, so a value is never shown without what it means
CREATE FUNCTION row_in_words (
  g bigint,
  row_no int
)
  RETURNS text
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    COALESCE((
      SELECT
        title
      FROM grid
      WHERE
	id = g) || ': ', '') || string_agg(array_to_string(k.header_path, ' > ')
	  || ' = ' || c.raw || COALESCE(' ' || k.unit, ''), '; ' ORDER
	  BY c.c)
  FROM
    grid_cell c
    JOIN grid_col k ON k.grid_id = c.grid_id
      AND k.n = c.c
  WHERE
    c.grid_id = g
    AND c.r = row_no
$$;

-- C. ENRICHING: several ways to find the same thing. All are made by a named recipe, so they can be remade or removed.
CREATE TABLE recipe (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  step text NOT NULL,
  name text NOT NULL,
  version text NOT NULL,
  model text,
  settings_hash text NOT NULL,
  UNIQUE (step, name, version, settings_hash)
);

-- the document card: what it is, its contents list, a two-line summary. Used to find and to explain, never as proof.
CREATE TABLE card (
  reading_id bigint PRIMARY KEY REFERENCES reading ON DELETE CASCADE,
  one_line text NOT NULL,
  contents jsonb NOT NULL DEFAULT '[]',
  recipe_id bigint NOT NULL REFERENCES recipe
);

-- search views: 'text','row','table','card','question','picture'. Every view points back to the real piece.
CREATE TABLE VIEW (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
piece_id bigint NOT NULL REFERENCES piece ON DELETE CASCADE,
kind text NOT NULL CHECK (kind IN ('text', 'row', 'table', 'card',
  'question', 'picture')),
body text NOT NULL,
body_hash text NOT NULL,
lang text,
recipe_id bigint NOT NULL REFERENCES recipe,
UNIQUE (piece_id,
  kind,
  body_hash));

CREATE INDEX ON VIEW (body_hash);

CREATE FUNCTION q2 ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  r jsonb := to_jsonb (COALESCE(NEW, OLD));
BEGIN
  INSERT INTO index_job (
    hash,
    why)
  SELECT
    x.hash,
    TG_TABLE_NAME
  FROM
    reading x
  WHERE
    x.id = COALESCE((r ->> 'reading_id')::bigint, (
      SELECT
        reading_id
      FROM piece
      WHERE
        id = (r ->> 'piece_id')::bigint))
    AND x.live;
  RETURN NULL;
END
$$;

CREATE TRIGGER q2
  AFTER INSERT OR UPDATE OR DELETE ON VIEW
  FOR EACH ROW
  EXECUTE FUNCTION q2 ();

CREATE TRIGGER q2
  AFTER INSERT OR UPDATE OR DELETE ON card
  FOR EACH ROW
  EXECUTE FUNCTION q2 ();

CREATE TABLE refers (
  from_piece bigint REFERENCES piece ON DELETE CASCADE,
  said text,
  to_item bigint REFERENCES item ON DELETE CASCADE,
  to_clause text,
  PRIMARY KEY (from_piece, said)
);

-- "see table 7", "as per clause 3.2"
-- D. THE PROCESSING LINE: each file moves through steps; failures wait, retry, then ask a person.
CREATE TABLE step_def (
  step text PRIMARY KEY,
  n int NOT NULL UNIQUE,
  max_tries int NOT NULL DEFAULT 4
);

INSERT INTO step_def
VALUES (
  'safe',
  1,
  2),
(
  'read',
  2,
  4),
(
  'organise',
  3,
  4),
(
  'enrich',
  4,
  4),
(
  'index',
  5,
  6);

CREATE TABLE WORK (
  hash text REFERENCES original ON DELETE CASCADE,
  step text REFERENCES step_def,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'running',
    'done', 'needs_person')),
  lane text NOT NULL DEFAULT 'bulk' CHECK (lane IN ('live', 'bulk')),
  tries int NOT NULL DEFAULT 0,
  not_before timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  error text,
  recipe_id bigint REFERENCES recipe,
  PRIMARY KEY (hash, step)
);

CREATE INDEX ON WORK (lane, not_before)
WHERE
  state IN ('waiting', 'running');

CREATE FUNCTION start_line ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  INSERT INTO WORK (
    hash,
    step)
  VALUES (
    NEW.hash,
    'safe');
  RETURN NEW;
END
$$;

CREATE TRIGGER start_line
  AFTER INSERT ON original
  FOR EACH ROW
  EXECUTE FUNCTION start_line ();

ALTER TABLE WORK
  ADD COLUMN token uuid;

CREATE FUNCTION take_work (
  which text
)
  RETURNS SETOF WORK
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  w WORK;
  m int;
BEGIN
  SELECT
    max_tries INTO m
  FROM
    step_def
  WHERE
    step = which;
  -- urgent first; a crashed worker's job comes back, but not for ever
  UPDATE
    WORK
  SET
    state = 'needs_person',
    error = COALESCE(error, 'the worker crashed each time'),
    token = NULL,
    lease_until = NULL
  WHERE
    step = which
    AND state = 'running'
    AND lease_until < now()
    AND tries >= m;
  SELECT
    k.* INTO w
  FROM
    WORK k
  WHERE
    k.step = which
    AND (k.state = 'waiting'
      AND k.not_before <= now()
      OR k.state = 'running'
      AND k.lease_until < now())
    AND NOT EXISTS (
      SELECT
        1
      FROM
        WORK e
        JOIN step_def a ON a.step = e.step
        JOIN step_def b ON b.step = which
      WHERE
        e.hash = k.hash
        AND a.n < b.n
        AND e.state <> 'done')
  ORDER BY
    (k.lane = 'live') DESC,
    k.not_before
  LIMIT 1
  FOR UPDATE
    SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  RETURN QUERY UPDATE
    WORK
  SET
    state = 'running',
    tries = tries + 1,
    token = gen_random_uuid (),
    lease_until = now() + interval '15 min'
  WHERE
    hash = w.hash
    AND step = w.step
  RETURNING
    *;
END
$$;

CREATE FUNCTION still_working (
  h text,
  s text,
  tok uuid
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  UPDATE
    WORK
  SET
    lease_until = now() + interval '15 min'
  WHERE
    hash = h
    AND step = s
    AND token = tok
    AND state = 'running';
  RETURN FOUND;
END
$$;

CREATE FUNCTION finish_work (
  h text,
  s text,
  tok uuid,
  ok boolean,
  why text DEFAULT NULL
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  nx text;
  m int;
BEGIN
  SELECT
    max_tries INTO m
  FROM
    step_def
  WHERE
    step = s;
  UPDATE
    WORK
  SET
    state = CASE WHEN ok THEN
      'done'
    WHEN tries >= m THEN
      'needs_person'
    ELSE
      'waiting'
    END,
    error = why,
    token = NULL,
    lease_until = NULL,
    not_before = now() + CASE WHEN ok THEN
      interval '0'
    ELSE
      (interval '1 min') * power(4, tries)
    END
  WHERE
    hash = h
    AND step = s
    AND token = tok
    AND state = 'running';
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  IF ok THEN
    SELECT
      b.step INTO nx
    FROM
      step_def a
      JOIN step_def b ON b.n = a.n + 1
    WHERE
      a.step = s;
    IF nx IS NOT NULL THEN
      INSERT INTO WORK (
        hash,
        step,
        lane)
      SELECT
        h,
        nx,
        lane
      FROM
        WORK
      WHERE
        hash = h
        AND step = s
      ON CONFLICT (hash,
        step)
        DO UPDATE SET
          state = 'waiting',
          tries = 0,
          not_before = now(),
          token = NULL;
    END IF;
  END IF;
  RETURN TRUE;
END
$$;

-- a second copy of a known file still needs its own project, place and access
CREATE FUNCTION again ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  UPDATE
    WORK
  SET
    state = 'waiting',
    tries = 0,
    not_before = now(),
    token = NULL
  WHERE
    hash = NEW.hash
    AND step = 'organise'
    AND state = 'done';
  RETURN NULL;
END
$$;

CREATE TRIGGER again
  AFTER INSERT ON item_version
  FOR EACH ROW
  EXECUTE FUNCTION again ();

CREATE FUNCTION use_reading (
  r_id bigint
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  h text;
BEGIN
  SELECT
    hash INTO STRICT h
  FROM
    reading
  WHERE
    id = r_id;
  IF (
    SELECT
      pages_in_file
    FROM
      reading
    WHERE
      id = r_id) IS NULL THEN
    RAISE EXCEPTION 'say how many pages the file has';
  END IF;
  IF (
    SELECT
      count(*)
    FROM
      page
    WHERE
      reading_id = r_id) <> (
  SELECT
    pages_in_file
  FROM
    reading
  WHERE
    id = r_id) THEN
    RAISE EXCEPTION 'some pages have no record';
  END IF;
  UPDATE
    reading
  SET
    live = FALSE
  WHERE
    hash = h
    AND live;
  UPDATE
    reading
  SET
    live = TRUE
  WHERE
    id = r_id;
END
$$;

-- E. SOURCES: a full listing decides what is gone, with a brake (whole source, one folder, and 7 days together)
CREATE TABLE sweep (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id bigint NOT NULL REFERENCES source,
  seen int NOT NULL,
  known int NOT NULL,
  missing text[] NOT NULL,
  removed int NOT NULL DEFAULT 0,
  result text NOT NULL,
  ok_by text,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION remove_places (
  s bigint,
  ks text[]
)
  RETURNS int
  LANGUAGE plpgsql
  AS $$
DECLARE
  n int;
BEGIN
  UPDATE
    item_place
  SET
    gone_at = now()
  WHERE
    source_id = s
    AND gone_at IS NULL
    AND source_key = ANY (ks);
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE
    item i
  SET
    deleted_at = now(),
    deleted_by = 'sweep'
  WHERE
    deleted_at IS NULL
    AND NOT held (i.id)
    AND EXISTS (
      SELECT
        1
      FROM
        item_place p
      WHERE
        p.item_id = i.id
        AND p.source_id = s
        AND p.source_key = ANY (ks))
    AND NOT EXISTS (
      SELECT
        1
      FROM
        item_place p
      WHERE
        p.item_id = i.id
        AND p.gone_at IS NULL);
  RETURN n;
END
$$;

CREATE FUNCTION end_sweep (
  s bigint,
  started timestamptz,
  listed text[]
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  k int;
  mis text[];
  two text[];
  wk int;
  r text;
  n int := 0;
  ks text[] := array_remove(array_remove(listed, NULL), '');
BEGIN
  UPDATE
    item_place
  SET
    gone_at = NULL,
    missed = 0
  WHERE
    source_id = s
    AND source_key = ANY (ks)
    AND (gone_at IS NOT NULL
      OR missed > 0);
  UPDATE
    item i
  SET
    deleted_at = NULL,
    deleted_by = NULL
  WHERE
    deleted_by = 'sweep'
    AND EXISTS (
      SELECT
        1
      FROM
        item_place p
      WHERE
        p.item_id = i.id
        AND p.gone_at IS NULL);
  SELECT
    count(*),
    COALESCE(array_agg(source_key) FILTER (WHERE NOT source_key = ANY (ks)), '{}') INTO k,
    mis
  FROM
    item_place
  WHERE
    source_id = s
    AND gone_at IS NULL
    AND added_at < started;
  SELECT
    COALESCE(sum(removed), 0) INTO wk
  FROM
    sweep
  WHERE
    source_id = s
    AND at > now() - interval '7 days'
    AND ok_by IS NULL;
  IF cardinality(mis) = 0 THEN
    r := 'nothing gone';
  ELSIF cardinality(ks) = 0
      OR (cardinality(mis) + wk > 1
        AND (cardinality(mis) + wk) * 20 >= k + wk)
      OR cardinality(mis) + wk > 100
      OR EXISTS (
        SELECT
          1
        FROM
          item_place p
        CROSS JOIN generate_series(1, 8) lev
      WHERE
        source_id = s
        AND gone_at IS NULL
        AND split_part(source_key, '/', lev + 1) <> ''
      GROUP BY
        lev, array_to_string((string_to_array(source_key, '/'))[1:lev], '/')
        HAVING
          count(*) >= 5
          AND count(*) FILTER (WHERE source_key = ANY (mis)) * 2 >= count(*)) THEN
    r := 'STOPPED: ask a person';
  ELSE
    UPDATE
      item_place
    SET
      missed = missed + 1,
      missed_at = now()
    WHERE
      source_id = s
      AND source_key = ANY (mis)
      AND (missed_at IS NULL
        OR missed = 0
        OR missed_at < now() - interval '6 hours');
    SELECT
      array_agg(source_key) INTO two
    FROM
      item_place
    WHERE
      source_id = s
      AND source_key = ANY (mis)
      AND missed >= 2;
    n := remove_places (s, COALESCE(two, '{}'));
    r := CASE WHEN n > 0 THEN
      'removed'
    ELSE
      'missing once: look again'
    END;
  END IF;
  INSERT INTO sweep (
    source_id,
    seen,
    known,
    missing,
    removed,
    result)
  VALUES (
    s,
    cardinality(
      ks),
    k,
    mis,
    n,
    r);
  RETURN r;
END
$$;

CREATE FUNCTION allow_sweep (
  pass text,
  sw bigint
)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  w sweep;
  n int;
BEGIN
  SELECT
    * INTO w
  FROM
    sweep
  WHERE
    id = sw
    AND result LIKE 'STOPPED%'
    AND ok_by IS NULL
    AND id = (
      SELECT
        max(id)
      FROM
        sweep x
      WHERE
        x.source_id = sweep.source_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only the latest stopped listing can be allowed';
  END IF;
  n := remove_places (w.source_id, w.missing);
  UPDATE
    sweep
  SET
    ok_by = u,
    removed = n,
    result = 'removed by a person'
  WHERE
    id = sw;
  RETURN n;
END
$$;
