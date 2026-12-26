-- What people do by hand, the alarm list and the coverage list.

-- 11 WHAT PEOPLE DO, each one logged, so nobody needs the owner's login
CREATE FUNCTION add_site (
  pass text,
  nm text,
  u text,
  p bigint,
  r text,
  w text,
  person text DEFAULT NULL,
  is_rolling boolean DEFAULT FALSE,
  hosts text[] DEFAULT '{}'
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
  i bigint;
BEGIN
  INSERT INTO source (
    kind,
    name)
  VALUES (
    'web',
    nm)
RETURNING
  id INTO i;
  INSERT INTO law_site (
    source_id,
    url,
    place_id,
    role,
    way,
    person,
    rolling,
    file_hosts,
    every)
  VALUES (
    i,
    u,
    p,
    r,
    w,
    person,
    is_rolling,
    hosts,
    CASE WHEN w = 'by_hand' THEN
      interval '14 days'
    ELSE
      interval '1 day'
    END);
  PERFORM
    note_it ('site', i, 'added', me);
  RETURN i;
END
$$;

CREATE FUNCTION set_rights (
  pass text,
  s bigint,
  r text,
  proof text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  IF r = 'ok' AND COALESCE(length(trim(proof)), 0) < 10 THEN
    RAISE EXCEPTION 'say where the permission is written';
  END IF;
  UPDATE
    law_site
  SET
    rights = r,
    rights_proof = proof
  WHERE
    source_id = s;
  PERFORM
    note_it ('site', s, 'rights ' || r || ': ' || COALESCE(proof, ''), me);
END
$$;

CREATE FUNCTION pause_site (
  pass text,
  s bigint,
  OFF boolean
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  UPDATE
    law_site
  SET
    paused = OFF
  WHERE
    source_id = s;
  PERFORM
    note_it ('site', s, CASE WHEN OFF THEN
        'paused'
      ELSE
        'resumed'
      END, me);
END
$$;

CREATE FUNCTION tests_ok (
  r_id bigint
)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  UPDATE
    site_reader
  SET
    tests_passed = TRUE
  WHERE
    id = r_id
    AND NOT live
$$;

-- only the test program may call it
CREATE FUNCTION approve_reader (
  pass text,
  r_id bigint
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
  s bigint;
BEGIN
  SELECT
    source_id INTO s
  FROM
    site_reader
  WHERE
    id = r_id
    AND tests_passed;
  IF s IS NULL THEN
    RAISE EXCEPTION 'its tests have not passed';
  END IF;
  UPDATE
    site_reader
  SET
    live = FALSE
  WHERE
    source_id = s;
  UPDATE
    site_reader
  SET
    live = TRUE,
    ok_by = me
  WHERE
    id = r_id;
  PERFORM
    note_it ('site_reader', r_id, 'live', me);
END
$$;

CREATE FUNCTION confirm_first (
  pass text,
  s bigint,
  counted int
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
  n int;
BEGIN
  SELECT
    lines INTO n
  FROM
    site_check
  WHERE
    source_id = s
    AND verdict = 'first'
    AND lines > 0
    AND id = (
      SELECT
        max(id)
      FROM
        site_check
      WHERE
        source_id = s);
  IF n IS NULL OR counted IS NULL OR abs(n - counted) > greatest (0, n * 0.02) THEN
    RAISE EXCEPTION 'the page has %, the program saw %', counted, n;
  END IF;
  UPDATE
    law_site
  SET
    first_ok_by = me,
    last_good = now()
  WHERE
    source_id = s;
  PERFORM
    note_it ('site', s, 'first look confirmed: ' || counted, me);
END
$$;

CREATE FUNCTION accept_new_layout (
  pass text,
  s bigint,
  counted int
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
  c site_check;
BEGIN
  SELECT
    * INTO c
  FROM
    site_check
  WHERE
    source_id = s
  ORDER BY
    id DESC
  LIMIT 1;
  IF c.verdict IS DISTINCT FROM 'suspect' OR c.lines <> c.handed OR counted IS NULL OR abs(c.lines -
    counted) > greatest (0, c.lines * 0.02) THEN
    RAISE EXCEPTION 'nothing to accept, or your count differs';
  END IF;
  UPDATE
    found
  SET
    gone_at = now(),
    gone_why = 'new layout'
  WHERE
    source_id = s
    AND gone_at IS NULL
    AND NOT key = ANY (c.keys);
  UPDATE
    law_site
  SET
    last_good = now(),
    bad_in_row = 0
  WHERE
    source_id = s;
  INSERT INTO site_check (
    source_id,
    answer,
    handed,
    lines,
    fresh,
    gone,
    keys,
    verdict,
    why)
  VALUES (
    s,
    200,
    c.lines,
    c.lines,
    0,
    0,
    c.keys,
    'first',
    'new layout accepted by a person');
  PERFORM
    note_it ('site', s, 'new layout accepted: ' || counted, me);
END
$$;

CREATE FUNCTION hand_check (
  pass text,
  s bigint,
  note text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  UPDATE
    law_site
  SET
    last_good = now(),
    next_due = now() + every
  WHERE
    source_id = s
    AND way = 'by_hand';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not a by-hand site';
  END IF;
  PERFORM
    note_it ('site', s, 'looked by hand: ' || note, me);
END
$$;

CREATE FUNCTION add_law (
  pass text,
  p bigint,
  nm text,
  a text,
  num text,
  d date,
  lay text,
  changes bigint DEFAULT NULL
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
  i bigint;
BEGIN
  INSERT INTO law (
    place_id,
    name,
    authority,
    number,
    made_on,
    layer,
    changes_law,
    known_from)
  VALUES (
    p,
    nm,
    a,
    num,
    d,
    lay,
    changes,
    'typed by ' || me)
RETURNING
  id INTO i;
  PERFORM
    note_it ('law', i, 'added', me);
  RETURN i;
END
$$;

-- "law by itself?" is a two-person decision: set_law
CREATE FUNCTION mend_law (
  pass text,
  l bigint,
  p bigint,
  nm text,
  a text,
  num text,
  d date,
  new_state text,
  reason text
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  IF COALESCE(length(trim(reason)), 0) < 5 THEN
    RAISE EXCEPTION 'say why';
  END IF;
  IF NOT two_people ('mend_law', l, jsonb_build_array(p, nm, a, num, d, new_state)::text, me) THEN
    RETURN 'needs a second person';
  END IF;
  PERFORM
    note_it ('law', l, 'mended, because: ' || reason || '. Before: ' || (
        SELECT
          to_jsonb (x)::text FROM law x
        WHERE
          id = l), me);
  UPDATE
    law
  SET
    place_id = p,
    name = nm,
    authority = a,
    number = num,
    made_on = d,
    state = new_state,
    item_id = CASE WHEN new_state = 'held' THEN
      item_id
    END
  WHERE
    id = l;
  RETURN 'approved';
END
$$;

CREATE FUNCTION link_change (
  pass text,
  amend bigint,
  main bigint
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  INSERT INTO law_changes (
    amendment,
    main_law)
  VALUES (
    amend,
    main)
ON CONFLICT
  DO NOTHING;
  PERFORM
    note_it ('law', amend, 'changes law ' || main, me);
END
$$;

CREATE FUNCTION link_place (
  pass text,
  p bigint,
  inside_ bigint
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  IF p = ANY (place_up (inside_)) THEN
    RAISE EXCEPTION 'that would be a circle';
  END IF;
  INSERT INTO place_in
  VALUES (
    p,
    inside_);
  PERFORM
    note_it ('place', p, 'lies in ' || inside_, me);
END
$$;

-- A program may add "this city lies in that state" from an official list. It can never change a link that exists.
CREATE FUNCTION add_place_link (
  p bigint,
  inside_ bigint,
  said_in text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  o bigint;
BEGIN
  PERFORM
    pg_advisory_xact_lock(hashtext('place_in'));
  IF COALESCE(length(trim(said_in)), 0) < 3 THEN
    RAISE EXCEPTION 'which list says so?';
  END IF;
  SELECT
    inside INTO o
  FROM
    place_in
  WHERE
    place_id = p;
  IF o = inside_ THEN
    RETURN FALSE;
  END IF;
  IF o IS NOT NULL THEN
    RAISE EXCEPTION 'place % already lies in %: a person must change that', p, o;
  END IF;
  IF p = ANY (place_up (inside_)) THEN
    RAISE EXCEPTION 'that would be a circle';
  END IF;
  IF (
    SELECT
      count(*)
    FROM
      thing
    WHERE
      id IN (p, inside_) AND kind = 'place') <> 2 THEN
    RAISE EXCEPTION 'both must be places';
  END IF;
  INSERT INTO place_in
  VALUES (
    p,
    inside_);
  PERFORM
    note_it ('place', p, 'lies in ' || inside_ || ', from: ' || said_in, 'user:program places');
  RETURN TRUE;
END
$$;

-- A program may add a place from an official list. The same name inside the same place is the same place.
CREATE FUNCTION add_place (
  place_name text,
  inside_ bigint,
  said_in text
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  nm text := trim(regexp_replace(place_name, '\s+', ' ', 'g'));
  i bigint;
BEGIN
  IF COALESCE(length(nm), 0) < 2 THEN
    RAISE EXCEPTION 'a place needs a name';
  END IF;
  PERFORM
    pg_advisory_xact_lock(hashtext('place_in'));
  SELECT
    t.id INTO i
  FROM
    thing t
    LEFT JOIN place_in x ON x.place_id = t.id
  WHERE
    t.kind = 'place'
    AND lower(t.name) = lower(nm)
    AND x.inside IS NOT DISTINCT FROM inside_
  LIMIT 1;
  IF i IS NOT NULL THEN
    RETURN i;
  END IF;
  INSERT INTO thing (
    kind,
    name)
  VALUES (
    'place',
    nm)
RETURNING
  id INTO i;
  IF inside_ IS NOT NULL THEN
    PERFORM
      add_place_link (i, inside_, said_in);
  END IF;
  RETURN i;
END
$$;

CREATE FUNCTION name_dept (
  pass text,
  said_ text,
  means_ text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  INSERT INTO dept_name
  VALUES (
    lower(
      trim(
        said_)),
    lower(
      trim(
        means_)))
ON CONFLICT (
  said)
  DO UPDATE SET
    means = EXCLUDED.means;
  PERFORM
    note_it ('dept', 0, said_ || ' = ' || means_, me);
END
$$;

CREATE FUNCTION set_over (
  pass text,
  up_ bigint,
  low bigint,
  h text,
  p bigint,
  proof text
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  IF NOT two_people ('law_over', low, jsonb_build_array(up_, h, p, proof)::text, me) THEN
    RETURN 'needs a second person';
  END IF;
  INSERT INTO law_over
  VALUES (
    up_,
    low,
    h,
    p,
    proof);
  RETURN 'approved';
END
$$;

CREATE FUNCTION set_law (
  pass text,
  l bigint,
  lay text,
  own text,
  no_gazette text DEFAULT NULL,
  lang text DEFAULT NULL
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  IF NOT two_people ('law', l, jsonb_build_array(lay, own, no_gazette, lang)::text, me) THEN
    RETURN 'needs a second person';
  END IF;
  IF own NOT IN ('yes', 'needs_adoption', 'unknown') THEN
    RAISE EXCEPTION 'yes, needs_adoption or unknown';
  END IF;
  UPDATE
    law
  SET
    layer = lay,
    by_itself = own,
    no_gazette_why = no_gazette,
    binding_language = lang
  WHERE
    id = l;
  RETURN 'approved';
END
$$;

CREATE FUNCTION hold_law (
  pass text,
  l bigint,
  i bigint
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  UPDATE
    law
  SET
    item_id = i,
    state = 'held'
  WHERE
    id = l
    AND item_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'held already, or no such law';
  END IF;
  PERFORM
    note_it ('law', l, 'held as item ' || i, me);
END
$$;

CREATE FUNCTION sign_list (
  pass text,
  p bigint,
  note text
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  IF NOT two_people ('place_list', p, 'signed', me) THEN
    RETURN 'needs a second person';
  END IF;
  INSERT INTO place_list_signed (
    place_id,
    signed_by,
    note)
  VALUES (
    p,
    me,
    note)
ON CONFLICT (
  place_id)
  DO UPDATE SET
    signed_by = me,
    at = now(),
    note = EXCLUDED.note;
  RETURN 'approved';
END
$$;

CREATE FUNCTION seen_changed_file (
  pass text,
  f_id bigint,
  note text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  PERFORM
    note_it ('changed_file', f_id, note, checker (pass));
END
$$;

CREATE FUNCTION other_is_right (
  pass text,
  f_id bigint,
  right_ boolean
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  UPDATE
    found
  SET
    other_checked_by = CASE WHEN right_ THEN
      me
    END,
    sort = CASE WHEN right_ THEN
      'other'
    ELSE
      'law'
    END,
    next_ask = CASE WHEN right_ THEN
      next_ask
    ELSE
      now()
    END
  WHERE
    id = f_id
    AND sort = 'other';
  PERFORM
    note_it ('found', f_id, '"other" was ' || CASE WHEN right_ THEN
        'right'
      ELSE
        'WRONG'
      END, me);
END
$$;

-- 12 ALARMS and COVERAGE
CREATE VIEW law_alarm AS
SELECT
  'site' AS what,
  s.source_id AS id,
  CASE WHEN s.last_good IS NULL THEN
    'never read well'
  ELSE
    'no good look since ' || s.last_good::date
  END AS msg
FROM
  law_site s
WHERE
  NOT s.paused
  AND s.rights = 'ok'
  AND s.role <> 'lead_only'
  AND COALESCE(s.last_good, s.added_at) < now() - greatest (s.every * 2, interval '2 days')
UNION ALL
SELECT
  'by hand',
  s.source_id,
  'due for ' || s.person
FROM
  law_site s
WHERE
  s.way = 'by_hand'
  AND NOT s.paused
  AND s.next_due < now() - interval '1 day'
UNION ALL
SELECT
  'permission',
  s.source_id,
  'permission still ' || s.rights
FROM
  law_site s
WHERE
  s.way <> 'by_hand'
  AND s.rights IN ('unknown', 'ask_first')
  AND s.added_at < now() - interval '14 days'
UNION ALL
SELECT
  'first look',
  s.source_id,
  'a person must count the page'
FROM
  law_site s
WHERE
  s.first_ok_by IS NULL
  AND EXISTS (
    SELECT
      1
    FROM
      site_check c
    WHERE
      c.source_id = s.source_id
      AND c.verdict = 'first')
UNION ALL
SELECT
  'program',
  0,
  'no check was finished in the last day'
WHERE
  EXISTS (
    SELECT
      1
    FROM
      site_reader r
      JOIN law_site s ON s.source_id = r.source_id
    WHERE
      r.live
      AND NOT s.paused
      AND s.rights = 'ok')
  AND NOT EXISTS (
    SELECT
      1
    FROM
      site_check
    WHERE
      at > now() - interval '1 day')
UNION ALL
SELECT
  'file changed',
  f.id,
  'the site changed a file at the same address: ' || f.title
FROM
  found f
WHERE (
  SELECT
    count(*)
  FROM
    found_file x
  WHERE
    x.found_id = f.id) > 1
AND NOT EXISTS (
  SELECT
    1
  FROM
    review v
  WHERE
    v.what = 'changed_file'
    AND v.what_id = f.id
    AND v.at >= (
      SELECT
        max(got_at)
      FROM
        found_file x
      WHERE
        x.found_id = f.id))
UNION ALL
SELECT
  'waiting',
  f.id,
  'not sorted for a week: ' || f.title
FROM
  found f
WHERE
  f.sort IN ('unsorted', 'maybe')
AND f.first_seen < now() - interval '7 days'
UNION ALL (
  SELECT
    'other sample',
    f.id,
    'was this rightly set aside? ' || f.title
  FROM
    found f
  WHERE
    f.sort = 'other'
    AND f.other_checked_by IS NULL
  ORDER BY
    (f.title ~* 'bye[- ]?law|building|zoning|rules|regulation|नियम|उपविधि|भवन') DESC,
    md5(f.id::text || to_char(now(), 'IYYYIW'))
  LIMIT 30)
UNION ALL
SELECT
  'waiting',
  e.id,
  'law event waits for a person'
FROM
  law_event e
WHERE
  e.ok_by IS NULL
  AND NOT e.dropped
  AND e.learned_at < now() - interval '2 days'
UNION ALL
SELECT
  'site off',
  s.source_id,
  CASE WHEN s.paused THEN
    'paused'
  ELSE
    'refused'
  END || ': still nobody reads it'
FROM
  law_site s
WHERE (s.paused
  OR s.rights = 'refused')
AND s.way <> 'by_hand'
AND COALESCE(s.last_good, s.added_at) < now() - interval '30 days'
UNION ALL
SELECT
  'vanished',
  f.id,
  'no longer on the site: ' || f.title
FROM
  found f
WHERE
  f.gone_why = 'not listed'
  AND f.gone_at > now() - interval '30 days'
  AND f.sort <> 'other'
UNION ALL
SELECT
  'not fetched',
  f.id,
  'a law paper we could not fetch for a week: ' || f.title
FROM
  found f
WHERE
  f.sort = 'law'
  AND f.gone_at IS NULL
  AND f.last_full IS NULL
  AND f.first_seen < now() - interval '7 days'
UNION ALL
SELECT
  'changes what',
  l.id,
  'which law does this change? ' || l.name
FROM
  law l
WHERE
  l.name ~* 'amend|corrigend|संशोधन|शुद्धि'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      law_changes c
    WHERE
      c.amendment = l.id)
UNION ALL
SELECT
  'event without paper',
  l.id,
  'a court or other paper speaks of a law we do not hold: ' || l.name
FROM
  law l
WHERE
  l.item_id IS NULL
  AND EXISTS (
    SELECT
      1
    FROM
      law_event e
    WHERE
      e.law_id = l.id
      AND NOT e.dropped)
UNION ALL
SELECT
  'needs a status',
  l.id,
  'its history is not simple and no valid signed status exists: ' || l.name
FROM
  law l
WHERE
  l.state = 'held'
  AND not_simple (l.id, CURRENT_DATE) IS NOT NULL
  AND NOT EXISTS (
    SELECT
      1
    FROM
      law_status s
    WHERE
      s.law_id = l.id
      AND s.during @> CURRENT_DATE
      AND s.seen = history_mark (l.id))
UNION ALL
SELECT
  'possible double',
  one,
  name_one || ' / ' || name_two
FROM (
  SELECT
    *
  FROM
    possible_double
  LIMIT 200) q;

CREATE VIEW coverage AS
WITH c AS (
  SELECT
    t.id AS place_id,
    t.name AS place,
    count(l.id) AS known_laws,
    count(l.id) FILTER (WHERE l.state = 'held') AS held,
    count(l.id) FILTER (WHERE EXISTS (
      SELECT
        1 FROM good_event e WHERE e.law_id = l.id
        AND e.kind = 'starts')
      AND (not_simple (l.id, CURRENT_DATE) IS NULL
      OR EXISTS (
      SELECT
        1 FROM law_status s WHERE s.law_id = l.id
        AND s.during @> CURRENT_DATE
        AND s.seen = history_mark (l.id)))) AS checked_by_people,
count(l.id) FILTER (WHERE l.state = 'missing') AS missing,
count(l.id) FILTER (WHERE l.state IN ('to_buy', 'ask_first', 'not_online')) AS blocked,
(
  SELECT
    count(DISTINCT s.role)
  FROM
    law_site s
  WHERE
    s.place_id = t.id
    AND s.role IN ('department', 'gazette', 'orders')
    AND s.last_good > now() - greatest (s.every * 2, interval '7 days')) AS kinds_of_site_read,
  EXISTS (
    SELECT
      1
    FROM
      place_list_signed p
    WHERE
      p.place_id = t.id) AS list_signed,
    (
      SELECT
        count(*)
      FROM
        found f
        JOIN law_site s ON s.source_id = f.source_id
      WHERE
        s.place_id = t.id
        AND (f.sort IN ('unsorted', 'maybe')
          OR (f.sort = 'other'
            AND f.other_checked_by IS NULL))) AS unsorted
    FROM
      thing t
    LEFT JOIN law l ON l.place_id = t.id
  WHERE
    t.kind = 'place'
  GROUP BY
    t.id
)
SELECT
  c.*,
  CASE WHEN known_laws = 0 THEN
    'nothing known yet'
  WHEN known_laws > held THEN
    'gaps known'
  WHEN checked_by_people < held THEN
    'held, not all checked by people'
  WHEN kinds_of_site_read < 2
    OR NOT list_signed
    OR unsorted > 0 THEN
    'not fully searched'
  ELSE
    'no known gap'
  END AS says
FROM
  c;
