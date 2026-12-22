-- The door for the law library, and collecting from official sites.

-- 9 THE DOORS. The app sets forge.place in the same transaction; if it forgets, place-bound laws answer "depends on the city".
CREATE FUNCTION asked_place ()
  RETURNS bigint
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    NULLIF (current_setting('forge.place', TRUE), '')::bigint
$$;

-- What to say about a law paper that is not in the register. The paper cards replace this with what they know.
CREATE FUNCTION unsigned_words (h text, pid bigint, d date)
  RETURNS text
  LANGUAGE sql
  STABLE
  AS $$
  SELECT 'not checked: not in the register'
$$;

ALTER FUNCTION state_of (text[], text, bigint, date) RENAME TO state_of_core;

CREATE FUNCTION state_of (
  me text[],
  h text,
  pid bigint,
  as_of date
)
  RETURNS TABLE (
      item_id bigint,
      title text,
      state text,
      changed_to text
)
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    c.item_id,
    c.title,
    CASE WHEN l.id IS NULL THEN
      CASE WHEN y.authority = 'law' THEN
        unsigned_words (h, pid, COALESCE(as_of, CURRENT_DATE))
      ELSE
        c.state
    END
    WHEN c.state NOT LIKE 'clause %'
      AND c.state NOT IN ('in force') THEN
      CASE WHEN o.answer LIKE 'yes%' THEN
        c.state
      ELSE
        c.state || ' (' || o.answer || ': ' || o.why || ')'
    END
    WHEN o.answer LIKE 'yes%' THEN
      c.state
    ELSE
      o.answer || ': ' || o.why
    END || COALESCE(' (asked for: ' || (
        SELECT
          name
        FROM thing
        WHERE
          id = asked_place ()) || ')', '') || CASE WHEN cardinality(o.warn) > 0 THEN
      ' (note: ' || array_to_string(o.warn, '; ') || ')'
    ELSE
      ''
    END || CASE WHEN b.bad THEN
      ' (note: a paper that changed this clause is itself not certain here; its words are not shown)'
    ELSE
      ''
    END,
    CASE WHEN b.bad THEN
      NULL
    ELSE
      c.changed_to
    END
  FROM
    state_of_core (me, h, pid, COALESCE(as_of, CURRENT_DATE)) c
  JOIN item i ON i.id = c.item_id
  JOIN item_type y ON y.id = i.type_id
  LEFT JOIN law l ON l.item_id = c.item_id
  LEFT JOIN LATERAL ( WITH RECURSIVE up AS (
      SELECT
        p.clause_key,
        p.parent_id,
        1 n
      FROM
        piece p
      WHERE
        p.id = pid
      UNION ALL
      SELECT
        p.clause_key,
        p.parent_id,
        up.n + 1
      FROM
        piece p
        JOIN up ON p.id = up.parent_id
)
      SELECT
        clause_key
      FROM
        up
      WHERE
        clause_key IS NOT NULL
      ORDER BY
        n
      LIMIT 1) k ON TRUE
  LEFT JOIN LATERAL law_on (l.id, COALESCE(as_of, CURRENT_DATE), asked_place (), k.clause_key) o ON l.id IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT
      EXISTS (
        SELECT
          1
        FROM
          clause_change q
          LEFT JOIN item_version qv ON qv.hash = q.by_hash
          LEFT JOIN law a ON a.item_id = qv.item_id
          LEFT JOIN LATERAL law_on (a.id, COALESCE(as_of, CURRENT_DATE), asked_place (), NULL) ao ON a.id IS NOT NULL
        WHERE
          q.law_item = c.item_id
          AND q.approved
          AND q.from_date <= COALESCE(as_of, CURRENT_DATE)
          AND (k.clause_key IS NULL
            OR touches (q.clause_key, k.clause_key))
          AND COALESCE(ao.answer, '')
          NOT LIKE 'yes%') AS bad) b ON TRUE
$$;

ALTER FUNCTION get_fact (text, text, bigint, jsonb, date) RENAME TO get_fact_core;

CREATE FUNCTION get_fact (
  pass text,
  ftype text,
  thing bigint,
  conds jsonb,
  as_of date DEFAULT CURRENT_DATE
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  r jsonb;
  o record;
  l bigint;
  pl bigint := COALESCE(asked_place (), (
    SELECT
      id
    FROM thing t
    WHERE
      t.id = thing
      AND t.kind = 'place'));
  fp bigint;
BEGIN
  SELECT
    t.id INTO fp
  FROM
    thing t
  WHERE
    t.id = thing
    AND t.kind = 'place';
  IF fp IS NOT NULL AND asked_place () IS NOT NULL AND NOT fp = ANY (place_up (asked_place ())) THEN
    RETURN jsonb_build_object('result', 'not_certain', 'why', 'that figure is about another place');
  END IF;
  IF as_of IS NULL THEN
    RAISE EXCEPTION 'which date?';
  END IF;
  r := get_fact_core (pass, ftype, thing, conds, as_of);
  IF r ->> 'result' = 'conflict' THEN
    RETURN jsonb_build_object('result', 'conflict', 'files', (
        SELECT
          jsonb_agg(jsonb_build_object('file', e -> 'file', 'page', e -> 'page'))
        FROM jsonb_array_elements(r -> 'all') e));
  END IF;
  IF r ->> 'result' <> 'ok' THEN
    RETURN r;
  END IF;
  SELECT
    w.id INTO l
  FROM
    item_version v
    JOIN law w ON w.item_id = v.item_id
  WHERE
    v.hash = r ->> 'file'
  LIMIT 1;
  IF l IS NULL THEN
    RETURN jsonb_build_object('result', 'not_certain', 'why', 'its paper is not in the register',
      'file', r -> 'file', 'page', r -> 'page');
  END IF;
  SELECT
    * INTO o
  FROM
    law_on (l, as_of, pl, r ->> 'clause');
  IF o.answer NOT LIKE 'yes%' OR o.warn && ARRAY['a change to this law is not fully entered yet', 'a known change to this law is not in our library'] OR (o.answer LIKE
    'yes%' AND r ->> 'clause' IS NULL AND EXISTS (
    SELECT
      1
    FROM
      good_event
    WHERE
      law_id = l AND clauses IS NOT NULL)) THEN
    RETURN jsonb_build_object('result', 'not_certain', 'why', o.answer || ': '
      || o.why, 'warn', to_jsonb (o.warn), 'file', r -> 'file', 'page', r
      -> 'page');
  END IF;
  -- the page, never the bare figure
  RETURN r || jsonb_build_object('warn', to_jsonb (o.warn), 'since', o.why);
END
$$;

-- which layers do we know for this place? A layer with nothing is said, not hidden.
CREATE FUNCTION layers_at (
  p bigint,
  d date DEFAULT CURRENT_DATE
)
  RETURNS TABLE (
      layer text,
      laws bigint,
      in_force bigint,
      says text
)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
  SELECT
    y,
    count(l.id),
    count(l.id) FILTER (WHERE o.answer LIKE 'yes%'),
    CASE WHEN count(l.id) = 0 THEN
      'not searched yet'
    WHEN count(l.id) FILTER (WHERE o.answer LIKE 'yes%') = 0 THEN
      'known, none confirmed'
    ELSE
      'known'
    END
  FROM
    unnest('{national,state,authority,plan,overlay,order}'::text[]) y
  LEFT JOIN law l ON l.layer = y
    AND l.place_id = ANY (place_up (p))
  LEFT JOIN LATERAL law_on (l.id, d, p) o ON l.id IS NOT NULL
  GROUP BY
    y
$$;

-- 10 COLLECTING
CREATE FUNCTION due_sites (
  n int
)
  RETURNS TABLE (
      source_id bigint,
      url text,
      way text,
      settings jsonb
)
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
  WITH d AS (
    SELECT
      s.source_id
    FROM
      law_site s
      JOIN site_reader r ON r.source_id = s.source_id
        AND r.live
    WHERE
      s.next_due <= now()
      AND NOT s.paused
      AND s.rights = 'ok'
      AND s.way <> 'by_hand'
      AND s.role <> 'lead_only'
    ORDER BY
      s.next_due
    LIMIT n
    FOR UPDATE
      OF s SKIP LOCKED
),
u AS (
  UPDATE
    law_site s
  SET
    last_try = now(),
    next_due = now() + least (s.every, interval '2 hours')
  FROM
    d
  WHERE
    s.source_id = d.source_id
  RETURNING
    s.source_id,
    s.url,
    s.way
)
SELECT
  u.*,
  r.settings
FROM
  u
  JOIN site_reader r ON r.source_id = u.source_id
    AND r.live
$$;

CREATE FUNCTION end_check (
  s bigint,
  answer int,
  lines jsonb,
  page_copy text DEFAULT NULL
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  w law_site;
  n int;
  nh int;
  k int;
  g int;
  f int := 0;
  t int := 0;
  v text;
  y text;
  usual numeric;
  slow int;
  ks text[];
  BEFORE text[];
  names text;
  good boolean;
  lost int;
BEGIN
  SELECT
    * INTO w
  FROM
    law_site
  WHERE
    source_id = s
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown site';
  END IF;
  IF w.rights <> 'ok' OR w.paused THEN
    RAISE EXCEPTION 'this site may not be read';
  END IF;
  lines := COALESCE(lines, '[]');
  nh := jsonb_array_length(lines);
  SELECT
    COALESCE(array_agg(DISTINCT x ->> 'key'), '{}') INTO ks
  FROM
    jsonb_array_elements(lines) x
WHERE
  COALESCE(x ->> 'key', '')<>'';
  n := cardinality(ks);
  SELECT
    COALESCE(sum(
	CASE WHEN q.k = '' THEN q.c WHEN q.c>3 THEN q.c-1 ELSE 0 END),0) INTO lost FROM (SELECT COALESCE(x->>'key','') k, count(DISTINCT COALESCE(x ->> 'title', '')) c FROM
	  jsonb_array_elements(lines) x GROUP BY 1) q; -- a page may list one file two or three times
      SELECT
        count(*),
        count(*) FILTER (WHERE NOT f0.key = ANY (ks)),
      string_agg(
      LEFT (f0.title, 60), ' | ') FILTER (WHERE NOT f0.key = ANY (ks)) INTO k,
    g,
    names
  FROM
    found f0
  WHERE
    f0.source_id = s
    AND f0.gone_at IS NULL;
    SELECT
      percentile_cont(0.5) WITHIN GROUP (ORDER BY c.lines) INTO usual
    FROM (
      SELECT
        sc.lines
      FROM
        site_check sc
      WHERE
        sc.source_id = s
          AND sc.id >= COALESCE((
            SELECT
              max(id)
            FROM site_check
            WHERE
              source_id = s
              AND verdict = 'first'), 0)
          AND sc.verdict IN ('first', 'new', 'unchanged', 'changed')
        ORDER BY
          sc.id DESC
        LIMIT 10) c;
    SELECT
      c.keys INTO BEFORE
    FROM
      site_check c
    WHERE
      c.source_id = s
      AND c.verdict IN ('first', 'new', 'unchanged', 'changed')
  ORDER BY
    c.id DESC
  LIMIT 1;
  SELECT
    count(*) INTO slow
  FROM
    found f0
  WHERE
    f0.source_id = s
    AND f0.gone_at > now() - interval '365 days'
    AND f0.gone_why = 'not listed'
    AND f0.gone_at > COALESCE((
      SELECT
        max(at)
      FROM site_check
    WHERE
      source_id = s
      AND verdict = 'first'), '-infinity'); IF answer IS DISTINCT FROM 200 THEN
        v := 'broken'; y := 'answer ' || COALESCE(answer::text, 'none');
        ELSIF n = 0 THEN
        v := 'broken'; y := 'no documents on the page';
        ELSE
          INSERT INTO found_title (
            found_id,
            title,
            listed_date)
          SELECT
            f0.id,
            f0.title,
            f0.listed_date
          FROM
            found f0
            JOIN ( SELECT DISTINCT ON (x ->> 'key')
                x ->> 'key' kk,
                x ->> 'title' tt,
                x ->> 'date' dd
              FROM
                jsonb_array_elements(lines) x) z ON z.kk = f0.key
          WHERE
            f0.source_id = s
            AND NULLIF (z.tt, '') IS NOT NULL AND (z.tt,COALESCE(z.dd,'')) <> (f0.title,
      COALESCE(f0.listed_date, '')); GET DIAGNOSTICS t = ROW_COUNT; UPDATE
      found f0
    SET
      title = z.tt,
      listed_date = z.dd,
      sort = CASE WHEN tidy_title (z.tt) = tidy_title (f0.title) THEN
        f0.sort
      ELSE
        'unsorted'
      END,
      sorted_by = CASE WHEN tidy_title (z.tt) = tidy_title (f0.title) THEN
        f0.sorted_by
      END,
      next_ask = now()
    FROM ( SELECT DISTINCT ON (x ->> 'key')
        x ->> 'key' kk,
        x ->> 'title' tt,
        x ->> 'date' dd
      FROM
        jsonb_array_elements(lines) x) z
  WHERE
    f0.source_id = s
    AND z.kk = f0.key
    AND NULLIF (z.tt, '') IS NOT NULL AND (z.tt,COALESCE(z.dd,'')) <> (f0.title,
    COALESCE(f0.listed_date, '')); INSERT INTO found (
    source_id,
    key,
    title,
    title_from,
    listed_date)
  SELECT DISTINCT ON (x ->> 'key')
    s,
    x ->> 'key',
    COALESCE(NULLIF (x ->> 'title', ''),'(no name)'),COALESCE(x->>'how','?'),x->>'date' FROM jsonb_array_elements(lines) x WHERE COALESCE(x->>'key','') <> '' ON CONFLICT (source_id, key)
  DO UPDATE SET
    gone_at = NULL, gone_why = NULL
  WHERE
    found.gone_at IS NOT NULL; GET DIAGNOSTICS f = ROW_COUNT; -- kept even on a bad day
    IF lost > 0 THEN
        v := 'suspect'; y := nh || ' lines handed in, only ' || n || ' have an address of their own';
        ELSIF w.first_ok_by IS NULL THEN
        v := 'first'; y := n || ' lines: a person must compare this number with the page';
        ELSIF w.rolling THEN
        IF BEFORE IS NOT NULL AND NOT BEFORE && ks THEN
            v := 'suspect'; y := 'nothing in common with the last look: papers may have been missed';
        ELSIF n < usual * 0.5 THEN
            v := 'suspect'; y := n || ' lines, usually ' || usual;
        ELSIF f > 0 THEN
            v := 'new'; y := f || ' new';
        ELSE
          v := 'unchanged'; y := 'overlaps with the last look';
          END IF;
    ELSIF g > greatest (1, k * 0.1) THEN
      v := 'suspect';
      y := g || ' of ' || k || ' known documents not listed';
    ELSIF g + slow > greatest (3, (k + slow) * 0.1) THEN
      v := 'suspect';
      y := (g + slow) || ' known documents lost in a year';
    ELSIF n < usual * 0.9 - 1 THEN
      v := 'suspect';
      y := n || ' lines, usually ' || usual;
    ELSIF k >= 20
        AND f > k * 0.5 THEN
        v := 'suspect';
      y := f || ' new at once: addresses changed?';
    ELSIF g > 0
        OR t > 0 THEN
        v := 'changed';
      y := CASE WHEN g > 0 THEN
        g || ' no longer listed: ' || names || '. '
      ELSE
        ''
      END || CASE WHEN t > 0 THEN
        t || ' renamed. '
      ELSE
        ''
      END || f || ' new';
    ELSIF f > 0 THEN
      v := 'new';
      y := f || ' new';
    ELSE
      v := 'unchanged';
      y := 'all ' || k || ' known documents still listed';
    END IF;
      IF v = 'changed' AND NOT w.rolling THEN
        UPDATE
          found
        SET
          gone_at = now(),
          gone_why = 'not listed'
        WHERE
          source_id = s
          AND gone_at IS NULL
          AND NOT key = ANY (ks);
      END IF;
    END IF;
        good := v IN ('new', 'unchanged', 'changed');
        INSERT INTO site_check (
          source_id,
          answer,
          handed,
          lines,
          fresh,
          gone,
          keys,
          verdict,
          why,
          page_copy)
        VALUES (
          s,
          answer,
          nh,
          n,
          f,
          g,
          CASE WHEN w.rolling
            OR v = 'suspect' THEN
            ks
          ELSE
            '{}'
          END,
          v,
          y,
          page_copy);
        UPDATE
          law_site
        SET
          last_good = CASE WHEN good THEN
            now()
          ELSE
            last_good
          END,
          bad_in_row = CASE WHEN good THEN
            0
          ELSE
            bad_in_row + 1
          END,
          next_due = now() + CASE WHEN good THEN
            every
          ELSE
            least (every, interval '6 hours')
          END
        WHERE
          source_id = s;
        RETURN v;
END
$$;

CREATE FUNCTION add_file (
  f_id bigint,
  h text,
  from_host text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  w law_site;
  home text;
BEGIN
  SELECT
    s.* INTO w
  FROM
    law_site s
    JOIN found f ON f.source_id = s.source_id
  WHERE
    f.id = f_id;
  IF w.source_id IS NULL OR w.rights <> 'ok' OR w.paused THEN
    RAISE EXCEPTION 'this site may not be read';
  END IF;
  home := substring(w.url FROM '^https?://([^/:]+)');
  IF from_host <> home AND NOT from_host = ANY (w.file_hosts) THEN
    RAISE EXCEPTION 'files from % are not allowed for this site', from_host;
  END IF;
  INSERT INTO found_file (
    found_id,
    hash,
    host)
  VALUES (
    f_id,
    h,
    from_host)
ON CONFLICT (
  found_id,
  hash)
  DO UPDATE SET
    got_at = now()
  WHERE
    EXISTS (
      SELECT
        1
      FROM
        found_file o
      WHERE
        o.found_id = found_file.found_id
        AND o.hash <> found_file.hash
        AND o.got_at >= found_file.got_at); -- the site went back to an older file: that is news too
  UPDATE
    found
  SET
    last_full = now(),
    next_ask = now() + interval '90 days'
  WHERE
    id = f_id;
END
$$;

-- whole file fetched and compared; labels from the site are not trusted
CREATE FUNCTION due_files (
  n int
)
  RETURNS TABLE (
      found_id bigint,
      key text
)
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
  WITH d AS (
    SELECT
      f.id
    FROM
      found f
      JOIN law_site s ON s.source_id = f.source_id
        AND s.rights = 'ok'
        AND NOT s.paused
    WHERE
      f.next_ask <= now()
      AND f.gone_at IS NULL
      AND f.sort <> 'other'
    ORDER BY
      f.next_ask
    LIMIT n
    FOR UPDATE
      OF f SKIP LOCKED)
  UPDATE
    found f
  SET
    next_ask = now() + interval '6 hours'
  FROM
    d
  WHERE
    f.id = d.id
  RETURNING
    f.id,
    f.key
$$;

CREATE FUNCTION sort_line (
  f_id bigint,
  s text,
  who text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  UPDATE
    found
  SET
    sort = s,
    sorted_by = who,
    sorted_at = now(),
    other_checked_by = NULL
  WHERE
    id = f_id;
  PERFORM
    note_it ('found', f_id, 'sorted ' || s, 'user:program ' || who);
END
$$;

CREATE FUNCTION cited (
  p bigint,
  a text,
  num text,
  d date,
  nm text,
  by_item bigint,
  changes bigint DEFAULT NULL
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  i bigint;
  m int;
BEGIN
  IF num IS NOT NULL AND d IS NOT NULL THEN
    SELECT
      min(id),
      count(*) INTO i,
      m
    FROM
      law
    WHERE
      place_id = p
      AND number = tidy_no (num)
      AND made_on = d
      AND (a IS NULL
        OR authority IS NULL
        OR authority = tidy_dept (a));
    IF m > 1 THEN
      RAISE EXCEPTION 'which one? % laws have that number and date', m;
    END IF;
    IF i IS NULL AND tidy_no (num) ~ '/(19|20)\d\d' THEN
      -- named before without its date: the same line, now with its date
      UPDATE
        law
      SET
        made_on = d
      WHERE
        id = (
          SELECT
            CASE WHEN count(*) = 1 THEN
              min(id)
            END
          FROM
            law
          WHERE
            place_id = p
            AND number = tidy_no (num)
            AND made_on IS NULL
            AND (a IS NULL
              OR authority IS NULL
              OR authority = tidy_dept (a)))
      RETURNING
        id INTO i;
    END IF;
  ELSIF num IS NOT NULL
      AND tidy_no (num) ~ '/(19|20)\d\d'
      AND 1 = (
        SELECT
          count(*)
        FROM
          law
        WHERE
          place_id = p
          AND number = tidy_no (num)
          AND (a IS NULL
            OR authority IS NULL
            OR authority = tidy_dept (a))) THEN
      -- the number carries its year and only one law here has it
      SELECT
        id INTO i
      FROM
        law
      WHERE
        place_id = p
        AND number = tidy_no (num)
        AND (a IS NULL
          OR authority IS NULL
          OR authority = tidy_dept (a));
  ELSE
    SELECT
      id INTO i
    FROM
      law
    WHERE
      place_id = p
      AND lower(name) = lower(nm)
      AND made_on IS NOT DISTINCT FROM d
      AND number IS NOT DISTINCT FROM tidy_no (num)
    LIMIT 1;
  END IF;
  IF i IS NULL THEN
    INSERT INTO law (
      place_id,
      authority,
      number,
      made_on,
      name,
      known_from,
      changes_law)
    VALUES (
      p,
      a,
      num,
      d,
      nm,
      'named in item ' || by_item,
      changes)
  RETURNING
    id INTO i;
  ELSIF changes IS NOT NULL
      AND changes <> i THEN
      INSERT INTO law_changes (
        amendment,
        main_law)
      VALUES (
        i,
        changes)
    ON CONFLICT
      DO NOTHING;
  END IF;
  RETURN i;
END
$$;

CREATE VIEW possible_double AS
SELECT
  a.id AS one,
  b.id AS two,
  a.name AS name_one,
  b.name AS name_two
FROM
  law a
  JOIN law b ON a.place_id = b.place_id
    AND a.id < b.id
    AND a.made_on IS NOT DISTINCT FROM b.made_on
    AND (regexp_replace(COALESCE(a.number, ''),'\D','', 'g') = regexp_replace(COALESCE(b.number,
      ''),'\D','', 'g'))
        AND (a.number IS NOT NULL
          OR lower(
        LEFT (a.name, 20)) = lower(
      LEFT (b.name, 20)));
