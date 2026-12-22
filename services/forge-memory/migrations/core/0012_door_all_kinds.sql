-- The door for drawings, photos, sensors and other kinds of file.

-- 11. THE DOOR for these kinds. Same signed pass, same rights check.
CREATE FUNCTION what_read (
  h text
)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    jsonb_build_object('read', state, 'complete', state = 'ok', 'note', CASE
      WHEN words_ok (h) THEN
        state_note
      END)
  FROM
    original
  WHERE
    hash = h
$$;

CREATE FUNCTION newer_rev (
  me text[],
  i bigint
)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    CASE WHEN can_item (me, n.id) THEN
      jsonb_build_object('item', n.id, 'title', n.title)
    ELSE
      '{"item":null,"title":"a newer one exists; ask the owner"}'
    END
  FROM
    item x
    JOIN item n ON n.rev_group = x.rev_group
      AND n.rev_order > x.rev_order
      AND n.deleted_at IS NULL
  WHERE
    x.id = i
    AND EXISTS (
      SELECT
        1
      FROM
        item_version v
      WHERE
        v.item_id = n.id
        AND v.status <> 'rejected'
        AND open_ok (v.hash))
  ORDER BY
    n.rev_order DESC
  LIMIT 1
$$;

CREATE FUNCTION get_spots (
  pass text,
  ids bigint[],
  as_of date DEFAULT CURRENT_DATE
)
  RETURNS TABLE (
      piece_id bigint,
      title text,
      state text,
      space text,
      kind text,
      unit text,
      SYSTEM text,
      box numeric[],
      t0 numeric,
      t1 numeric,
      element text,
      layer text,
      record text,
      outline jsonb,
      file text,
      part_file text,
      coverage jsonb
)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    s.title,
    s.state,
    CASE WHEN words_ok (r.hash) THEN
      c.name
    ELSE
      c.kind
    END,
    c.kind,
    c.unit,
    c.system,
    o.box,
    o.t0,
    o.t1,
    o.element,
    o.layer,
    o.record,
    CASE WHEN words_ok (r.hash)
      OR o.outline::text !~ '[[:alpha:]]' THEN
      o.outline
    END,
    r.hash,
    (
      SELECT
        f.hash
      FROM
        file_part f
      WHERE
        f.set_hash = r.hash
        AND f.n = o.part),
    what_read (r.hash)
  FROM
    piece p
    JOIN reading r ON r.id = p.reading_id
      AND r.live
  CROSS JOIN LATERAL state_of (me, r.hash, p.id, as_of) s
  JOIN spot o ON o.piece_id = p.id
  JOIN space c ON c.id = o.space_id
WHERE
  p.id = ANY (ids)
    AND ai_limit (r.hash) <> 'nothing'
    AND (words_ok (r.hash)
      OR num_nonnulls (o.element, o.layer, o.record) = 0)
  ORDER BY
    p.id,
    o.id;
END
$$;

CREATE FUNCTION get_seen (
  pass text,
  ids bigint[],
  as_of date DEFAULT CURRENT_DATE
)
  RETURNS TABLE (
      piece_id bigint,
      name text,
      value text,
      unit text,
      how text,
      sure real,
      certain boolean,
      title text,
      state text,
      file text,
      spot bigint
)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    s.name,
    COALESCE(s.num::text, s.txt, s.at::text),
    s.unit,
    CASE WHEN c.made LIKE '%by_ai' THEN
      c.made
    ELSE
      s.how
    END,
    s.sure,
    s.how IN ('from_file', 'measured')
    AND c.made IN ('from_file', 'measured'),
    z.title,
    z.state,
    r.hash,
    s.spot_id
  FROM
    piece p
    JOIN reading r ON r.id = p.reading_id
      AND r.live
  CROSS JOIN LATERAL state_of (me, r.hash, p.id, as_of) z
  JOIN seen s ON s.piece_id = p.id
  JOIN recipe c ON c.id = s.recipe_id
  CROSS JOIN LATERAL ai_limit (r.hash) l
WHERE
  p.id = ANY (ids)
    AND seen_ok (l, CASE WHEN c.made LIKE '%by_ai' THEN
        c.made
      ELSE
        s.how
      END, s.name, s.txt)
  ORDER BY
    p.id,
    (s.how IN ('from_file', 'measured')) DESC,
    s.id;
END
$$;

CREATE FUNCTION get_notes (
  pass text,
  i bigint
)
  RETURNS TABLE (
      body text,
      who text,
      at timestamptz
)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  SELECT
    n.body,
    n.who,
    n.at
  FROM
    note n
  WHERE
    n.item_id = i
    AND can_item (me, i)
  ORDER BY
    n.id;
END
$$;

-- which version of an item counts today, and is it read?
CREATE FUNCTION pick (
  i bigint,
  as_of date
)
  RETURNS TABLE (
      hash text,
      status text,
      reading_id bigint,
      newer_unchecked boolean
)
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    v.hash,
    v.status,
    (
      SELECT
        r.id
      FROM
        reading r
      WHERE
        r.hash = v.hash
        AND r.live),
    v.status = 'current'
    AND EXISTS (
      SELECT
        1
      FROM
        item_version n
      WHERE
        n.item_id = i
        AND n.status = 'unchecked'
        AND n.id > v.id)
  FROM (
    SELECT
      x.*,
      CASE WHEN x.file_date <= x.seen_at + interval '1 day' THEN
        x.file_date
      END d
    FROM
      item_version x
    WHERE
      x.item_id = i) v
WHERE
  v.status NOT IN ('rejected', 'draft', 'withdrawn')
  AND (v.d IS NULL
    OR v.d < as_of + 1)
ORDER BY
  COALESCE(v.in_force @> as_of, FALSE) DESC,
  (v.status = 'current') DESC,
  v.d DESC NULLS LAST,
  v.id DESC
LIMIT 1
$$;

-- a date in the future is a wrong clock: ignored, and counted in the control room
-- count or add objects in one drawing or model. result: ok = exact · at_least = file or fields incomplete · unknown_word = the file has no such word, here are its own words · newest_not_read · not_read · mixed_units · ai_guess (found by looking at a picture) · not_allowed. A bare zero is never given for something not understood.
CREATE FUNCTION count_objects (
  pass text,
  i bigint,
  cat text,
  want jsonb DEFAULT '{}',
  add_up text DEFAULT NULL,
  as_of date DEFAULT CURRENT_DATE
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
  k record;
  n bigint;
  lack bigint;
  miss bigint;
  un text[];
  tot numeric;
  ids text[];
  cov jsonb;
  w record;
  vals text[];
  any_have boolean;
  extra jsonb;
BEGIN
  IF NOT can_item (me, i) THEN
    RETURN '{"result":"none"}';
  END IF;
  SELECT
    * INTO k
  FROM
    pick (i, as_of);
  IF NOT FOUND OR NOT open_ok (k.hash) THEN
    RETURN '{"result":"none"}';
  END IF;
  IF NOT words_ok (k.hash) THEN
    RETURN '{"result":"not_allowed"}';
  END IF;
  cov := what_read (k.hash);
  extra := jsonb_build_object('coverage', cov, 'status', k.status, 'newer_file_waiting',
    k.newer_unchecked, 'newer_revision', newer_rev (me, i), 'file', k.hash);
  IF k.reading_id IS NULL OR cov ->> 'read' NOT IN ('ok', 'partial') OR NOT EXISTS (
    SELECT
      1
    FROM
      element e
    WHERE
      e.reading_id = k.reading_id) THEN
    RETURN jsonb_build_object('result', CASE WHEN EXISTS (
        SELECT
          1
        FROM item_version o
        JOIN reading r ON r.hash = o.hash
          AND r.live
        WHERE
          o.item_id = i
          AND o.hash <> k.hash) THEN
        'newest_not_read'
      ELSE
        'not_read'
      END) || extra;
  END IF;
  IF NOT EXISTS (
    SELECT
      1
    FROM
      element e
    WHERE
      e.reading_id = k.reading_id
      AND e.category = lower(cat)) THEN
  RETURN jsonb_build_object('result', 'unknown_word', 'word', cat, 'known', (
      SELECT
        jsonb_agg(DISTINCT e.category)
      FROM element e
      WHERE
        e.reading_id = k.reading_id)) || extra;
END IF;
  FOR w IN
  SELECT
    key,
    value
  FROM
    jsonb_each_text(want || CASE WHEN add_up IS NULL THEN
        '{}'
      ELSE
        jsonb_build_object('+' || add_up, '')
      END)
    LOOP
      SELECT
        array_agg(DISTINCT x) FILTER (WHERE x IS NOT NULL) INTO vals
FROM (
  SELECT
    CASE w.key
    WHEN 'level' THEN
      e.level
    WHEN 'layer' THEN
      e.layer
    WHEN 'name' THEN
      e.name
    ELSE
      e.props #>> ARRAY[ltrim(w.key, '+'), 'v']
    END x
  FROM
    element e
  WHERE
    e.reading_id = k.reading_id
    AND e.category = lower(cat)) y;
      IF vals IS NULL THEN
	RETURN jsonb_build_object('result', 'unknown_word', 'word', ltrim(w.key,
	  '+'), 'known', (
            SELECT
              jsonb_agg(DISTINCT p)
            FROM element e
          CROSS JOIN LATERAL jsonb_object_keys(e.props) p
          WHERE
            e.reading_id = k.reading_id
            AND e.category = lower(cat))) || extra;
      END IF;
      IF w.key NOT LIKE '+%' AND NOT EXISTS (
        SELECT
          1
        FROM
          unnest(vals) z
        WHERE
          lower(z) = lower(w.value)) THEN
	RETURN jsonb_build_object('result', 'unknown_word', 'word', w.value,
	  'known', to_jsonb (vals[1:50])) || extra;
      END IF;
    END LOOP;
  WITH e AS (
    SELECT
      e.*,
      (
        SELECT
          bool_and(COALESCE(lower(
                CASE f.key
                WHEN 'level' THEN
                  e.level
                WHEN 'layer' THEN
                  e.layer
                WHEN 'name' THEN
                  e.name
                ELSE
                  e.props #>> ARRAY[f.key, 'v']
                END) = lower(f.value), TRUE))
        FROM
          jsonb_each_text(want) f) AS maybe,
      (
        SELECT
          bool_or(
            CASE f.key
            WHEN 'level' THEN
              e.level
            WHEN 'layer' THEN
              e.layer
            WHEN 'name' THEN
              e.name
            ELSE
              e.props #>> ARRAY[f.key, 'v']
            END IS NULL)
        FROM
          jsonb_each_text(want) f) AS lacks
    FROM
      element e
    LEFT JOIN space s ON s.id = e.space_id
  WHERE
    e.reading_id = k.reading_id
    AND e.category = lower(cat)
    AND COALESCE(s.counts, TRUE))
SELECT
  COALESCE(sum(qty) FILTER (WHERE NOT COALESCE(lacks, FALSE)), 0),
  COALESCE(sum(qty) FILTER (WHERE lacks), 0),
  COALESCE(sum(qty) FILTER (WHERE NOT COALESCE(lacks, FALSE)
AND add_up IS NOT NULL
AND e.props #> ARRAY[add_up, 'v'] IS NULL), 0),
  array_agg(DISTINCT e.props #>> ARRAY[add_up, 'u']) FILTER (WHERE NOT COALESCE(lacks, FALSE)
  AND e.props #> ARRAY[add_up, 'v'] IS NOT NULL),
sum(qty * CASE WHEN jsonb_typeof(e.props #> ARRAY[add_up, 'v']) = 'number' THEN
    (e.props #>> ARRAY[add_up, 'v'])::numeric
  END) FILTER (WHERE NOT COALESCE(lacks, FALSE)),
(array_agg(e.uid ORDER BY e.uid) FILTER (WHERE NOT COALESCE(lacks, FALSE)))[1:50] INTO n,
  lack,
  miss,
  un,
  tot,
  ids
FROM
  e
WHERE
  COALESCE(maybe, TRUE);
  IF add_up IS NOT NULL AND (cardinality(un) > 1 OR un[1] IS NULL AND n > miss) THEN
    RETURN jsonb_build_object('result', 'mixed_units', 'units', un) || extra;
  END IF;
  RETURN jsonb_build_object('result', CASE WHEN COALESCE((
      SELECT
        c.made
      FROM reading r
      JOIN recipe c ON c.id = r.recipe_id
      WHERE
        r.id = k.reading_id), 'x')
  NOT IN ('from_file', 'measured') THEN
      'ai_guess'
    WHEN lack > 0
      OR miss > 0
      OR NOT (cov ->> 'complete')::boolean THEN
      'at_least'
    ELSE
      'ok'
    END, 'count', n, 'total', tot, 'unit', un[1], 'without_value', miss,
      'without_filter_value', lack, 'objects', to_jsonb (ids)) || extra;
END
$$;

-- across all files: "which projects have a room over 100 sqm". Always says how many of the person's drawing files could not be fully read, so "none" is never bare.
CREATE FUNCTION find_objects (
  pass text,
  cat text,
  fld text,
  op text,
  val numeric,
  u text,
  top int DEFAULT 20
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
  b unit;
  res jsonb;
  un int;
  gp int;
  h record;
  it record;
  more boolean := FALSE;
BEGIN
  IF NOT EXISTS (
    SELECT
      1
    FROM
      find_by f
    WHERE
      f.category = lower(cat)
      AND f.field = fld) THEN
  RETURN jsonb_build_object('result', 'unknown_word', 'known', (
      SELECT
        jsonb_agg(category || '.' || field)
      FROM find_by));
END IF;
  SELECT
    * INTO b
  FROM
    unit x
  WHERE
    x.id = lower(u);
  IF NOT FOUND THEN
    RETURN '{"result":"unknown_unit"}';
  END IF;
  IF op NOT IN ('>', '<') THEN
    RAISE EXCEPTION 'use > or <';
  END IF;
  res := '[]';
  FOR h IN
  SELECT
    n.reading_id,
    r.hash,
    COALESCE(c.made, 'guessed_by_ai') made,
    sum(n.qty) c,
    max(n.num) mx,
    min(n.num) mn,
    (array_agg(n.uid ORDER BY CASE WHEN op = '>' THEN
          - n.num
        ELSE
          n.num
        END))[1] one
  FROM
    element_num n
    JOIN reading r ON r.id = n.reading_id
      AND r.live
  LEFT JOIN recipe c ON c.id = r.recipe_id
WHERE
  n.category = lower(cat)
  AND n.field = fld
  AND n.unit = b.base
  AND ((op = '>'
      AND n.num > val * b.factor)
    OR (op = '<'
      AND n.num < val * b.factor))
GROUP BY
  1, 2, 3
ORDER BY
  CASE WHEN op = '>' THEN
    - max(n.num)
  ELSE
    min(n.num)
  END, 1 LOOP
    CONTINUE
    WHEN NOT open_ok (h.hash)
      OR NOT words_ok (h.hash);
    FOR it IN
    SELECT
      i.id,
      i.title
    FROM
      item_version v
      JOIN item i ON i.id = v.item_id
        AND i.role = 'work'
      JOIN LATERAL pick (i.id, CURRENT_DATE) k ON k.hash = h.hash
WHERE
  v.hash = h.hash
  AND v.status <> 'rejected'
  AND can_item (me, i.id)
  LOOP
    IF jsonb_array_length(res) >= least (top, 200) THEN
      more := TRUE;
      EXIT;
    END IF;
    res := res || jsonb_build_object('item', it.id, 'title', it.title, 'objects',
      h.c, 'biggest', round(h.mx / b.factor, 3), 'smallest', round(h.mn / b.factor, 3),
      'unit', b.id, 'one', h.one, 'how', h.made, 'newer_revision', newer_rev
      (me, it.id), 'coverage', what_read (h.hash));
  END LOOP;
    EXIT
    WHEN more;
  END LOOP;
  SELECT
    count(*) INTO un
  FROM (
    SELECT
      1
    FROM
      original o
      JOIN format f ON f.id = o.format_id
        AND (f.has_objects
          OR f.id = 'unknown')
      JOIN item_version v ON v.hash = o.hash
      JOIN item i ON i.id = v.item_id
        AND i.role = 'work'
        AND i.deleted_at IS NULL
    WHERE
      o.state <> 'ok'
      AND can_item (me, i.id)
    LIMIT 1000) z;
  SELECT
    count(*) INTO gp
  FROM (
    SELECT
      1
    FROM
      gap q
      JOIN reading r ON r.id = q.reading_id
        AND r.live
    WHERE
      q.category = lower(cat)
      AND q.field = fld
      AND can_file (me, r.hash)
    LIMIT 1000) z;
  RETURN jsonb_build_object('result', CASE WHEN res = '[]'
      AND un + gp > 0 THEN
      'none_in_read_files'
    WHEN res = '[]' THEN
      'none'
    WHEN un + gp > 0 THEN
      'at_least'
    ELSE
      'ok'
    END, 'rows', res, 'more', more, 'files_not_fully_read', un, 'files_with_missing_values', gp);
END
$$;

CREATE FUNCTION find_by_place_time (
  pass text,
  t_from timestamptz,
  t_to timestamptz,
  near_lon numeric DEFAULT NULL,
  near_lat numeric DEFAULT NULL,
  metres numeric DEFAULT 500,
  formats text[] DEFAULT NULL,
  top int DEFAULT 50
)
  RETURNS TABLE (
      piece_id bigint,
      title text,
      at timestamptz,
      lon numeric,
      lat numeric,
      how text,
      away_m numeric
)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
  dy float8 := metres / 110574.0;
  dx float8 := metres / (111320.0 * greatest (cos(radians(COALESCE(near_lat, 0))), 0.01));
BEGIN
  RETURN QUERY
  SELECT
    *
  FROM (
    SELECT
      w.piece_id,
      s.title,
      w.at,
      w.lon,
      w.lat,
      w.how,
      round((111194.9 * degrees(acos(least (1, sin(radians(w.lat)) * sin(radians(near_lat)) +
	cos(radians(w.lat)) * cos(radians(near_lat)) * cos(radians(w.lon - near_lon))))) / 57.29577951 *
	57.29577951)::numeric, 0) d
    FROM
      where_when w
      JOIN reading r ON r.id = w.reading_id
        AND r.live
      JOIN original o ON o.hash = r.hash
      CROSS JOIN LATERAL state_of (me, r.hash, w.piece_id, CURRENT_DATE) s
    WHERE
      ai_limit (r.hash) <> 'nothing'
      AND (t_from IS NULL
        OR w.at >= t_from)
      AND (t_to IS NULL
        OR w.at < t_to)
      AND (formats IS NULL
        OR o.format_id = ANY (formats))
      AND (near_lon IS NULL
        OR (w.lon IS NOT NULL
	  AND point(w.lon::float8, w.lat::float8) <@ box(point(near_lon - dx, near_lat - dy), point(near_lon
	    + dx, near_lat + dy))))) q
WHERE
  near_lon IS NULL
    OR q.d <= metres
  ORDER BY
    q.at
  LIMIT least (top, 200);
END
$$;

-- one sensor over many files, by real clock time, whole blocks. Uses only the version that counts today. Says what is missing, partly read, or covered twice.
CREATE FUNCTION ask_sensor (
  pass text,
  th bigint,
  nm text,
  a timestamptz,
  b timestamptz
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
  r jsonb;
  ids bigint[];
  stop int;
  part int;
  un text[];
BEGIN
  IF NOT can_thing (me, th) OR b <= a THEN
    RETURN '{"result":"none"}';
  END IF;
  SELECT
    array_agg(g.id) FILTER (WHERE words_ok (d.hash)),
    count(*) FILTER (WHERE NOT words_ok (d.hash)),
    count(*) FILTER (WHERE o.state <> 'ok'),
    array_agg(DISTINCT g.unit) INTO ids,
    stop,
    part,
    un
  FROM
    signal g
    JOIN reading d ON d.id = g.reading_id
      AND d.live
    JOIN original o ON o.hash = d.hash
  WHERE
    g.thing_id = th
    AND g.name = nm
    AND g.starts_at < b
    AND g.starts_at + make_interval(secs => (g.blocks_expected * g.block_seconds)::float8) > a
    AND can_file (me, d.hash)
    AND EXISTS (
      SELECT
        1
      FROM
        item_version v
        JOIN LATERAL pick (v.item_id, CURRENT_DATE) k ON k.hash = d.hash
      WHERE
        v.hash = d.hash
        AND can_item (me, v.item_id));
  IF ids IS NULL THEN
    RETURN jsonb_build_object('result', CASE WHEN stop > 0 THEN
        'not_allowed'
      ELSE
        'gap'
      END);
  END IF;
  IF cardinality(un) > 1 THEN
    RETURN '{"result":"mixed_units"}';
  END IF;
  WITH z AS (
    SELECT
      c.*,
      g.starts_at + make_interval(secs => (c.n * g.block_seconds)::float8) s,
      g.starts_at + make_interval(secs => ((c.n + 1) * g.block_seconds)::float8) e
    FROM
      signal g
      JOIN signal_block c ON c.signal_id = g.id
    WHERE
      g.id = ANY (ids)
),
y AS (
  SELECT
    *,
    COALESCE(s < max(e) OVER (ORDER BY s, signal_id, n ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), FALSE) twice
  FROM z
  WHERE s < b
  AND e > a
)
SELECT
  jsonb_build_object('result', CASE WHEN count(*) = 0 THEN
      'gap'
    WHEN bool_or(twice) THEN
      'covered_twice'
    WHEN part > 0 THEN
      'partly_read'
    ELSE
      'ok'
    END, 'low', min(lo), 'high', max(hi), 'high_at', (
      SELECT
        s
      FROM y ORDER BY hi DESC, s LIMIT 1), 'average', CASE WHEN NOT bool_or(twice) THEN
  round(sum(total) / sum(cnt), 4)
END, 'unit', un[1], 'from', min(s), 'to', max(e), 'seconds_with_data', CASE WHEN
  NOT bool_or(twice) THEN
  sum(extract(epoch FROM least (e, b) - greatest (s, a)))
END, 'seconds_asked', extract(epoch FROM b - a)) INTO r
FROM
  y;
  RETURN r;
END
$$;

CREATE FUNCTION get_shown (
  pass text,
  h text
)
  RETURNS TABLE (
      kind text,
      stored_at text
)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF can_file (me, h) AND ai_limit (h) <> 'nothing' THEN
    RETURN QUERY
    SELECT
      s.kind,
      s.stored_at
    FROM
      shown_as s
      JOIN reading r ON r.id = s.reading_id
        AND r.live
    WHERE
      r.hash = h;
  END IF;
END
$$;

-- what is inside one item: kinds of objects, signals, parts, files inside, linked files missing
CREATE FUNCTION list_contents (
  pass text,
  i bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
  k record;
BEGIN
  IF NOT can_item (me, i) THEN
    RETURN '{"result":"none"}';
  END IF;
  SELECT
    * INTO k
  FROM
    pick (i, CURRENT_DATE);
  IF NOT FOUND OR NOT open_ok (k.hash) THEN
    RETURN '{"result":"none"}';
  END IF;
  IF NOT words_ok (k.hash) THEN
    RETURN jsonb_build_object('result', 'protected', 'files_in_set', (
        SELECT
          count(*)
        FROM file_part
        WHERE
          set_hash = k.hash));
  END IF;
  RETURN jsonb_build_object('result', 'ok', 'coverage', what_read (k.hash), 'objects', (
      SELECT
        jsonb_object_agg(category, n)
      FROM (
        SELECT
          category, sum(qty) n FROM element
        WHERE
          reading_id = k.reading_id GROUP BY 1) x), 'levels', (
          SELECT
            jsonb_agg(DISTINCT level)
          FROM element
        WHERE
          reading_id = k.reading_id
          AND level IS NOT NULL), 'signals', (
          SELECT
            jsonb_agg(jsonb_build_object('name', name, 'unit', unit, 'thing', thing_id))
          FROM signal
        WHERE
          reading_id = k.reading_id), 'files_in_set', (
          SELECT
            count(*)
          FROM file_part
        WHERE
          set_hash = k.hash), 'inside', (
          SELECT
            jsonb_agg(jsonb_build_object('item', c.id, 'title', c.title))
          FROM item c
        WHERE
          c.parent_item = i
          AND can_item (me, c.id)), 'missing_links', (
          SELECT
            jsonb_agg(said)
          FROM needs
        WHERE
          item_id = i
          AND found_item IS NULL));
END
$$;

CREATE FUNCTION find_files (
  pass text,
  words text,
  formats text[] DEFAULT NULL,
  also_library boolean DEFAULT FALSE,
  top int DEFAULT 20
)
  RETURNS TABLE (
      id bigint,
      title text,
      format text,
      ROLE text,
      newer_revision jsonb,
      coverage jsonb
)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY WITH f AS MATERIALIZED (
    SELECT
      i.id,
      i.title,
      i.role,
      k.hash,
      o.format_id
    FROM
      item i
    CROSS JOIN LATERAL pick (
      i.id, CURRENT_DATE
) k
    JOIN original o ON o.hash = k.hash
  WHERE (
    words = ''
    OR i.title ILIKE '%' || regexp_replace(
      words, '([%_\\])', '\\\1', 'g'
) || '%'
)
    AND i.deleted_at IS NULL
    AND (
      formats IS NULL
      OR o.format_id = ANY (
        formats
)
)
    AND (
      also_library
      OR i.role = 'work'
)
    AND o.state <> 'quarantined'
    AND can_item (
      me, i.id
)
  ORDER BY
    i.id DESC
  LIMIT least (
    top, 100
))
SELECT
  f.id,
  f.title,
  f.format_id,
  f.role,
  newer_rev (me, f.id),
  what_read (f.hash)
FROM
  f
ORDER BY
  f.id DESC;
END
$$;

-- 12. nothing is slipped into a reading in use, nothing read is edited
CREATE FUNCTION fixed ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'what was read is never edited; make a new reading';
END
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY '{element,element_link,spot,space,space_map,signal,shown_as}'::text[] LOOP
    EXECUTE format('CREATE TRIGGER closed_reading BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION closed_reading()', t);
  END LOOP;
  FOREACH t IN ARRAY '{element,element_link,spot,space,signal,signal_block,seen,where_when,file_part,tally}'::text[] LOOP
    EXECUTE format('CREATE TRIGGER fixed BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION fixed()', t);
  END LOOP;
END
$$;

CREATE TRIGGER q2
  AFTER INSERT OR DELETE ON seen
  FOR EACH ROW
  EXECUTE FUNCTION q2 ();

CREATE VIEW control_room_more AS
SELECT
  'files we cannot read: ' || state AS what,
  count(*) AS n
FROM
  original
WHERE
  state NOT IN ('ok', 'waiting')
GROUP BY
  state
UNION ALL
SELECT
  'linked files missing',
  count(*)
FROM
  needs
WHERE
  found_item IS NULL
UNION ALL
SELECT
  'files dated in the future (wrong clock)',
  count(*)
FROM
  item_version
WHERE
  file_date > seen_at + interval '1 day'
UNION ALL
SELECT
  'files of unknown kind',
  count(*)
FROM
  original
WHERE
  format_id = 'unknown'
UNION ALL
SELECT
  'files whose words are hidden by a label',
  count(DISTINCT v.hash)
FROM
  item_care c
  JOIN care k ON k.label = c.label
    AND k.ai_may IN ('show_only', 'nothing')
  JOIN item_version v ON v.item_id = c.item_id
UNION ALL
SELECT
  'small pictures and copies still to delete',
  count(*)
FROM
  to_delete
WHERE
  done_at IS NULL
UNION ALL
SELECT
  'readers in use without a licence note',
  count(DISTINCT reader)
FROM
  reading r
WHERE
  live
  AND NOT EXISTS (
    SELECT
      1
    FROM
      plug p
    WHERE
      p.name = r.reader
      AND p.version = r.reader_version);

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION get_spots, get_seen, get_notes, count_objects, find_objects, find_by_place_time,
  ask_sensor, get_shown, list_contents, find_files TO forge_chat;

GRANT EXECUTE ON FUNCTION add_note TO forge_app;

REVOKE INSERT ON recipe FROM forge_worker;

GRANT INSERT (step, name, version, model, settings_hash) ON recipe TO forge_worker;

GRANT INSERT ON space, space_map, spot, seen, where_when, element, element_link, signal, signal_block,
  shown_as, needs TO forge_worker;

GRANT SELECT ON space, spot, seen, element, signal, format, plug, needs, look_model, seen_name, to_delete,
  file_part, thing TO forge_worker;

GRANT UPDATE (found_item) ON needs TO forge_worker;

GRANT UPDATE (done_at) ON to_delete TO forge_worker;

GRANT EXECUTE ON FUNCTION set_state TO forge_worker;

GRANT INSERT ON seen, VIEW, card, where_when TO forge_ai;

GRANT SELECT ON recipe, seen_name, look_model, unit TO forge_ai;

GRANT EXECUTE ON FUNCTION ai_read TO forge_ai;

GRANT INSERT (step, name, version, model, settings_hash) ON recipe TO forge_ai;

GRANT INSERT ON tally TO forge_counter;

GRANT SELECT ON reading, original TO forge_counter;

GRANT EXECUTE ON FUNCTION index_ok TO forge_worker;

REVOKE INSERT ON reading FROM forge_worker;

GRANT INSERT (hash, reader, reader_version, pages_in_file, recipe_id, again) ON reading TO forge_worker;

GRANT INSERT ON item_care, file_part TO forge_loader;

GRANT SELECT ON care, format, file_part TO forge_loader;

GRANT EXECUTE ON FUNCTION release_file, set_hold, end_hold, custody_ok, fix_care, fix_revision, trust_recipe,
  set_kind TO forge_checker;

GRANT SELECT ON control_room_more, hold, custody TO forge_checker;
