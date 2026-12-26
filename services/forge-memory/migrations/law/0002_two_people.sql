-- Two different people must agree before an event, a status or a figure counts.

-- 5 TWO PEOPLE. One place for every "yes": returns true only when a different person said the same within 30 days.
CREATE TABLE signature (
  what text,
  what_id bigint,
  decision text,
  who text,
  at timestamptz NOT NULL DEFAULT now(),
  used boolean NOT NULL DEFAULT FALSE
);

CREATE FUNCTION two_people (
  w text,
  i bigint,
  choice text,
  u text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  PERFORM
    pg_advisory_xact_lock(hashtext(w || i));
  INSERT INTO review (
    what,
    what_id,
    decision,
    who)
  VALUES (
    w,
    i,
    choice,
    u);
  UPDATE
    signature
  SET
    used = TRUE
  WHERE
    what = w
    AND what_id = i
    AND decision = choice
    AND who <> u
    AND NOT used
    AND at > now() - interval '30 days';
  IF FOUND THEN
    RETURN TRUE;
  END IF;
  IF NOT EXISTS (
    SELECT
      1
    FROM
      signature
    WHERE
      what = w
      AND what_id = i
      AND decision = choice
      AND who = u
      AND NOT used) THEN
  INSERT INTO signature (
    what,
    what_id,
    decision,
    who)
  VALUES (
    w,
    i,
    choice,
    u);
END IF;
  RETURN FALSE;
END
$$;

-- A person may take back a yes that nobody has joined yet. Returns how many were taken back.
CREATE FUNCTION take_back (
  pass text,
  w text,
  i bigint
)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
  k int;
BEGIN
  PERFORM
    pg_advisory_xact_lock(hashtext(w || i));
  UPDATE
    signature
  SET
    used = TRUE
  WHERE
    what = w
    AND what_id = i
    AND who = me
    AND NOT used;
  GET DIAGNOSTICS k = ROW_COUNT;
  IF k > 0 THEN
    PERFORM
      note_it (w, i, 'took back an own signature', me);
  END IF;
  RETURN k;
END
$$;

CREATE FUNCTION note_it (
  w text,
  i bigint,
  choice text,
  u text
)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  INSERT INTO review (
    what,
    what_id,
    decision,
    who)
  VALUES (
    w,
    i,
    choice,
    u)
$$;

-- 6 DATES printed on a page, all scripts' digits, English and Hindi months
CREATE FUNCTION dates_in (
  t text
)
  RETURNS date[]
  LANGUAGE plpgsql
  IMMUTABLE
  AS $$
DECLARE
  x text := lower(plain_digits (t));
  m text[];
  o date[] := '{}';
  mon int;
  h text[] := '{जनवरी,फरवरी,मार्च,अप्रैल,मई,जून,जुलाई,अगस्त,सितम्बर,अक्टूबर,नवम्बर,दिसम्बर}';
  e text := 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
BEGIN
  x := replace(replace(replace(replace(x, 'सितंबर', 'सितम्बर'), 'नवंबर', 'नवम्बर'),
    'दिसंबर', 'दिसम्बर'), 'अक्तूबर', 'अक्टूबर');
  FOR mon IN 1..12 LOOP
    x := replace(x, h[mon], ' ' || (string_to_array(e, '|'))[mon] || ' ');
  END LOOP;
  FOR m IN
  SELECT
    regexp_matches(x, '(?<![\d/.-])(?<!no\.)(?<!no\. )(?<!no )(\d{1,2})\s*[./–—-]\s*(\d{1,2})\s*[./–—-]\s*(\d{4})(?!\d)', 'g')
    LOOP
      BEGIN
        o := o || make_date(m[3]::int, m[2]::int, m[1]::int);
      EXCEPTION
        WHEN OTHERS THEN
          NULL;
      END;
  END LOOP;
  FOR m IN
  SELECT
    regexp_matches(x, '(\d{4})-(\d{2})-(\d{2})', 'g')
    LOOP
      BEGIN
        o := o || make_date(m[1]::int, m[2]::int, m[3]::int);
      EXCEPTION
        WHEN OTHERS THEN
          NULL;
      END;
END LOOP;
FOR m IN
SELECT
  regexp_matches(x, '(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:day\s+of\s+)?(' || e || ')(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?[\s.,]*(\d{4})', 'g')
  LOOP
    BEGIN
      o := o || make_date(m[3]::int, array_position(string_to_array(e, '|'), m[2]), m[1]::int);
    EXCEPTION
      WHEN OTHERS THEN
        NULL;
    END;
END LOOP;
FOR m IN
SELECT
  regexp_matches(x, '(' || e || ')(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?\.?\s*(\d{1,2})\s*(?:st|nd|rd|th)?,?\s+(\d{4})', 'g')
  LOOP
    BEGIN
      o := o || make_date(m[3]::int, array_position(string_to_array(e, '|'), m[1]), m[2]::int);
    EXCEPTION
      WHEN OTHERS THEN
        NULL;
    END;
END LOOP;
RETURN o;
END
$$;

-- 7 APPROVING events
CREATE FUNCTION approve_event (
  pass text,
  e bigint
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  x law_event;
  o law_event;
BEGIN
  SELECT
    * INTO x
  FROM
    law_event
  WHERE
    id = e
    AND NOT dropped
  FOR UPDATE;
  IF NOT FOUND OR x.ok_by IS NOT NULL THEN
    RAISE EXCEPTION 'nothing to approve';
  END IF;
  PERFORM
    pg_advisory_xact_lock(hashtext('law'), x.law_id::int);
  IF length(trim(x.printed)) < 8 OR NOT EXISTS (
    SELECT
      1
    FROM
      reading r
      JOIN piece p ON p.reading_id = r.id
      JOIN piece_place l ON l.piece_id = p.id
    WHERE
      r.hash = x.proof_hash AND r.live AND l.page = x.proof_page AND position(x.printed IN p.body) > 0) THEN
    RAISE EXCEPTION 'printed words not found on that page';
  END IF;
  IF NOT EXISTS (
    SELECT
      1
    FROM
      item_version v
      JOIN item i ON i.id = v.item_id
      JOIN item_type t ON t.id = i.type_id
        AND t.authority = 'law'
    WHERE
      v.hash = x.proof_hash
      AND v.status <> 'rejected') THEN
  RAISE EXCEPTION 'only an official or court paper is proof';
END IF;
  IF x.how = 'stated' AND NOT x.on_date = ANY (dates_in (x.printed)) THEN
    RAISE EXCEPTION 'the printed words do not show that exact date';
  END IF;
  IF x.clauses IS NOT NULL AND EXISTS (
    SELECT
      1
    FROM
      unnest(x.clauses) c
    WHERE
      NOT EXISTS (
      SELECT
        1
      FROM
        law w
        JOIN item_version v ON v.item_id = w.item_id
        JOIN reading r ON r.hash = v.hash AND r.live
        JOIN piece p ON p.reading_id = r.id
      WHERE
        w.id = x.law_id AND p.clause_key IS NOT NULL AND touches (p.clause_key, c))) THEN
    RAISE EXCEPTION 'that clause is not in the law we hold: name each clause as the law does';
  END IF;
  IF x.how = 'worked_out' AND NOT EXISTS (
    SELECT
      1
    FROM
      unnest(dates_in (x.printed)) b
    WHERE
      b <= x.on_date) THEN
    RAISE EXCEPTION 'the base date must be printed there';
  END IF;
  IF x.how = 'read_by_person' AND position(extract(year FROM x.on_date)::int::text IN plain_digits (x.printed)) = 0 THEN
    RAISE EXCEPTION 'the printed words do not show that year';
  END IF;
  IF x.ends_event IS NOT NULL THEN
    SELECT
      * INTO o
    FROM
      law_event
    WHERE
      id = x.ends_event;
    IF o.law_id <> x.law_id OR o.ok_by IS NULL OR o.dropped OR o.kind <> (
      CASE x.kind
      WHEN 'stay_lifted' THEN
        'stayed'
      ELSE
        'struck_down'
      END)
    OR x.on_date < o.on_date THEN
    RAISE EXCEPTION 'that event cannot be ended by this one';
    END IF;
  END IF;
  IF x.kind = 'starts' AND x.clauses IS NULL AND EXISTS (
    SELECT
      1
    FROM
      good_event g
    WHERE
      g.law_id = x.law_id AND g.kind = 'starts' AND g.clauses IS NULL AND g.place_id IS NOT DISTINCT
	FROM x.place_id) THEN
    RAISE EXCEPTION 'this law has a start already: use postponed or revived';
  END IF;
  IF NOT two_people ('law_event', e, 'yes', u) THEN
    RETURN 'needs a second person';
  END IF;
  UPDATE
    law_event
  SET
    ok_by = ARRAY[(
      SELECT
        who
      FROM
        signature
      WHERE
        what = 'law_event'
        AND what_id = e
        AND decision = 'yes'
        AND used
      ORDER BY
        at DESC
      LIMIT 1), u]
WHERE
  id = e;
  RETURN 'approved';
END
$$;

CREATE FUNCTION drop_event (
  pass text,
  e bigint,
  reason text
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  x law_event;
BEGIN
  IF COALESCE(trim(reason), '')='' THEN
    RAISE EXCEPTION 'say why';
  END IF;
  SELECT
    * INTO x
  FROM
    law_event
  WHERE
    id = e
    AND NOT dropped
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'nothing to drop';
  END IF;
  IF x.ok_by IS NOT NULL AND EXISTS (
    SELECT
      1
    FROM
      good_event g
    WHERE
      g.ends_event = e) THEN
    RAISE EXCEPTION 'another event rests on this one';
  END IF;
  PERFORM
    note_it ('law_event', e, 'drop, because: ' || reason, u);
  IF (x.ok_by IS NOT NULL OR x.kind IN ('stayed', 'struck_down', 'withdrawn', 'replaced',
    'expired', 'corrected') OR EXISTS (
    SELECT
      1
    FROM
      signature g
    WHERE
      g.what = 'law_event' AND g.what_id = e AND g.decision = 'yes')) AND NOT two_people
	('law_event', e, 'drop', u) THEN
    RETURN 'needs a second person';
  END IF;
  UPDATE
    law_event
  SET
    dropped = TRUE
  WHERE
    id = e;
  RETURN 'dropped';
END
$$;

-- the core's one-person approvals become two-person ones here
ALTER FUNCTION approve_version (text, bigint, text, daterange) RENAME TO approve_version_core;

ALTER FUNCTION approve_change (text, bigint) RENAME TO approve_change_core;

ALTER FUNCTION approve_fact (text, bigint) RENAME TO approve_fact_core;

CREATE FUNCTION approve_version (
  pass text,
  v_id bigint,
  new_status text,
  dates daterange
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  IF new_status IN ('current', 'replaced') AND NOT EXISTS (
    SELECT
      1
    FROM
      item_version v
      JOIN law l ON l.item_id = v.item_id
    WHERE
      v.id = v_id) THEN
    RAISE EXCEPTION 'put this paper in the register first';
  END IF;
  IF NOT two_people ('version', v_id, new_status || COALESCE(dates::text, ''), u) THEN
    RETURN 'needs a second person';
  END IF;
  PERFORM
    approve_version_core (pass, v_id, new_status, dates);
  RETURN 'approved';
END
$$;

CREATE FUNCTION approve_change (
  pass text,
  c_id bigint
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  IF NOT EXISTS (
    SELECT
      1
    FROM
      clause_change c
      JOIN item_version v ON v.hash = c.by_hash
      JOIN law a ON a.item_id = v.item_id
      JOIN law_changes lc ON lc.amendment = a.id
      JOIN law m ON m.id = lc.main_law
        AND m.item_id = c.law_item
      JOIN good_event g ON g.law_id = a.id
        AND g.kind = 'starts'
        AND g.on_date <= c.from_date
    WHERE
      c.id = c_id) THEN
  RAISE EXCEPTION 'the changing paper must be in the register, name this law, and have an approved start';
END IF;
  IF NOT two_people ('clause_change', c_id, 'yes', u) THEN
    RETURN 'needs a second person';
  END IF;
  PERFORM
    approve_change_core (pass, c_id);
  RETURN 'approved';
END
$$;

CREATE FUNCTION approve_fact (
  pass text,
  f_id bigint
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  IF NOT two_people ('fact', f_id, 'yes', u) THEN
    RETURN 'needs a second person';
  END IF;
  PERFORM
    approve_fact_core (pass, f_id);
  RETURN 'approved';
END
$$;

ALTER FUNCTION replace_fact (text, bigint, bigint, date) RENAME TO replace_fact_core;

DO $x$
BEGIN
  EXECUTE replace(pg_get_functiondef('replace_fact_core(text,bigint,bigint,date)'::regprocedure), 'PERFORM approve_fact(', 'PERFORM approve_fact_core(');
END
$x$;

CREATE FUNCTION replace_fact (
  pass text,
  old_id bigint,
  new_id bigint,
  from_date date
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  IF NOT two_people ('fact', new_id, 'replaces ' || old_id || ' from ' || from_date, u) THEN
    RETURN 'needs a second person';
  END IF;
  PERFORM
    replace_fact_core (pass, old_id, new_id, from_date);
  RETURN 'approved';
END
$$;

-- "all changes of this amendment are typed in": the number printed must equal the number approved
CREATE FUNCTION changes_done (
  pass text,
  amend bigint,
  n int,
  main bigint DEFAULT NULL
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  k int;
  m bigint := COALESCE(main, (
      SELECT
        changes_law
      FROM law
      WHERE
        id = amend));
BEGIN
  SELECT
    count(*) INTO k
  FROM
    clause_change c
    JOIN item_version v ON v.hash = c.by_hash
    JOIN law a ON a.item_id = v.item_id
    JOIN law w ON w.id = m
      AND w.item_id = c.law_item
  WHERE
    a.id = amend
    AND c.approved;
  IF n IS NULL OR k <> n THEN
    RAISE EXCEPTION 'the paper has % changes but % are entered and approved', n, k;
  END IF;
  IF NOT two_people ('changes_done', amend, jsonb_build_array(m, n)::text, u) THEN
    RETURN 'needs a second person';
  END IF;
  UPDATE
    law_changes
  SET
    entered = n,
    entered_by = u
  WHERE
    amendment = amend
    AND main_law = m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'that paper is not recorded as changing that law';
  END IF;
  RETURN 'approved';
END
$$;
