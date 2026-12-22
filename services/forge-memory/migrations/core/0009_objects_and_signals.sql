-- Objects in drawings and models, sensor signals, previews, search by look.

-- 4. OBJECTS inside drawings and models: doors, rooms, layers, machine parts. Counting and adding is done by the database, not by an AI looking at a picture.
ALTER TABLE reading
  ADD COLUMN recipe_id bigint REFERENCES recipe;

-- who found the objects: a file reader, or an AI looking at a picture
CREATE TRIGGER a_a_who
  BEFORE INSERT ON reading
  FOR EACH ROW
  WHEN (NEW.recipe_id IS NOT NULL)
  EXECUTE FUNCTION who_made ();

CREATE TABLE tally (
  reading_id bigint REFERENCES reading ON DELETE CASCADE,
  category text CHECK (category = lower(category)),
  n bigint NOT NULL,
  PRIMARY KEY (reading_id, category)
);

-- counted by a second program with its own login. Missing or different = "partly read"
CREATE TABLE element (
  reading_id bigint REFERENCES reading ON DELETE CASCADE,
  uid text,
  category text NOT NULL,
  name text,
  layer text,
  level text,
  parent_uid text,
  qty int NOT NULL DEFAULT 1 CHECK (qty > 0),
  space_id bigint,
  box numeric[],
  props jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (reading_id, uid),
  FOREIGN KEY (reading_id, space_id) REFERENCES space (reading_id, id) ON DELETE CASCADE,
  FOREIGN KEY (reading_id, parent_uid) REFERENCES element (reading_id, uid) ON DELETE CASCADE
);

-- props: {"area":{"v":12.5,"u":"sqm"},"mark":{"v":"D1"}}
CREATE INDEX ON element (category, reading_id);

CREATE INDEX ON element (reading_id, parent_uid)
WHERE
  parent_uid IS NOT NULL;

CREATE INDEX ON element (reading_id, space_id)
WHERE
  space_id IS NOT NULL;

CREATE TABLE element_link (
  reading_id bigint,
  from_uid text,
  to_uid text,
  kind text CHECK (kind IN ('in', 'hosted_by', 'connects', 'same_as')),
  PRIMARY KEY (reading_id, from_uid, to_uid, kind),
  FOREIGN KEY (reading_id, from_uid) REFERENCES element (reading_id, uid) ON DELETE CASCADE,
  FOREIGN KEY (reading_id, to_uid) REFERENCES element (reading_id, uid) ON DELETE CASCADE
);

CREATE INDEX ON element_link (reading_id, to_uid);

CREATE TABLE find_by (
  category text,
  field text,
  PRIMARY KEY (category, field)
);

-- only these are kept ready for questions across all files: room area, door width
CREATE TABLE element_num (
  reading_id bigint,
  uid text,
  category text NOT NULL,
  field text,
  num numeric NOT NULL,
  unit text NOT NULL,
  qty int NOT NULL,
  PRIMARY KEY (reading_id, uid, field),
  FOREIGN KEY (reading_id, uid) REFERENCES element (reading_id, uid) ON DELETE CASCADE
);

CREATE INDEX ON element_num (category, field, unit, num);

CREATE TABLE gap (
  reading_id bigint REFERENCES reading ON DELETE CASCADE,
  category text,
  field text,
  n bigint NOT NULL,
  PRIMARY KEY (reading_id, category, field)
);

CREATE INDEX ON gap (category, field);

-- rooms with no area, so "none over 100 sqm" is never said too easily
CREATE FUNCTION note_gaps (
  rd bigint,
  cat text,
  fld text
)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  INSERT INTO gap
  SELECT
    e.reading_id,
    e.category,
    f.field,
    count(*)
  FROM
    element e
    JOIN find_by f ON f.category = e.category
    LEFT JOIN space s ON s.id = e.space_id
  WHERE (rd IS NULL
    OR e.reading_id = rd)
  AND (cat IS NULL
    OR f.category = cat
    AND f.field = fld)
  AND COALESCE(s.counts, TRUE)
  AND e.props #> ARRAY[f.field, 'v'] IS NULL
GROUP BY
  1, 2, 3
ON CONFLICT
  DO NOTHING
$$;

CREATE FUNCTION element_true ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  k text;
  v jsonb;
BEGIN
  NEW.category := lower(NEW.category);
  FOR k,
  v IN
  SELECT
    *
  FROM
    jsonb_each(NEW.props)
    LOOP
      IF v -> 'v' IS NULL OR jsonb_typeof(v -> 'v')
  NOT IN ('number', 'string', 'boolean') OR (jsonb_typeof(v -> 'v') =
    'number') <> (v ? 'u') THEN
        RAISE EXCEPTION 'field % needs a number with a unit, or words without one', k;
      END IF;
      IF v ? 'u' THEN
        IF NOT EXISTS (
          SELECT
            1
          FROM
            unit
          WHERE
            id = lower(v ->> 'u')) THEN
        RAISE EXCEPTION 'unknown unit %: add it first', v ->> 'u';
      END IF;
      NEW.props := jsonb_set(NEW.props, ARRAY[k, 'u'], to_jsonb (lower(v ->> 'u')));
    END IF;
END LOOP;
  RETURN NEW;
END
$$;

CREATE TRIGGER element_true
  BEFORE INSERT ON element
  FOR EACH ROW
  EXECUTE FUNCTION element_true ();

CREATE FUNCTION element_keep ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NOT COALESCE((
    SELECT
      counts
    FROM space
    WHERE
      id = NEW.space_id), TRUE) THEN
    RETURN NULL;
  END IF;
  INSERT INTO element_num
  SELECT
    NEW.reading_id,
    NEW.uid,
    NEW.category,
    f.field,
    (NEW.props #>> ARRAY[f.field, 'v'])::numeric * u.factor,
    u.base,
    NEW.qty
  FROM
    find_by f
    JOIN unit u ON u.id = NEW.props #>> ARRAY[f.field, 'u']
  WHERE
    f.category = NEW.category;
  RETURN NULL;
END
$$;

CREATE FUNCTION find_by_old ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  INSERT INTO element_num
  SELECT
    e.reading_id,
    e.uid,
    e.category,
    NEW.field,
    (e.props #>> ARRAY[NEW.field, 'v'])::numeric * u.factor,
    u.base,
    e.qty
  FROM
    element e
    JOIN unit u ON u.id = e.props #>> ARRAY[NEW.field, 'u']
    LEFT JOIN space s ON s.id = e.space_id
  WHERE
    e.category = NEW.category
    AND COALESCE(s.counts, TRUE)
  ON CONFLICT
    DO NOTHING;
  PERFORM
    note_gaps (NULL, NEW.category, NEW.field);
  RETURN NULL;
END
$$;

CREATE TRIGGER find_by_old
  AFTER INSERT ON find_by
  FOR EACH ROW
  EXECUTE FUNCTION find_by_old ();

-- a field added later is filled for old files too
CREATE TRIGGER element_keep
  AFTER INSERT ON element
  FOR EACH ROW
  EXECUTE FUNCTION element_keep ();

-- "complete" is checked, not believed
CREATE FUNCTION tally_ok (
  rd bigint
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT
    NOT EXISTS (
      SELECT
        1
      FROM (
        SELECT
          category,
          sum(qty) n
        FROM
          element
        WHERE
          reading_id = rd
        GROUP BY
          1) e
        FULL JOIN (
          SELECT
            *
          FROM
            tally
          WHERE
            reading_id = rd) t ON t.category = e.category
        WHERE
          e.n IS DISTINCT FROM t.n)
$$;

CREATE FUNCTION go_live_check ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NOT NEW.live OR OLD.live THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      plug
    WHERE
      name = NEW.reader
      AND version = NEW.reader_version
      AND NOT ok_to_use) THEN
  RAISE EXCEPTION 'this reader is not allowed (licence or safety)';
END IF;
  PERFORM
    note_gaps (NEW.id, NULL, NULL);
  IF NOT tally_ok (NEW.id) THEN
    UPDATE
      original
    SET
      state = 'partial',
      state_note = 'objects read do not match the separate count'
    WHERE
      hash = NEW.hash
      AND state = 'ok';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER go_live_check
  BEFORE UPDATE OF live ON reading
  FOR EACH ROW
  EXECUTE FUNCTION go_live_check ();

-- 5. SIGNALS over time: machine sensors, energy meters, heart traces. Raw numbers stay in a file; the database keeps blocks with low, high, average. Many daily files join through the thing they measure.
CREATE TABLE signal (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reading_id bigint NOT NULL REFERENCES reading ON DELETE CASCADE,
  thing_id bigint REFERENCES thing,
  name text NOT NULL,
  unit text NOT NULL,
  starts_at timestamptz,
  block_seconds numeric NOT NULL CHECK (block_seconds > 0),
  blocks_expected int NOT NULL CHECK (blocks_expected > 0),
  UNIQUE (reading_id, name)
);

CREATE INDEX ON signal (thing_id, name, starts_at);

CREATE TABLE signal_block (
  signal_id bigint REFERENCES signal ON DELETE CASCADE,
  n int CHECK (n >= 0),
  lo numeric NOT NULL,
  hi numeric NOT NULL,
  total numeric NOT NULL,
  cnt int NOT NULL CHECK (cnt > 0),
  PRIMARY KEY (signal_id, n),
  CHECK (lo <= hi),
  CHECK (lo <> 'NaN' AND hi <> 'NaN' AND total <> 'NaN'),
  CHECK (total / cnt BETWEEN lo - abs(lo) * 1e-9 - 1e-9 AND hi + abs(hi) * 1e-9 + 1e-9)
);

CREATE FUNCTION block_true ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF EXISTS (
    SELECT
      1
    FROM
      signal s
      JOIN reading r ON r.id = s.reading_id
    WHERE
      s.id = NEW.signal_id
      AND (r.live
        OR NEW.n >= s.blocks_expected)) THEN
  RAISE EXCEPTION 'reading in use, or block outside the signal';
END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER block_true
  BEFORE INSERT ON signal_block
  FOR EACH ROW
  EXECUTE FUNCTION block_true ();

-- 6. HOW IT IS SHOWN: small picture, web copy of a video, viewer copy of a model. Never replaces the original. When a row goes, its file goes on the delete list. Only places that start with store: are ours to delete; a path on the client's own drive is never listed.
CREATE TABLE shown_as (
  reading_id bigint REFERENCES reading ON DELETE CASCADE,
  kind text CHECK (kind IN ('thumb', 'web_picture', 'tiles', 'web_video',
    'web_sound', 'pdf', 'model_view', 'drawing_view')),
  stored_at text NOT NULL,
  recipe_id bigint NOT NULL REFERENCES recipe,
  PRIMARY KEY (reading_id, kind)
);

CREATE TABLE to_delete (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stored_at text NOT NULL,
  asked_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz
);

CREATE FUNCTION drop_file ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  f text := COALESCE(to_jsonb (OLD) ->> 'stored_at', to_jsonb (OLD) ->> 'picture', to_jsonb (OLD)
    ->> 'place');
BEGIN
  IF f LIKE 'store:%' THEN
    INSERT INTO to_delete (
      stored_at)
    VALUES (
      f);
  END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER drop_file
  AFTER DELETE ON shown_as
  FOR EACH ROW
  EXECUTE FUNCTION drop_file ();

CREATE TRIGGER drop_file
  AFTER DELETE ON page
  FOR EACH ROW
  EXECUTE FUNCTION drop_file ();

CREATE TRIGGER drop_file
  AFTER DELETE ON piece
  FOR EACH ROW
  EXECUTE FUNCTION drop_file ();

CREATE TRIGGER drop_file
  AFTER DELETE ON original
  FOR EACH ROW
  EXECUTE FUNCTION drop_file ();

CREATE FUNCTION set_gone ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  x text;
BEGIN
  IF EXISTS (
    SELECT
      1
    FROM
      file_part
    WHERE
      hash = OLD.hash) THEN
  RAISE EXCEPTION 'this file is part of a set; erase the set first';
END IF;
  FOR x IN
  SELECT
    hash
  FROM
    file_part
  WHERE
    set_hash = OLD.hash LOOP
      DELETE FROM file_part
      WHERE set_hash = OLD.hash
        AND hash = x;
      IF NOT EXISTS (
        SELECT
          1
        FROM
          file_part
        WHERE
          hash = x)
        AND NOT EXISTS (
          SELECT
            1
          FROM
            item_version
          WHERE
            hash = x) THEN
        DELETE FROM original
        WHERE hash = x;
      INSERT INTO erased (
        hash,
        by_who)
      VALUES (
        x,
        'with its set');
    END IF;
END LOOP;
  RETURN OLD;
END
$$;

CREATE TRIGGER set_gone
  BEFORE DELETE ON original
  FOR EACH ROW
  EXECUTE FUNCTION set_gone ();

-- 7. SEARCH BY LOOK: several search models side by side. A picture view has no words; it points to the picture.
CREATE TABLE look_model (
  name text PRIMARY KEY,
  takes text[] NOT NULL,
  size int NOT NULL,
  licence text NOT NULL
);

ALTER TABLE VIEW
  ALTER COLUMN body DROP NOT NULL,
  ALTER COLUMN body_hash DROP NOT NULL,
  ADD COLUMN look text REFERENCES look_model,
  ADD COLUMN spot_id bigint REFERENCES spot ON DELETE CASCADE,
  ADD CHECK ((kind = 'picture') = (look IS NOT NULL)),
  ADD CHECK ((body IS NULL) = (look IS NOT NULL)),
  ADD CHECK ((body IS NULL) = (body_hash IS NULL));

CREATE UNIQUE INDEX ON VIEW (piece_id, look, spot_id) NULLS NOT DISTINCT
WHERE
  look IS NOT NULL;

CREATE INDEX ON VIEW (spot_id)
WHERE
  spot_id IS NOT NULL;
