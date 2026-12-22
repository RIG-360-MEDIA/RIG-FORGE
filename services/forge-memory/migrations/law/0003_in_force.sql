-- Was this law, or this clause, in force on that day in that place?

-- 8 THE ONE ANSWER: was this law (or this clause) in force on that day, in that place?
CREATE FUNCTION hits (
  ev_clauses text[],
  c text
)
  RETURNS boolean
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT
    ev_clauses IS NULL
    OR (c IS NOT NULL
      AND EXISTS (
        SELECT
          1
        FROM
          unnest(ev_clauses) x
        WHERE
          touches (c, x)))
$$;

CREATE FUNCTION all_changes (
  m bigint
)
  RETURNS TABLE (
      amendment bigint,
      main_law bigint,
      entered int
)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
  WITH RECURSIVE c AS (
    SELECT
      x.*,
      1 n
    FROM
      law_changes x
    WHERE
      x.main_law = m
    UNION
    SELECT
      x.*,
      c.n + 1
    FROM
      law_changes x
      JOIN c ON x.main_law = c.amendment
    WHERE
      c.n < 8
)
  SELECT DISTINCT
    c.amendment,
    c.main_law,
    c.entered
  FROM
    c
$$;

CREATE FUNCTION law_read (
  l_id bigint,
  d date,
  at_place bigint DEFAULT NULL,
  clause text DEFAULT NULL
)
  RETURNS TABLE (
      answer text,
      why text,
      warn text[]
)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
DECLARE
  l law;
  x law_event;
  up bigint[];
  a text;
  y text;
  on_now boolean := FALSE;
  put_off date;
  started boolean := FALSE;
  part text[] := '{}';
  rl text;
  ad law_event;
  lifted text[];
  left_c text[];
  place_free boolean;
BEGIN
  IF d IS NULL THEN
    RAISE EXCEPTION 'which date?';
  END IF;
  SELECT
    * INTO l
  FROM
    law
  WHERE
    id = l_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  warn := '{}';
  up := place_up (COALESCE(at_place, l.place_id));
  -- warnings
  IF d > CURRENT_DATE THEN
    warn := warn || 'this is what is known today about a future date'::text;
  END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      law_event
    WHERE
      law_id = l_id
      AND ok_by IS NULL
      AND NOT dropped) THEN
  warn := warn || 'a newer paper about this law is being checked'::text;
END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      all_changes (l_id) z
      JOIN law c ON c.id = z.amendment
    WHERE
      c.state <> 'held') THEN
  warn := warn || 'a known change to this law is not in our library'::text;
END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      all_changes (l_id) z
      JOIN law c ON c.id = z.amendment
    WHERE
      c.state = 'held'
      AND z.entered IS NULL) THEN
  warn := warn || 'a change to this law is not fully entered yet'::text;
END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      good_event
    WHERE
      law_id = l_id
      AND kind = 'corrected') THEN
  warn := warn || 'a correction was printed: see it'::text;
END IF;
  FOREACH rl IN ARRAY '{department,gazette}'::text[] LOOP
    IF NOT EXISTS (
      SELECT
        1
      FROM
        law_site s
      WHERE
        s.place_id = ANY (place_up (l.place_id))
        AND s.role = rl)
      OR EXISTS (
        SELECT
          1
        FROM
          law_site s
        WHERE
          s.place_id = ANY (place_up (l.place_id))
          AND s.role = rl
          AND s.rights <> 'refused'
	  AND COALESCE(s.last_good, s.added_at - interval '99 days') <= now() - greatest (s.every * 2,
	    interval '7 days')) THEN
      warn := warn || ('the official ' || rl || ' site has not been checked lately');
  END IF;
END LOOP;
  IF l.layer IN ('unknown', 'state', 'national') AND at_place IS NOT NULL AND at_place <>
    l.place_id AND NOT EXISTS (
    SELECT
      1
    FROM
      place_list_signed p
    WHERE
      p.place_id = at_place) THEN
    warn := warn || 'city, plan and special-zone rules for this place are not listed yet'::text;
  END IF;
  -- anything that hangs on the place, while no place was given
  IF at_place IS NULL AND EXISTS (
    SELECT
      1
    FROM
      good_event g
    WHERE
      g.law_id = l_id AND g.place_id IS NOT NULL AND g.place_id <> l.place_id AND hits (g.clauses, clause) AND NOT EXISTS (
      SELECT
        1
      FROM
        good_event b
      WHERE
        b.ends_event = g.id AND b.on_date <= d AND b.clauses IS NULL AND b.place_id IS NOT DISTINCT FROM g.place_id)) THEN
    RETURN QUERY
    SELECT
      'depends on the city',
      'its state is not the same everywhere: say which city',
      warn;
    RETURN;
  END IF;
  -- whole-law or this-clause events that apply here
  FOR x IN
  SELECT
    *
  FROM
    good_event g
  WHERE
    g.law_id = l_id
    AND (g.place_id IS NULL
      OR g.place_id = ANY (up))
    AND (g.clauses IS NULL
      OR hits (g.clauses, clause))
    AND g.on_date IS NULL
    AND g.kind IN ('starts', 'postponed', 'replaced', 'withdrawn', 'revived',
      'stayed', 'struck_down')
    LOOP
      IF NOT EXISTS (
        SELECT
          1
        FROM
          good_event b
        WHERE
          b.ends_event = x.id
          AND b.on_date <= d
          AND b.clauses IS NULL
          AND (b.place_id IS NULL
            OR b.place_id = ANY (up))) THEN
      RETURN QUERY
      SELECT
        'not certain',
        CASE x.kind
        WHEN 'starts' THEN
          'its start date is not known'
        WHEN 'stayed' THEN
          'a court stopped it, date not known'
        ELSE
          x.kind || ', date not known'
        END,
        warn;
      RETURN;
    END IF;
END LOOP;
  -- struck down, unless restored: reaches back, so said for every date
  FOR x IN
  SELECT
    *
  FROM
    good_event g
  WHERE
    g.law_id = l_id
    AND g.kind = 'struck_down'
    AND (g.place_id IS NULL
      OR g.place_id = ANY (up))
    AND NOT EXISTS (
      SELECT
        1
      FROM
        good_event b
      WHERE
        b.ends_event = g.id
        AND b.on_date <= greatest (d, CURRENT_DATE)
        AND b.clauses IS NULL
        AND (b.place_id IS NULL
          OR b.place_id = ANY (up)))
      LOOP
        IF x.clauses IS NULL OR hits (x.clauses, clause) THEN
          RETURN QUERY
          SELECT
            'no',
            'struck down by a court on ' || COALESCE(x.on_date::text, 'an unknown date') || '; ask a lawyer about earlier approvals',
            warn;
          RETURN;
        ELSE
          part := part || ('struck down: ' || array_to_string(x.clauses, ', '));
        END IF;
      END LOOP;
  SELECT
    max(on_date) INTO put_off
  FROM
    good_event g
  WHERE
    g.law_id = l_id
    AND g.kind = 'postponed'
    AND g.clauses IS NULL
    AND (g.place_id IS NULL
      OR g.place_id = ANY (up));
  FOR x IN
  SELECT
    *
  FROM
    good_event g
  WHERE
    g.law_id = l_id
    AND (g.place_id IS NULL
      OR g.place_id = ANY (up))
    AND g.kind IN ('starts', 'replaced', 'withdrawn', 'revived', 'postponed')
    AND g.on_date <= d
  ORDER BY
    g.on_date,
    (g.kind IN ('replaced', 'withdrawn')),
    g.id LOOP
      IF x.clauses IS NOT NULL AND NOT hits (x.clauses, clause) THEN
        IF x.kind IN ('replaced', 'withdrawn') THEN
          part := part || (x.kind || ': ' || array_to_string(x.clauses, ', '));
        END IF;
        CONTINUE;
      END IF;
      IF x.kind = 'starts' AND put_off IS NOT NULL AND x.clauses IS NULL THEN
        CONTINUE;
      END IF;
      IF x.kind = 'postponed' AND x.on_date <> put_off THEN
        CONTINUE;
      END IF;
      on_now := x.kind IN ('starts', 'revived', 'postponed');
      started := TRUE;
      y := CASE WHEN on_now THEN
        CASE x.kind
        WHEN 'revived' THEN
          'back in force since '
        ELSE
          'since '
        END || x.on_date
      ELSE
        x.kind || ' on ' || x.on_date || COALESCE('. Old applications: ' || x.saved, '')
      END;
      IF on_now THEN
        a := CASE WHEN x.how = 'worked_out' THEN
          'yes, date worked out by us'
        ELSE
          'yes'
        END;
      END IF;
    END LOOP;
  IF NOT started THEN
    IF EXISTS (
      SELECT
        1
      FROM
        good_event
      WHERE
        law_id = l_id
        AND kind IN ('starts', 'postponed')
        AND on_date > d
        AND (place_id IS NULL
          OR place_id = ANY (up))) THEN
    RETURN QUERY
    SELECT
      'no',
      'starts later, on ' || COALESCE(put_off, (
          SELECT
            min(on_date)
          FROM good_event
          WHERE
            law_id = l_id
            AND kind = 'starts'
            AND on_date > d)),
      warn;
  ELSIF EXISTS (
      SELECT
        1
      FROM
        good_event
      WHERE
        law_id = l_id
        AND kind IN ('draft', 'cabinet_ok'))
      AND NOT EXISTS (
        SELECT
          1
        FROM
          good_event
        WHERE
          law_id = l_id
          AND kind = 'notified') THEN
      RETURN QUERY
      SELECT
        'no',
        'only a draft',
        warn;
  ELSE
    RETURN QUERY
    SELECT
      'not certain',
      'its start date is not proven',
      warn;
  END IF;
  RETURN;
END IF;
  IF NOT on_now THEN
    RETURN QUERY
    SELECT
      'no',
      y,
      warn;
    RETURN;
  END IF;
  -- it has started: is it really law here?
  IF NOT EXISTS (
    SELECT
      1
    FROM
      good_event
    WHERE
      law_id = l_id
      AND kind = 'notified')
  AND l.no_gazette_why IS NULL THEN
  IF EXISTS (
    SELECT
      1
    FROM
      good_event
    WHERE
      law_id = l_id
      AND kind IN ('draft', 'cabinet_ok')) THEN
  RETURN QUERY
  SELECT
    'no',
    'only a draft, no gazette notice found',
    warn;
ELSE
  RETURN QUERY
  SELECT
    'not certain',
    'no gazette notice is recorded',
    warn;
END IF;
  RETURN;
END IF;
  IF l.by_itself = 'unknown' THEN
    RETURN QUERY
    SELECT
      'not certain',
      'not yet decided whether this is law by itself or only a model',
      warn;
    RETURN;
  END IF;
  IF l.by_itself = 'needs_adoption' THEN
    SELECT
      * INTO ad
    FROM
      good_event
    WHERE
      law_id = l_id
      AND kind IN ('adopted', 'not_adopted')
      AND place_id = ANY (up)
      AND (on_date <= d
        OR on_date IS NULL)
    ORDER BY
      on_date DESC NULLS FIRST
    LIMIT 1;
    IF at_place IS NULL THEN
      RETURN QUERY
      SELECT
        'depends on the city',
        'a model rule: law only where adopted',
        warn;
      RETURN;
    ELSIF ad.id IS NULL THEN
      RETURN QUERY
      SELECT
        'not certain',
        'a model rule: adoption here is not confirmed',
        warn;
      RETURN;
    ELSIF ad.kind = 'not_adopted' THEN
      RETURN QUERY
      SELECT
        'no',
        'not adopted here',
        warn;
      RETURN;
    ELSIF ad.on_date IS NULL THEN
      RETURN QUERY
      SELECT
        'not certain',
        'adopted here, date not known',
        warn;
      RETURN;
    END IF;
    y := y || ', adopted here ' || ad.on_date;
  END IF;
  -- every court stop by itself; a lift frees only what it names
  FOR x IN
  SELECT
    *
  FROM
    good_event g
  WHERE
    g.law_id = l_id
    AND g.kind = 'stayed'
    AND g.on_date <= d
    AND (g.place_id IS NULL
      OR g.place_id = ANY (up))
      LOOP
        IF EXISTS (
          SELECT
            1
          FROM
            good_event b
          WHERE
            b.ends_event = x.id
            AND b.on_date <= d
            AND b.clauses IS NULL
            AND (b.place_id IS NULL
              OR b.place_id = ANY (up))) THEN
        CONTINUE;
      END IF;
  IF at_place IS NULL AND EXISTS (
    SELECT
      1
    FROM
      good_event b
    WHERE
      b.ends_event = x.id AND b.on_date <= d AND b.place_id IS NOT NULL) THEN
    RETURN QUERY
    SELECT
      'depends on the city',
      'a court stop was lifted only in some places',
      warn;
    RETURN;
  END IF;
  SELECT
    COALESCE(array_agg(DISTINCT c), '{}') INTO lifted
  FROM
    good_event b
  CROSS JOIN LATERAL unnest(b.clauses) c
WHERE
  b.ends_event = x.id
  AND b.on_date <= d
  AND (b.place_id IS NULL
    OR b.place_id = ANY (up));
  IF x.clauses IS NULL THEN
    IF clause IS NOT NULL AND clause = ANY (lifted) THEN
      CONTINUE;
    END IF;
    RETURN QUERY
    SELECT
      'stopped by a court',
      'since ' || x.on_date || CASE WHEN cardinality(lifted) > 0 THEN
        ', except ' || array_to_string(lifted, ', ')
      ELSE
        ''
      END,
      warn;
    RETURN;
  END IF;
  SELECT
    array_agg(c) INTO left_c
  FROM
    unnest(x.clauses) c
WHERE
  NOT c = ANY (lifted);
  IF left_c IS NULL THEN
    CONTINUE;
  END IF;
  IF clause IS NOT NULL AND hits (left_c, clause) THEN
    RETURN QUERY
    SELECT
      'stopped by a court',
      'clause ' || clause || ' since ' || x.on_date,
      warn;
    RETURN;
  END IF;
  part := part || ('stopped by a court: ' || array_to_string(left_c, ', '));
END LOOP;
  IF cardinality(part) > 0 AND clause IS NULL THEN
    RETURN QUERY
    SELECT
      'partly',
      y || '; ' || array_to_string(part, '; '),
      warn;
    RETURN;
  END IF;
  RETURN QUERY
  SELECT
    a,
    y,
    warn;
END
$$;

-- 8b THE GUARD. law_read above only works out a suggestion. People sign a written status for every history that is not simple; anything new makes the signature stale.
CREATE TABLE law_status (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  law_id bigint NOT NULL REFERENCES law,
  place_id bigint NOT NULL REFERENCES thing,
  during daterange NOT NULL CHECK (NOT isempty(during)),
  answer text NOT NULL CHECK (answer IN ('yes', 'no', 'stopped by a court')),
  words text NOT NULL CHECK (length(trim(words)) >= 15),
  except_clauses text[] NOT NULL DEFAULT '{}',
  only_clause text,
  seen text NOT NULL,
  by_people text[] NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER no_loss
  BEFORE UPDATE OR DELETE OR TRUNCATE ON law_status
  FOR EACH STATEMENT
  EXECUTE FUNCTION no_loss ();

CREATE FUNCTION history_mark (
  l_id bigint
)
  RETURNS text
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT
    md5(concat_ws('#', (
          SELECT
            to_jsonb (l)::text FROM law l
          WHERE
            id = l_id), (
            SELECT
              string_agg(concat_ws(',', e.id, e.ok_by IS NOT NULL, e.dropped), ';' ORDER BY e.id)
            FROM law_event e
            WHERE
              e.law_id = l_id
              OR e.law_id IN (
                SELECT
                  amendment
                FROM all_changes (l_id))), (
              SELECT
		string_agg(concat_ws(',', z.amendment, z.main_law, z.entered, c.state),
		  ';' ORDER BY z.amendment, z.main_law)
            FROM all_changes (l_id) z
            JOIN law c ON c.id = z.amendment), (
            SELECT
              string_agg(concat_ws(',', upper_law, how, place_id), ';' ORDER BY upper_law, place_id)
          FROM law_over
        WHERE
          lower_law = l_id)))
$$;

CREATE FUNCTION not_simple (
  l_id bigint,
  d date
)
  RETURNS text
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT
    CASE WHEN EXISTS (
      SELECT
        1
      FROM
        law_event
      WHERE
        law_id = l_id
        AND NOT dropped
        AND ok_by IS NULL) THEN
      'a newer paper about it is being checked'
    WHEN EXISTS (
      SELECT
        1
      FROM
        good_event e
      WHERE
        e.law_id = l_id
        AND e.clauses IS NOT NULL) THEN
      'some clauses have their own history'
    WHEN EXISTS (
      SELECT
        1
      FROM
        good_event e
        JOIN law l ON l.id = e.law_id
      WHERE
        e.law_id = l_id
        AND e.place_id <> l.place_id) THEN
      'it differs from city to city'
    WHEN EXISTS (
      SELECT
        1
      FROM
        good_event e
      WHERE
        e.law_id = l_id
        AND e.on_date IS NULL) THEN
      'a date is not known'
    WHEN EXISTS (
      SELECT
        1
      FROM
        good_event e
      WHERE
        e.law_id = l_id
        AND e.kind IN ('postponed', 'corrected', 'restored', 'adopted', 'not_adopted')) THEN
      'its history is not a simple one'
    WHEN NOT EXISTS (
      SELECT
        1
      FROM
        good_event e
      WHERE
        e.law_id = l_id
        AND e.kind = 'notified'
        AND e.on_date <= d)
      AND NOT EXISTS (
        SELECT
          1
        FROM
          law
        WHERE
          id = l_id
          AND no_gazette_why IS NOT NULL) THEN
      'its gazette notice is later than that date'
    WHEN EXISTS (
      SELECT
        1
      FROM
        law_changes
      WHERE
        main_law = l_id) THEN
      'other papers change it'
    WHEN EXISTS (
      SELECT
        1
      FROM
        law_over
      WHERE
        lower_law = l_id) THEN
      'another rule stands above it in some places'
    END
$$;

CREATE FUNCTION law_on (
  l_id bigint,
  d date,
  at_place bigint DEFAULT NULL,
  clause text DEFAULT NULL
)
  RETURNS TABLE (
      answer text,
      why text,
      warn text[]
)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public,
  pg_temp
  AS $$
DECLARE
  l law;
  c record;
  z law_status;
  hard text;
  mark text;
BEGIN
  IF d IS NULL THEN
    RAISE EXCEPTION 'which date?';
  END IF;
  SELECT
    * INTO l
  FROM
    law
  WHERE
    id = l_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT
    * INTO c
  FROM
    law_read (l_id, d, at_place, clause);
  IF at_place IS NOT NULL AND NOT l.place_id = ANY (place_up (at_place)) THEN
    IF at_place = ANY (place_up (l.place_id)) THEN
      RETURN QUERY
      SELECT
        'depends on the city',
        'it is the rule of one place inside the area asked for',
        c.warn;
    ELSE
      RETURN QUERY
      SELECT
        'not certain',
        'not a rule of this place, or the place is not linked to it',
        c.warn;
    END IF;
    RETURN;
  END IF;
  hard := not_simple (l_id, d);
  IF hard LIKE 'its gazette notice%' AND c.answer = 'no' THEN
    hard := NULL;
  END IF;
  -- a signed status: for this exact clause first, then the whole law; the nearest place first
  SELECT
    s.* INTO z
  FROM
    law_status s
  WHERE
    s.law_id = l_id
    AND s.during @> d
    AND s.place_id = ANY (place_up (COALESCE(at_place, l.place_id)))
    AND (s.only_clause IS NULL
      OR (clause IS NOT NULL
        AND tidy_clause (s.only_clause) = tidy_clause (clause)))
  ORDER BY
    array_position(place_up (COALESCE(at_place, l.place_id)), s.place_id),
    (s.only_clause IS NULL),
    s.id DESC
  LIMIT 1;
  IF z.id IS NOT NULL THEN
    mark := history_mark (l_id);
    IF z.seen <> mark THEN
      RETURN QUERY
      SELECT
        'not certain',
        'something new came in since people last signed its status',
        c.warn;
      RETURN;
    END IF;
    IF EXISTS (
      SELECT
        1
      FROM
        good_event e
      WHERE
        e.law_id = l_id
        AND e.place_id IS NOT NULL
        AND e.place_id <> COALESCE(at_place, l.place_id)
        AND COALESCE(at_place, l.place_id) = ANY (place_up (e.place_id))) THEN
    RETURN QUERY
    SELECT
      'depends on the city',
      'some places inside it differ: say which city',
      c.warn;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      good_event e
    WHERE
      e.law_id = l_id
      AND e.place_id <> z.place_id
      AND e.place_id = ANY (place_up (at_place))
      AND z.place_id = ANY (place_up (e.place_id)))
    OR (z.answer = 'yes'
      AND l.by_itself = 'needs_adoption'
      AND z.place_id = l.place_id)
    OR EXISTS (
      SELECT
        1
      FROM
        law_over o
      WHERE
        o.lower_law = l_id
        AND o.place_id <> z.place_id
        AND o.place_id = ANY (place_up (at_place))) THEN
    RETURN QUERY
    SELECT
      'not certain',
      'this place has its own history and no signed status of its own',
      c.warn;
  RETURN;
END IF;
  IF z.only_clause IS NULL AND cardinality(z.except_clauses) > 0 THEN
    IF tidy_clause (clause) IS NULL THEN
      RETURN QUERY
      SELECT
        'partly',
        z.words || ' Not for: ' || array_to_string(z.except_clauses, ', '),
        c.warn;
      RETURN;
    ELSIF EXISTS (
        SELECT
          1
        FROM
          unnest(z.except_clauses) x
        WHERE
          touches (x, clause)) THEN
      RETURN QUERY
      SELECT
        'not certain',
        'this clause has its own history: ' || z.words,
        c.warn;
      RETURN;
    END IF;
  END IF;
  RETURN QUERY
  SELECT
    z.answer,
    z.words,
    c.warn;
  RETURN;
END IF;
  IF c.answer IN ('not certain', 'depends on the city') THEN
    RETURN QUERY
    SELECT
      c.answer,
      c.why,
      c.warn;
    RETURN;
  END IF;
  -- never softened
  IF hard IS NOT NULL AND NOT (c.answer = 'no' AND c.why LIKE 'only a draft%') THEN
    RETURN QUERY
    SELECT
      'not certain',
      hard || '; two people must sign its status. It looks like: ' || c.answer || ', ' || c.why,
      c.warn;
    RETURN;
  END IF;
  -- The rules that took its place may have fallen themselves. Then the old ones may count again: never a flat "no".
  IF c.answer = 'no' AND EXISTS (
    SELECT
      1
    FROM
      good_event gone
      JOIN law n ON n.id <> l_id
        AND n.place_id = l.place_id
        AND n.layer = l.layer
      JOIN good_event born ON born.law_id = n.id
        AND born.kind IN ('notified', 'starts')
        AND born.on_date BETWEEN gone.on_date - 366 AND gone.on_date + 366
      JOIN good_event fell ON fell.law_id = n.id
        AND fell.kind IN ('struck_down', 'stayed', 'withdrawn')
        AND (fell.on_date IS NULL OR fell.on_date <= d)
    WHERE
      gone.law_id = l_id
      AND gone.kind = 'replaced'
      AND gone.on_date <= d) THEN
    RETURN QUERY
    SELECT
      'not certain',
      c.why || ', but newer rules of that time were stopped or struck down: the old ones may count again',
      c.warn;
    RETURN;
  END IF;
  RETURN QUERY
  SELECT
    c.answer,
    c.why,
    c.warn;
END
$$;

CREATE FUNCTION sign_status (
  pass text,
  l bigint,
  p bigint,
  dates daterange,
  ans text,
  say text,
  ex text[] DEFAULT '{}',
  one_clause text DEFAULT NULL
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
  m text;
  other text;
  w law;
  bad text;
BEGIN
  PERFORM
    pg_advisory_xact_lock(hashtext('law'), l::int);
  SELECT
    * INTO w
  FROM
    law
  WHERE
    id = l;
  m := history_mark (l);
  IF w.item_id IS NULL THEN
    RAISE EXCEPTION 'we do not hold this law';
  END IF;
  IF NOT w.place_id = ANY (place_up (p)) THEN
    RAISE EXCEPTION 'that place is not inside the area of this law';
  END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      law_event
    WHERE
      law_id = l
      AND ok_by IS NULL
      AND NOT dropped) THEN
  RAISE EXCEPTION 'first settle the papers that wait';
END IF;
  IF ans = 'yes' AND EXISTS (
    SELECT
      1
    FROM
      all_changes (l) z
      JOIN law c ON c.id = z.amendment
    WHERE
      c.state <> 'held' OR z.entered IS NULL) THEN
    RAISE EXCEPTION 'a change to this law is missing or not fully entered';
  END IF;
  IF ans = 'yes' AND NOT EXISTS (
    SELECT
      1
    FROM
      good_event
    WHERE
      law_id = l AND kind = 'starts') THEN
    RAISE EXCEPTION 'it has no approved start';
  END IF;
  IF ans = 'yes' AND w.by_itself = 'unknown' THEN
    RAISE EXCEPTION 'first decide whether it is law by itself';
  END IF;
  -- every clause that has its own event must be named as an exception, or signed by itself
  IF one_clause IS NULL THEN
    SELECT
      string_agg(DISTINCT c, ', ') INTO bad
    FROM
      good_event e
    CROSS JOIN LATERAL unnest(e.clauses) c
WHERE
  e.law_id = l
  AND NOT EXISTS (
    SELECT
      1
    FROM
      unnest(ex) x
    WHERE
      tidy_clause (x) = tidy_clause (c)
      OR tidy_clause (c)
      LIKE tidy_clause (x) || '.%');
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'these clauses have their own history, name them as exceptions: %', bad;
    END IF;
  END IF;
  -- every place below that has its own event needs its own status
  IF ans = 'yes' AND EXISTS (
    SELECT
      1
    FROM
      good_event e
    WHERE
      e.law_id = l AND e.place_id <> p AND p = ANY (place_up (e.place_id))) AND NOT say ~* 'city|place|नगर' THEN
    RAISE EXCEPTION 'some cities differ: say so in the words';
  END IF;
  IF NOT two_people ('law_status', l, jsonb_build_array(p, dates, ans, ex, one_clause, m)::text, me) THEN
    RETURN 'needs a second person';
  END IF;
  SELECT
    who INTO other
  FROM
    signature
  WHERE
    what = 'law_status'
    AND what_id = l
    AND used
  ORDER BY
    at DESC
  LIMIT 1;
INSERT INTO law_status (
  law_id,
  place_id,
  during,
  answer,
  words,
  except_clauses,
  only_clause,
  seen,
  by_people)
VALUES (
  l,
  p,
  dates,
  ans,
  say,
  ex,
  one_clause,
  m,
  ARRAY[other, me]);
  RETURN 'approved';
END
$$;
