-- How careful we must be with a file, worked out by the database.

-- 8. CARE is worked out from the file kind, every item that holds the file, and everything those items sit in. The strictest wins.
CREATE TABLE item_care (
  item_id bigint REFERENCES item ON DELETE CASCADE,
  label text REFERENCES care,
  given_by text NOT NULL,
  keep_until date CHECK (keep_until < '2100-01-01'),
  PRIMARY KEY (item_id, label)
);

CREATE FUNCTION ai_limit (
  h text
)
  RETURNS text
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  WITH RECURSIVE f AS (
    SELECT
      h AS x
    UNION
    SELECT
      set_hash
    FROM
      file_part
    WHERE
      hash = h
    UNION
    SELECT
      hash
    FROM
      file_part
    WHERE
      set_hash = h
),
up AS (
  SELECT
    i.id,
    i.parent_item
  FROM
    item_version v
    JOIN item i ON i.id = v.item_id
  WHERE
    v.hash IN (
      SELECT
        x
      FROM
        f)
    UNION
    SELECT
      i.id,
      i.parent_item
    FROM
      item i
      JOIN up ON i.id = up.parent_item
)
SELECT
  COALESCE((
    SELECT
      c.ai_may
    FROM care c
  WHERE
    c.label IN (
      SELECT
        k.label
      FROM item_care k
    WHERE
      k.item_id IN (
        SELECT
          id
        FROM up))
  OR c.label IN (
    SELECT
      y.care
    FROM item x
    JOIN item_type y ON y.id = x.type_id
  WHERE
    x.id IN (
      SELECT
        id
      FROM up))
  OR c.label IN (
    SELECT
      m.care
    FROM original o
    JOIN format m ON m.id = o.format_id
  WHERE
    o.hash IN (
      SELECT
        x
      FROM f))
ORDER BY array_position('{nothing,show_only,quote_only,describe}', c.ai_may)
LIMIT 1), 'describe')
$$;

CREATE OR REPLACE FUNCTION words_ok (
  h text
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT
    ai_limit (h) IN ('describe', 'quote_only')
$$;

CREATE FUNCTION seen_ok (
  l text,
  how text,
  nm text,
  tx text
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    CASE l
    WHEN 'describe' THEN
      TRUE
    WHEN 'quote_only' THEN
      how IN ('from_file', 'measured')
      OR how = 'read_by_ai'
      AND EXISTS (
        SELECT
          1
        FROM
          seen_name n
        WHERE
          n.name = nm
          AND n.quote_ok)
    WHEN 'show_only' THEN
      how = 'from_file'
      AND EXISTS (
        SELECT
          1
        FROM
          seen_name n
        WHERE
          n.name = nm
          AND n.medical_ok
          AND (tx IS NULL
            OR tx = ANY (n.words)))
    ELSE
      FALSE
    END
$$;

CREATE FUNCTION care_check ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  l text;
  g jsonb := to_jsonb (NEW);
  t text := TG_TABLE_NAME;
  h text;
  pb text;
BEGIN
  IF t = 'fact' THEN
    h := g ->> 'proof_hash';
  ELSE
    SELECT
      r.hash INTO h
    FROM
      reading r
    WHERE
      r.id = COALESCE((g ->> 'reading_id')::bigint, (
        SELECT
          reading_id
        FROM piece
        WHERE
          id = (g ->> 'piece_id')::bigint), (
        SELECT
          reading_id
        FROM grid
        WHERE
          id = (g ->> 'grid_id')::bigint));
  END IF;
  IF h IS NULL THEN
    RETURN NEW;
  END IF;
  l := ai_limit (h);
  IF l = 'describe' THEN
    RETURN NEW;
  END IF;
  IF t = 'seen' THEN
    IF NOT seen_ok (l, g ->> 'how', g ->> 'name', g ->> 'txt') THEN
      RAISE EXCEPTION 'AI may not describe this kind of file';
    END IF;
  ELSIF t = 'piece' THEN
    IF l <> 'quote_only' AND (g ->> 'body' <> '' OR g ->> 'heading' IS NOT NULL OR g
      ->> 'cells' IS NOT NULL OR g ->> 'clause_key' IS NOT NULL OR g ->> 'by_whom' IS NOT
      NULL OR g ->> 'kind' NOT IN ('part', 'picture', 'series')) THEN
      RAISE EXCEPTION 'no words may be stored about this kind of file';
    END IF;
  ELSIF t = 'view' THEN
    SELECT
      body INTO pb
    FROM
      piece
    WHERE
      id = (g ->> 'piece_id')::bigint;
    IF l <> 'quote_only' OR g ->> 'kind' NOT IN ('text', 'row',
      'table') OR g ->> 'kind' = 'text' AND position(g ->> 'body' IN pb) =
      0 OR g ->> 'kind' <> 'text' AND (
      SELECT
        made
      FROM
        recipe
      WHERE
        id = (g ->> 'recipe_id')::bigint) <> 'from_file' THEN
      RAISE EXCEPTION 'this kind of file may not be searched that way';
    END IF;
    -- only its own words
  ELSIF t = 'spot' THEN
    IF l <> 'quote_only' AND (num_nonnulls (g ->> 'element', g ->> 'layer', g ->>
      'record') > 0 OR g ->> 'outline' ~ '[[:alpha:]]') THEN
      RAISE EXCEPTION 'no words may be stored about this kind of file';
    END IF;
  ELSIF t = 'space' THEN
    IF l <> 'quote_only' AND (g ->> 'name' !~ '^(scan|picture|series|channel|page) ?[0-9]*$' OR g ->> 'system' !~
      '^([0-9.]{1,64}|WGS84|EPSG:[0-9]+)$' OR g ->> 'unit' IS NOT NULL AND NOT EXISTS (
      SELECT
        1
      FROM
        unit
      WHERE
        id = lower(g ->> 'unit'))) THEN
      RAISE EXCEPTION 'no words may be stored about this kind of file';
    END IF;
  ELSIF t = 'signal' THEN
    IF l = 'nothing' OR l = 'show_only' AND NOT EXISTS (
      SELECT
        1
      FROM
        seen_name
      WHERE
        medical_ok AND g ->> 'name' = ANY (words)) OR NOT EXISTS (
  SELECT
    1
  FROM
    unit
  WHERE
    id = lower(g ->> 'unit')) THEN
      RAISE EXCEPTION 'no words may be stored about this kind of file';
    END IF;
  ELSIF t = 'card'
      OR l <> 'quote_only' THEN
      RAISE EXCEPTION 'this may not be stored about this kind of file';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER care_check
  BEFORE INSERT OR UPDATE ON seen
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

CREATE TRIGGER care_check
  BEFORE INSERT OR UPDATE ON VIEW
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

CREATE TRIGGER care_check
  BEFORE INSERT OR UPDATE ON card
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

CREATE TRIGGER care_check
  BEFORE INSERT OR UPDATE ON piece
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

CREATE TRIGGER care_check
  BEFORE INSERT ON grid_cell
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

CREATE TRIGGER care_check
  BEFORE INSERT ON fact
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

CREATE TRIGGER care_check
  BEFORE INSERT ON element
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

CREATE TRIGGER care_check
  BEFORE INSERT ON spot
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

CREATE TRIGGER care_check
  BEFORE INSERT ON space
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

CREATE TRIGGER care_check
  BEFORE INSERT ON signal
  FOR EACH ROW
  EXECUTE FUNCTION care_check ();

-- when care changes, nothing is wiped: every door looks at the label at the moment of asking, so a wrong label can be taken off again. The search list is told to look again.
CREATE FUNCTION index_ok (
  v_id bigint
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT
    open_ok (r.hash)
    AND CASE ai_limit (r.hash)
    WHEN 'describe' THEN
      TRUE
    WHEN 'quote_only' THEN
      w.kind IN ('text', 'row', 'table')
    ELSE
      FALSE
    END
  FROM
    VIEW w
    JOIN piece p ON p.id = w.piece_id
    JOIN reading r ON r.id = p.reading_id
  WHERE
    w.id = v_id
$$;

-- the indexer asks this for every entry
-- the AI programs have no right to any table with content. They ask here, and get nothing from a hidden or shut file.
CREATE FUNCTION ai_read (
  ids bigint[]
)
  RETURNS TABLE (
      piece_id bigint,
      reading_id bigint,
      body text,
      shown text
)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
  SELECT
    p.id,
    p.reading_id,
    p.body,
    (
      SELECT
        min(s.stored_at)
      FROM
        shown_as s
      WHERE
        s.reading_id = p.reading_id
        AND ai_limit (r.hash) = 'describe')
  FROM
    piece p
    JOIN reading r ON r.id = p.reading_id
  WHERE
    p.id = ANY (ids)
    AND words_ok (r.hash)
    AND open_ok (r.hash)
$$;

CREATE FUNCTION clean_file (
  h text
)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  INSERT INTO index_job (
    hash,
    why)
  VALUES (
    h,
    'care')
$$;

CREATE FUNCTION care_later ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  h text;
  g jsonb := to_jsonb (COALESCE(NEW, OLD));
BEGIN
  IF TG_TABLE_NAME = 'original' THEN
    PERFORM
      clean_file (NEW.hash);
    RETURN NULL;
  END IF;
  FOR h IN WITH RECURSIVE t AS (
    SELECT
      COALESCE((g ->> 'item_id')::bigint, (g ->> 'id')::bigint) id
    UNION
    SELECT
      c.id
    FROM
      item c
      JOIN t ON c.parent_item = t.id
),
a AS (
  SELECT
    v.hash
  FROM
    item_version v
  WHERE
    v.item_id IN (
      SELECT
        id
      FROM
        t))
SELECT
  hash
FROM
  a
UNION
SELECT
  p.hash
FROM
  file_part p
  JOIN a ON a.hash = p.set_hash
UNION
SELECT
  p.set_hash
FROM
  file_part p
  JOIN a ON a.hash = p.hash LOOP
  PERFORM
    clean_file (h);
END LOOP;
  RETURN NULL;
END
$$;

CREATE TRIGGER care_later
  AFTER INSERT OR UPDATE OR DELETE ON item_care
  FOR EACH ROW
  EXECUTE FUNCTION care_later ();

CREATE TRIGGER care_later
  AFTER INSERT ON item_version
  FOR EACH ROW
  EXECUTE FUNCTION care_later ();

CREATE TRIGGER care_later
  AFTER UPDATE OF parent_item ON item
  FOR EACH ROW
  EXECUTE FUNCTION care_later ();

CREATE TRIGGER care_later
  AFTER UPDATE OF format_id ON original
  FOR EACH ROW
  WHEN (OLD.format_id <> NEW.format_id)
  EXECUTE FUNCTION care_later ();
