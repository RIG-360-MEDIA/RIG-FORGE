-- File kinds as rows, care levels, and one way to point at any spot in any file.

-- 1. CARE LEVELS, FORMATS, PLUG-INS. A new file type = new rows + one reader program. No new tables.
CREATE TABLE care (
  label text PRIMARY KEY,
  ai_may text NOT NULL CHECK (ai_may IN ('describe', 'quote_only', 'show_only', 'nothing')),
  note text NOT NULL
);

INSERT INTO care
VALUES (
  'medical_picture',
  'show_only',
  'show it, find it by date and patient; never any words about what it shows'),
(
  'medical_record',
  'quote_only',
  'quote the report with its page; no advice, no summary'),
(
  'privileged',
  'describe',
  'inside the matter only'),
(
  'evidence',
  'describe',
  'the original never changes'),
(
  'child',
  'quote_only',
  'no AI guesses about a child'),
(
  'id_paper',
  'nothing',
  'kept, not read');

CREATE TABLE format (
  id text PRIMARY KEY,
  label text NOT NULL,
  endings text[] NOT NULL DEFAULT '{}',
  state text NOT NULL CHECK (state IN ('read', 'partly', 'store_only')),
  care text REFERENCES care,
  has_objects boolean NOT NULL DEFAULT FALSE,
  may_run boolean NOT NULL DEFAULT FALSE CHECK (NOT may_run)
);

-- nothing from a client is ever run; care: a scan is careful from the first second, label or not
CREATE TABLE plug (
  name text,
  version text,
  formats text[] NOT NULL,
  makes text[] NOT NULL,
  licence text NOT NULL,
  ok_to_use boolean NOT NULL DEFAULT FALSE,
  PRIMARY KEY (name, version)
);

INSERT INTO format(
  id, label, state)
VALUES (
  'unknown',
  'Unknown file',
  'store_only'),
(
  'set',
  'Several files that are one thing',
  'read');

ALTER TABLE item_type
  ADD COLUMN care text REFERENCES care;

-- an X-ray saved as a plain photo is careful because of where it was filed
ALTER TABLE original
  ADD COLUMN format_id text NOT NULL DEFAULT 'unknown' REFERENCES format,
  ADD COLUMN state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'ok',
    'partial', 'locked', 'unsupported', 'damaged', 'quarantined')),
  ADD COLUMN state_note text;

CREATE FUNCTION new_original ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.state <> 'quarantined' THEN
    NEW.state := 'waiting';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER new_original
  BEFORE INSERT ON original
  FOR EACH ROW
  EXECUTE FUNCTION new_original ();

-- one thing made of many files: a CT scan of 300 files, a map in 5 files, a disk copy in 40 parts. The set has its own fingerprint, made from its parts.
CREATE TABLE file_part (
  set_hash text REFERENCES original ON DELETE CASCADE,
  n int,
  hash text NOT NULL REFERENCES original,
  PRIMARY KEY (set_hash, n)
);

CREATE INDEX ON file_part (hash);

CREATE FUNCTION part_true ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF (
    SELECT
      media
    FROM
      original
    WHERE
      hash = NEW.set_hash) <> 'set' OR EXISTS (
  SELECT
    1
  FROM
    reading
  WHERE
    hash = NEW.set_hash) OR EXISTS (
SELECT
  1
FROM
  original
WHERE
  hash = NEW.hash AND media = 'set') THEN
    RAISE EXCEPTION 'files join a set only before it is read; a set holds no sets';
  END IF;
  PERFORM
    log_step (NEW.hash, 'part ' || NEW.n || ' of set ' || NEW.set_hash, 'login:' || SESSION_USER);
  RETURN NEW;
END
$$;

CREATE TRIGGER part_true
  BEFORE INSERT ON file_part
  FOR EACH ROW
  EXECUTE FUNCTION part_true ();

-- shut when the file is in quarantine, when any part of the set is, or when every place it sits in is inside something in quarantine
CREATE OR REPLACE FUNCTION open_ok (
  h text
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
      FROM
        original
      WHERE
        hash = h
        AND state = 'quarantined')
    AND NOT EXISTS (
      SELECT
        1
      FROM
        file_part p
        JOIN original o ON o.hash = p.hash
      WHERE
        p.set_hash = h
        AND o.state = 'quarantined')
    AND (NOT EXISTS (
        SELECT
          1
        FROM
          item_version v
          JOIN item i ON i.id = v.item_id
        WHERE
          v.hash = h
          AND i.parent_item IS NOT NULL)
        OR EXISTS (
          SELECT
            1
          FROM
            item_version v
          WHERE
            v.hash = h
            AND NOT EXISTS ( WITH RECURSIVE up AS (
                SELECT
                  parent_item id
                FROM
                  item
                WHERE
                  id = v.item_id
                UNION
                SELECT
                  i.parent_item
                FROM
                  item i
                  JOIN up ON i.id = up.id
)
                SELECT
                  1
                FROM
                  up
                  JOIN item_version b ON b.item_id = up.id
                  JOIN original o ON o.hash = b.hash
                WHERE
                  o.state = 'quarantined')))
$$;

-- real work, or a library / backup / installed program? Only work is searched unless asked. rev: A-101 R0, R1, R2 are one drawing in three files.
ALTER TABLE item
  ADD COLUMN ROLE text NOT NULL DEFAULT 'work' CHECK (ROLE IN ('work', 'library',
    'backup', 'program')),
  ADD COLUMN path_inside text,
  ADD COLUMN rev_group text,
  ADD COLUMN rev_order int;

CREATE INDEX ON item (rev_group)
WHERE
  rev_group IS NOT NULL;

INSERT INTO pack
VALUES (
  'core',
  1);

INSERT INTO link_type
VALUES (
  'core.made_from',
  'core',
  'was made from'),
(
  'core.reply_to',
  'core',
  'replies to'),
(
  'core.same_case',
  'core',
  'belongs to the same matter');

CREATE TABLE needs (
  item_id bigint REFERENCES item ON DELETE CASCADE,
  said text,
  found_item bigint REFERENCES item ON DELETE SET NULL,
  PRIMARY KEY (item_id, said)
);

CREATE INDEX ON needs (found_item);

-- linked drawings, linked models, linked pictures
-- who made it decides what it is: a reader's fact, a measurement, an AI reading, an AI guess. A worker cannot choose; a new recipe counts as a guess until a person says otherwise.
ALTER TABLE recipe
  ADD COLUMN made text NOT NULL DEFAULT 'guessed_by_ai' CHECK (made IN ('from_file', 'measured',
    'read_by_ai', 'guessed_by_ai'));

-- 2. SHAPES and PLACES. One way to point at anything: a page box, a second, a pixel, a CAD object, a point on earth, a slice of a scan.
ALTER TABLE piece
  ADD COLUMN shape text NOT NULL DEFAULT 'text' CHECK (shape IN ('text', 'grid',
    'samples', 'geometry', 'record', 'container', 'opaque')),
  ADD COLUMN at timestamptz,
  ADD COLUMN by_whom text,
  ADD COLUMN answers bigint,
  ADD FOREIGN KEY (reading_id, answers) REFERENCES piece (reading_id, id) ON DELETE CASCADE;

-- body: words people may search, '' when there are none. at, by_whom, answers: a chat or mail message
CREATE INDEX ON piece (at)
WHERE
  at IS NOT NULL;

CREATE INDEX ON piece (reading_id, answers)
WHERE
  answers IS NOT NULL;

CREATE TABLE space (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reading_id bigint NOT NULL REFERENCES reading ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('page', 'pixels', 'time', 'picture_over_time',
    'drawing', 'model', 'earth', 'volume', 'samples', 'bytes',
    'record')),
  unit text,
  size numeric[],
  system text,
  lasts numeric CHECK (lasts > 0),
  counts boolean NOT NULL DEFAULT TRUE,
  UNIQUE (reading_id, name),
  UNIQUE (reading_id, id), -- lasts: seconds, for a moving scan or a GPS track. counts=false: a print layout that shows the same doors again
  CHECK (kind NOT IN ('drawing', 'model', 'volume', 'samples') OR unit IS NOT NULL),
  CHECK (kind NOT IN ('earth', 'volume') OR SYSTEM IS NOT NULL),
  CHECK (COALESCE(cardinality(size), 0) >= CASE WHEN kind IN ('page', 'pixels') THEN
    2
  WHEN kind = 'picture_over_time' THEN
    3
  WHEN kind IN ('time', 'samples', 'bytes') THEN
    1
  ELSE
    0
  END),
  CHECK (array_position(size, NULL) IS NULL AND NOT 'NaN'::numeric = ANY (COALESCE(size, '{}')))
);

CREATE TABLE space_map (
  reading_id bigint,
  from_space bigint,
  to_space bigint,
  matrix numeric[] NOT NULL CHECK (cardinality(matrix) = 16),
  PRIMARY KEY (from_space, to_space),
  FOREIGN KEY (reading_id, from_space) REFERENCES space (reading_id, id) ON DELETE CASCADE,
  FOREIGN KEY (reading_id, to_space) REFERENCES space (reading_id, id) ON DELETE CASCADE
);

-- sheet to model, scan to scan: scale, turn, move
CREATE TABLE spot (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reading_id bigint NOT NULL,
  piece_id bigint NOT NULL,
  space_id bigint NOT NULL,
  inside bigint,
  part int,
  box numeric[],
  t0 numeric,
  t1 numeric,
  element text,
  layer text,
  record text,
  outline jsonb, -- part: which file of a set
  UNIQUE (reading_id, id),
  FOREIGN KEY (reading_id, piece_id) REFERENCES piece (reading_id, id) ON DELETE CASCADE,
  FOREIGN KEY (reading_id, space_id) REFERENCES space (reading_id, id) ON DELETE CASCADE,
  FOREIGN KEY (reading_id, inside) REFERENCES spot (reading_id, id) ON DELETE CASCADE
);

CREATE INDEX ON spot (piece_id);

CREATE INDEX ON spot (reading_id, space_id);

CREATE INDEX ON spot (reading_id, inside)
WHERE
  inside IS NOT NULL;

CREATE FUNCTION spot_true ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  s space;
  d int;
  n int := COALESCE(cardinality(NEW.box), 0);
  i int;
  lim numeric;
BEGIN
  SELECT
    * INTO s
  FROM
    space
  WHERE
    id = NEW.space_id;
  IF array_position(NEW.box, NULL) IS NOT NULL OR 'NaN'::numeric = ANY (COALESCE(NEW.box,
    '{}')) THEN
    RAISE EXCEPTION 'box has an empty number';
  END IF;
  lim := CASE WHEN s.kind IN ('time', 'picture_over_time', 'samples', 'bytes') THEN
    s.size[1]
  ELSE
    s.lasts
  END;
  IF lim IS NULL AND (NEW.t0 IS NOT NULL OR NEW.t1 IS NOT NULL) THEN
    RAISE EXCEPTION 'this space has no time';
  END IF;
  IF lim IS NOT NULL AND (s.lasts IS NULL OR NEW.t0 IS NOT NULL OR NEW.t1 IS NOT NULL) AND (NEW.t0 IS NULL OR
    NEW.t1 IS NULL OR NEW.t0 < 0 OR NEW.t1 <= NEW.t0 OR NEW.t1 > lim) THEN
    RAISE EXCEPTION 'time or range is outside the file';
  END IF;
  d := CASE WHEN s.kind IN ('page', 'pixels', 'picture_over_time', 'drawing') THEN
    2
  WHEN s.kind = 'earth' THEN
    CASE WHEN n = 6 THEN
      3
    ELSE
      2
    END
  WHEN s.kind IN ('model', 'volume') THEN
    3
  ELSE
    0
  END;
  IF n > 0 THEN
    IF n <> 2 * d THEN
      RAISE EXCEPTION 'box needs % numbers', 2 * d;
    END IF;
    FOR i IN 1..d LOOP
      IF NEW.box[i] > NEW.box[i + d] THEN
        RAISE EXCEPTION 'box is inside out';
      END IF;
      IF s.kind IN ('page', 'pixels') AND (NEW.box[i] < 0 OR NEW.box[i + d] > s.size[i]) OR
	s.kind = 'picture_over_time' AND (NEW.box[i] < 0 OR NEW.box[i + d] > s.size[i + 1]) THEN
        RAISE EXCEPTION 'box is outside the picture';
      END IF;
    END LOOP;
  END IF;
  IF s.kind IN ('drawing', 'model') AND NEW.element IS NULL AND n = 0 THEN
    RAISE EXCEPTION 'say which object or which area';
  END IF;
  IF s.kind IN ('pixels', 'earth', 'volume') AND n = 0 AND NEW.outline IS NULL THEN
    RAISE EXCEPTION 'say which area';
  END IF;
  IF s.kind = 'record' AND NEW.record IS NULL THEN
    RAISE EXCEPTION 'say which record';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER spot_true
  BEFORE INSERT ON spot
  FOR EACH ROW
  EXECUTE FUNCTION spot_true ();

-- 3. WHAT IS KNOWN, and HOW. A date from the camera and an AI's guess never look the same. Only agreed names, so nobody can store "face" or "finding".
-- units are a list, so 5 m2 and 5 sqm are the same and nobody can hide words in a unit
CREATE TABLE unit (
  id text PRIMARY KEY,
  base text NOT NULL,
  factor numeric NOT NULL
);

INSERT INTO unit
VALUES (
  'mm',
  'm',
  0.001),
(
  'cm',
  'm',
  0.01),
(
  'm',
  'm',
  1),
(
  'mtr',
  'm',
  1),
(
  'm2',
  'sqm',
  1),
(
  'sq.m',
  'sqm',
  1),
(
  'sq m',
  'sqm',
  1),
(
  'ft2',
  'sqm',
  0.09290304),
(
  'sft',
  'sqm',
  0.09290304),
(
  'acre',
  'sqm',
  4046.8564224),
(
  'ha',
  'sqm',
  10000),
(
  'm3',
  'cum',
  1),
(
  'nos',
  'pcs',
  1),
(
  'deg',
  'deg',
  1),
(
  'bar',
  'bar',
  1),
(
  'mv',
  'mv',
  1),
(
  'ft',
  'm',
  0.3048),
(
  'in',
  'm',
  0.0254),
(
  'sqm',
  'sqm',
  1),
(
  'sqft',
  'sqm',
  0.09290304),
(
  'sqyd',
  'sqm',
  0.83612736),
(
  'cum',
  'cum',
  1),
(
  'kg',
  'kg',
  1),
(
  't',
  'kg',
  1000),
(
  'pcs',
  'pcs',
  1),
(
  'people',
  'people',
  1),
(
  'sec',
  'sec',
  1),
(
  'hz',
  'hz',
  1),
(
  'beats/min',
  'beats/min',
  1);

CREATE TABLE seen_name (
  name text PRIMARY KEY,
  medical_ok boolean NOT NULL DEFAULT FALSE,
  quote_ok boolean NOT NULL DEFAULT FALSE,
  words text[],
  note text
);

-- words: the only words allowed for a scan, e.g. CHEST, HEAD, KNEE. quote_ok: an AI may read this off a careful paper (a date, a bill number), never a description
CREATE TABLE seen (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reading_id bigint NOT NULL,
  piece_id bigint NOT NULL,
  spot_id bigint,
  name text NOT NULL REFERENCES seen_name,
  num numeric CHECK (num <> 'NaN'),
  txt text,
  at timestamptz,
  unit text REFERENCES unit,
  how text NOT NULL,
  sure real CHECK (sure BETWEEN 0 AND 1),
  recipe_id bigint NOT NULL REFERENCES recipe,
  CHECK (num_nonnulls (num, txt, at) = 1),
  CHECK ((how LIKE '%by_ai') = (sure IS NOT NULL)),
  CHECK (num IS NULL OR unit IS NOT NULL),
  FOREIGN KEY (reading_id, piece_id) REFERENCES piece (reading_id, id) ON DELETE CASCADE,
  FOREIGN KEY (reading_id, spot_id) REFERENCES spot (reading_id, id) ON DELETE CASCADE
);

CREATE INDEX ON seen (piece_id);

CREATE INDEX ON seen (reading_id, spot_id)
WHERE
  spot_id IS NOT NULL;

-- where and when, for "photos from March near this site"
CREATE TABLE where_when (
  piece_id bigint PRIMARY KEY,
  reading_id bigint NOT NULL,
  at timestamptz,
  lon numeric CHECK (lon BETWEEN -180 AND 180),
  lat numeric CHECK (lat BETWEEN -90 AND 90),
  how text NOT NULL,
  recipe_id bigint NOT NULL REFERENCES recipe,
  CHECK ((lon IS NULL) = (lat IS NULL)),
  CHECK (at IS NOT NULL OR lon IS NOT NULL),
  FOREIGN KEY (reading_id, piece_id) REFERENCES piece (reading_id, id) ON DELETE CASCADE
);

CREATE INDEX ON where_when (at);

CREATE INDEX ON where_when USING gist (point(lon::float8, lat::float8))
WHERE
  lon IS NOT NULL;

CREATE FUNCTION set_how ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  SELECT
    made INTO NEW.how
  FROM
    recipe
  WHERE
    id = NEW.recipe_id;
  IF NEW.how IN ('from_file', 'measured') AND EXISTS (
    SELECT
      1
    FROM
      reading
    WHERE
      id = NEW.reading_id AND live) THEN
    RAISE EXCEPTION 'this reading is in use; make a new one';
  END IF;
  RETURN NEW;
END
$$;

-- AI programs log in as forge_ai. That login can never use a recipe that makes facts.
CREATE FUNCTION who_made ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF CURRENT_USER = 'forge_ai' AND (
    SELECT
      made
    FROM
      recipe
    WHERE
      id = NEW.recipe_id)
  NOT LIKE '%by_ai' THEN
    RAISE EXCEPTION 'an AI program cannot write facts';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER a_a_who
  BEFORE INSERT ON seen
  FOR EACH ROW
  EXECUTE FUNCTION who_made ();

CREATE TRIGGER a_a_who
  BEFORE INSERT ON VIEW
  FOR EACH ROW
  EXECUTE FUNCTION who_made ();

CREATE TRIGGER a_a_who
  BEFORE INSERT ON card
  FOR EACH ROW
  EXECUTE FUNCTION who_made ();

CREATE TRIGGER a_a_who
  BEFORE INSERT ON where_when
  FOR EACH ROW
  EXECUTE FUNCTION who_made ();

CREATE TRIGGER a_set_how
  BEFORE INSERT ON seen
  FOR EACH ROW
  EXECUTE FUNCTION set_how ();

CREATE TRIGGER a_set_how
  BEFORE INSERT ON where_when
  FOR EACH ROW
  EXECUTE FUNCTION set_how ();

-- what PEOPLE say belongs to the item, not to the file: two teams may own the same photo
CREATE TABLE note (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id bigint NOT NULL REFERENCES item ON DELETE CASCADE,
  body text NOT NULL,
  who text NOT NULL,
  spot_id bigint REFERENCES spot ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ON note (item_id);
