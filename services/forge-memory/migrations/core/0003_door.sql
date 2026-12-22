-- The door: signed passes, rights, reading pieces and facts, approving, erasing.

-- ===== THE DOOR: chat has no rights on tables, only these functions. Each needs a signed, short-lived pass.
CREATE FUNCTION sign_pass (
  body text
)
  RETURNS text
  LANGUAGE sql
  STABLE
  AS $$
  -- The firm is part of what is signed, so a pass of one firm is worth nothing in another.
  SELECT
    encode(sha256 (convert_to(k.secret || encode(sha256 (convert_to(k.secret || f.firm_id || '|' || body, 'UTF8')),
      'hex'), 'UTF8')), 'hex')
  FROM
    pass_key k,
    firm_info f
$$;

CREATE FUNCTION who_is (
  pass text
)
  RETURNS text[]
  LANGUAGE plpgsql
  STABLE
  SET search_path = public, pg_temp
  AS $$
-- pass = names|expiry|signature
DECLARE
  p text[] := string_to_array(pass, '|');
BEGIN
  IF pass IS NULL OR cardinality(p) <> 3 OR sign_pass (p[1] || '|' || p[2]) IS DISTINCT FROM p[3]
    OR to_timestamp(p[2]::bigint) < now() THEN
    RAISE EXCEPTION 'pass not valid';
  END IF;
  RETURN string_to_array(p[1], ',');
END
$$;

CREATE FUNCTION can_item (
  me text[],
  i bigint
)
  RETURNS boolean
  LANGUAGE plpgsql
  STABLE
  AS $$
DECLARE
  x item;
  mine boolean;
  any_rule boolean;
BEGIN
  SELECT
    * INTO x
  FROM
    item
  WHERE
    id = i
    AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  SELECT
    COALESCE(bool_and(allow) FILTER (WHERE who = ANY (me)
      AND (until IS NULL
        OR until > now())), FALSE),
    count(*) > 0 INTO mine,
    any_rule
  FROM
    item_access
  WHERE
    item_id = i;
  IF x.parent_item IS NULL THEN
    RETURN mine;
  END IF;
  RETURN (mine
    OR NOT any_rule)
    AND can_item (me, x.parent_item);
END
$$;

-- own rules may only narrow
CREATE FUNCTION can_thing (
  me text[],
  t bigint
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    COALESCE(bool_and(allow), FALSE)
  FROM
    thing_access
  WHERE
    thing_id = t
    AND who = ANY (me)
    AND (until IS NULL
      OR until > now())
$$;

-- replaced in later steps: quarantine (0008), care (0010), legal hold (0011)
CREATE FUNCTION open_ok (
  h text
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    TRUE
$$;

CREATE FUNCTION held (
  i bigint
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    FALSE
$$;

CREATE FUNCTION words_ok (
  h text
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    TRUE
$$;

-- words of ID papers and scans are hidden at the door, never wiped
CREATE FUNCTION can_file (
  me text[],
  h text
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    open_ok (h)
    AND EXISTS (
      SELECT
        1
      FROM
        item_version
      WHERE
        hash = h
        AND status <> 'rejected'
        AND can_item (me, item_id))
$$;

-- ONE place decides whether a text is good on a date. A change to a table also changes its rows. An edition that starts later already contains the change.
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
    i.id,
    i.title,
    CASE WHEN v.status IN ('current', 'replaced')
      AND v.in_force IS NOT NULL
      AND NOT v.in_force @> as_of THEN
      'not in force on this date'
    WHEN c.action = 'delete' THEN
      'clause removed'
    WHEN c.action = 'replace' THEN
      'clause changed'
    WHEN c.action = 'part' THEN
      'clause partly changed'
    WHEN v.status IN ('current', 'replaced') THEN
      'in force'
    WHEN v.status IN ('withdrawn', 'draft') THEN
      v.status
    WHEN EXISTS (
      SELECT
        1
      FROM
        item_version n
      WHERE
        n.item_id = i.id
        AND n.status NOT IN ('rejected', 'draft')
        AND CASE WHEN n.file_date IS NOT NULL
          AND v.file_date IS NOT NULL THEN
          (n.file_date,
            n.id) > (v.file_date,
            v.id)
        WHEN n.file_date IS NULL
          AND v.file_date IS NULL THEN
          n.id > v.id
        ELSE
          FALSE
        END) THEN
      'older copy'
    WHEN v.file_date IS NULL
      AND EXISTS (
        SELECT
          1
        FROM
          item_version n
        WHERE
          n.item_id = i.id
          AND n.id <> v.id) THEN
      'date unknown'
    ELSE
      'not checked'
    END,
    c.new_text
  FROM
    item_version v
    JOIN item i ON i.id = v.item_id
    LEFT JOIN LATERAL ( WITH RECURSIVE up AS (
        SELECT
          p.id,
          p.clause_key,
          p.parent_id
        FROM
          piece p
        WHERE
          p.id = pid
        UNION ALL
        SELECT
          p.id,
          p.clause_key,
          p.parent_id
        FROM
          piece p
          JOIN up ON p.id = up.parent_id),
        down AS (
          SELECT
            p.id,
            p.clause_key
          FROM
            piece p
          WHERE
            p.parent_id = pid
          UNION ALL
          SELECT
            p.id,
            p.clause_key
          FROM
            piece p
            JOIN down ON p.parent_id = down.id),
          rel AS (
            SELECT
              clause_key,
              FALSE below
            FROM
              up
          UNION ALL
          SELECT
            clause_key,
            TRUE
          FROM
            down
)
          SELECT
            CASE WHEN rel.below THEN
              'part'
            ELSE
              x.action
            END AS action,
            CASE WHEN rel.below THEN
              x.clause_key || ': ' || COALESCE(x.new_text, 'removed')
            ELSE
              x.new_text
            END AS new_text
          FROM
            clause_change x
            JOIN rel ON rel.clause_key = x.clause_key
          WHERE
            x.law_item IN (
              SELECT
                o.item_id
              FROM
                item_version o
              WHERE
                o.hash = h)
              AND x.approved
              AND x.action <> 'insert'
              AND x.from_date <= as_of
              AND (v.in_force IS NULL
                OR lower(v.in_force) IS NULL
                OR x.from_date > lower(v.in_force))
            ORDER BY
              rel.below,
              x.from_date DESC,
              x.id DESC
            LIMIT 1) c ON TRUE
  WHERE
    v.hash = h
    AND open_ok (h)
  AND v.status <> 'rejected'
  AND can_item (me, i.id)
ORDER BY
  (v.in_force @> as_of) DESC NULLS LAST,
  (v.status = 'current') DESC,
  v.id DESC
LIMIT 1
$$;

CREATE FUNCTION get_pieces (
  pass text,
  ids bigint[],
  as_of date DEFAULT CURRENT_DATE
)
  RETURNS TABLE (
      id bigint,
      title text,
      page int,
      body text,
      read_this text,
      state text,
      changed_to text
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
    (
      SELECT
        min(l.page)
      FROM
        piece_place l
      WHERE
        l.piece_id = p.id), p.body, CASE WHEN ps.state LIKE 'clause %' THEN
      '[OLD TEXT, ' || ps.state || ': ' || COALESCE(ps.changed_to, 'removed') || '] '
    ELSE
      ''
    END || par.body,
    s.state,
    s.changed_to
  FROM
    piece p
    JOIN reading r ON r.id = p.reading_id
      AND r.live
  CROSS JOIN LATERAL state_of (me, r.hash, p.id, as_of) s
  LEFT JOIN piece par ON par.id = p.parent_id
  LEFT JOIN LATERAL state_of (me, r.hash, par.id, as_of) ps ON par.id IS NOT NULL
WHERE
  p.id = ANY (ids)
    AND words_ok (r.hash)
  ORDER BY
    p.id;
END
$$;

-- the only way to get an exact figure. Says ok / none / need (ask the user) / conflict. Never picks one silently.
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
  me text[] := who_is (pass);
  need text[];
  res jsonb;
  n int;
BEGIN
  IF NOT can_thing (me, thing) THEN
    RETURN '{"result":"none"}';
  END IF;
  WITH ok AS (
    SELECT
      f.*
    FROM
      fact f
    WHERE
      f.type_id = ftype
      AND f.about_thing = thing
      AND f.status = 'approved'
      AND f.true_during @> as_of
      AND (f.proof_hash IS NULL
        OR (can_file (me, f.proof_hash)
          AND EXISTS (
            SELECT
              1
            FROM
              item_version v
            WHERE
              v.hash = f.proof_hash
              AND v.status IN ('current', 'replaced')
              AND (v.in_force IS NULL
                OR v.in_force @> as_of))))
        AND NOT EXISTS (
          SELECT
            1
          FROM
            fact_condition c
          WHERE
            c.fact_id = f.id
            AND conds ? c.name
            AND NOT (
              CASE WHEN c.rng IS NOT NULL THEN
                c.rng @> (conds ->> c.name)::numeric
              ELSE
                c.choice = conds ->> c.name
              END))
),
miss AS (
  SELECT DISTINCT
    c.name
  FROM
    ok
    JOIN fact_condition c ON c.fact_id = ok.id
  WHERE
    NOT conds ? c.name
)
SELECT
  (
    SELECT
      array_agg(name)
    FROM
      miss),
  (
    SELECT
      count(*)
    FROM
      ok),
  (
    SELECT
      jsonb_agg(jsonb_build_object('value', COALESCE(num::text, txt), 'unit', unit,
	'printed', printed, 'page', proof_page, 'clause', proof_clause,
	'file', proof_hash, 'library', library_ref))
    FROM
      ok) INTO need,
  n,
  res;
  IF n > 0 AND EXISTS (
    SELECT
      1
    FROM
      jsonb_array_elements(res) e
    WHERE
      e ->> 'file' IS NOT NULL AND NOT words_ok (e ->> 'file')) THEN
    RETURN '{"result":"needs_person"}';
  END IF;
  IF n > 0 AND EXISTS (
    SELECT
      1
    FROM
      jsonb_array_elements(res) e
      JOIN reading r ON r.hash = e ->> 'file' AND r.live
      JOIN piece p ON p.reading_id = r.id
      JOIN piece_place l ON l.piece_id = p.id AND l.page = (e ->> 'page')::int
  CROSS JOIN LATERAL state_of (me, r.hash, p.id, as_of) s
WHERE (position(e ->> 'printed' IN p.body) > 0 OR p.clause_key = e ->> 'clause') AND s.state
  LIKE 'clause %') THEN
    RETURN '{"result":"changed"}';
  END IF;
  RETURN CASE WHEN n = 0 THEN
    '{"result":"none"}'::jsonb
  WHEN need IS NOT NULL THEN
    jsonb_build_object('result', 'need', 'ask', need)
  WHEN n > 1 THEN
    jsonb_build_object('result', 'conflict', 'all', res)
  ELSE
    jsonb_build_object('result', 'ok') || (res -> 0)
  END;
END
$$;

CREATE FUNCTION get_readings (
  pass text,
  ftype text,
  thing bigint,
  top int DEFAULT 20
)
  RETURNS TABLE (
      at timestamptz,
      value text,
      unit text,
      page int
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
    f.at,
    COALESCE(f.num::text, f.txt),
    f.unit,
    f.proof_page
  FROM
    fact f
  WHERE
    can_thing (me, thing)
    AND f.type_id = ftype
    AND f.about_thing = thing
    AND f.status = 'approved'
    AND (f.proof_hash IS NULL
      OR can_file (me, f.proof_hash)
      AND words_ok (f.proof_hash))
  ORDER BY
    f.at DESC
  LIMIT top;
END
$$;

-- one number reader: 10,000 · 10,00,000 · १.२ · 1/2 · 1½ · 40 lakh
CREATE FUNCTION numbers (
  t text
)
  RETURNS numeric[]
  LANGUAGE plpgsql
  IMMUTABLE
  AS $$
DECLARE
  x text := translate(t, '०१२३४५६७८९−', '0123456789-');
  o numeric[] := '{}';
  m text[];
  v numeric;
BEGIN
  x := replace(replace(replace(x, '½', ' 1/2'), '¼', ' 1/4'),
    '¾', ' 3/4');
  x := regexp_replace(x, '\(([0-9][0-9,.]*)\)', ' \1 -\1 ', 'g');
  FOR m IN
  SELECT
    regexp_matches(x, '(?:([0-9]+) +)?([0-9]+)/([0-9]+)|((?:(?<![0-9A-Za-z)])-)?(?:[0-9]{1,3}(?:,[0-9]{2,3})*,[0-9]{3}(?![0-9])|[0-9]+)?(?:\.[0-9]+|(?<=[0-9]))(?:[eE][+-]?[0-9]{1,3})?)(?:\s*(lakhs?|lacs?|crores?|cr|लाख|करोड़|%)(?![A-Za-z]))?', 'gi')
    LOOP
      IF m[2] IS NOT NULL THEN
        IF m[3]::numeric = 0 THEN
          CONTINUE;
        END IF;
        v := COALESCE(m[1]::numeric, 0) + m[2]::numeric / m[3]::numeric;
        o := o || trim_scale (v);
      ELSIF COALESCE(m[4], '') ~ '[0-9]' THEN v := replace(m[4],',','')::numeric;
        IF m[5] = '%' THEN
          o := o || trim_scale (v) || trim_scale (v / 100);
        ELSE
          o := o || trim_scale (v * CASE WHEN m[5] ~* '^(la|ला)' THEN
              100000
            WHEN m[5] IS NOT NULL THEN
              10000000
            ELSE
              1
            END);
        END IF;
      END IF;
    END LOOP;
  RETURN o;
END
$$;

-- a figure from the shared law library counts only after the library itself was opened and the words were seen
CREATE TABLE library_seen (
  library text,
  item text,
  hash text,
  page int,
  words text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (library, item, hash, page)
);

-- approving: a named person in group:checkers, never a loader or an AI
CREATE FUNCTION checker (
  pass text
)
  RETURNS text
  LANGUAGE plpgsql
  STABLE
  AS $$
DECLARE
  me text[] := who_is (pass);
  u text;
BEGIN
  SELECT
    x INTO u
  FROM
    unnest(me) x
WHERE
  x LIKE 'user:%';
  IF u IS NULL OR NOT 'group:checkers' = ANY (me) THEN
    RAISE EXCEPTION 'only a checker may approve';
  END IF;
  RETURN u;
END
$$;

CREATE FUNCTION approve_fact (
  pass text,
  f_id bigint
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  f fact;
  t fact_type;
BEGIN
  SELECT
    * INTO f
  FROM
    fact
  WHERE
    id = f_id
  FOR UPDATE;
  SELECT
    * INTO t
  FROM
    fact_type
  WHERE
    id = f.type_id;
  IF f.id IS NULL OR f.status <> 'proposed' THEN
    RAISE EXCEPTION 'nothing to approve';
  END IF;
  PERFORM
    pg_advisory_xact_lock(hashtext(f.type_id || f.about_thing));
  IF f.unit <> t.unit THEN
    RAISE EXCEPTION 'unit must be %', t.unit;
  END IF;
  IF f.num < t.min_ok OR f.num > t.max_ok THEN
    RAISE EXCEPTION 'outside the possible range';
  END IF;
  IF t.mode = 'rule' AND (f.true_during IS NULL OR isempty(f.true_during)) OR t.mode =
    'reading' AND f.at IS NULL THEN
    RAISE EXCEPTION 'dates missing';
  END IF;
  IF f.num IS NOT NULL AND NOT f.num = ANY (numbers (f.printed)) THEN
    RAISE EXCEPTION 'the figure is not in the printed words';
  END IF;
  IF f.proof_hash IS NOT NULL AND NOT EXISTS (
    SELECT
      1
    FROM
      reading r
      JOIN piece p ON p.reading_id = r.id
      JOIN piece_place l ON l.piece_id = p.id
    WHERE
      r.hash = f.proof_hash AND l.page = f.proof_page AND position(f.printed IN p.body) > 0) THEN
    RAISE EXCEPTION 'printed words not found on that page';
  END IF;
  IF f.proof_hash IS NOT NULL AND NOT EXISTS (
    SELECT
      1
    FROM
      item_version v
      JOIN item i ON i.id = v.item_id
      JOIN item_type y ON y.id = i.type_id
    WHERE
      v.hash = f.proof_hash AND y.authority = ANY (t.proof_from)) THEN
    RAISE EXCEPTION 'this kind of document cannot prove this';
  END IF;
  IF f.library_ref IS NOT NULL AND NOT EXISTS (
    SELECT
      1
    FROM
      library_seen y
    WHERE
      y.library = f.library_ref ->> 'library' AND y.item = f.library_ref ->> 'item' AND
	y.hash = f.library_ref ->> 'hash' AND y.page = (f.library_ref ->> 'page')::int
	AND position(f.printed IN y.words) > 0) THEN
    RAISE EXCEPTION 'the library page was not opened and matched';
  END IF;
  IF f.proof_hash IS NULL AND 'law' = ANY (t.proof_from) AND f.library_ref IS NULL THEN
    RAISE EXCEPTION 'this kind of proof is not enough';
  END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      condition_type c
    WHERE
      c.fact_type = f.type_id
      AND c.required
      AND NOT EXISTS (
        SELECT
          1
        FROM
          fact_condition x
        WHERE
          x.fact_id = f.id
          AND x.name = c.name)) THEN
    RAISE EXCEPTION 'a needed condition is missing';
END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      fact_condition x
    LEFT JOIN condition_type c ON c.fact_type = f.type_id
      AND c.name = x.name
  WHERE
    x.fact_id = f.id
    AND (c.name IS NULL
      OR (c.kind = 'choice'
        AND NOT COALESCE(x.choice = ANY (c.choices), FALSE))
      OR (c.kind = 'range'
        AND x.rng IS NULL))) THEN
RAISE EXCEPTION 'condition not allowed';
END IF;
  -- a missing condition means "any", so it overlaps everything
  IF t.mode = 'rule' AND EXISTS (
    SELECT
      1
    FROM
      fact o
    WHERE
      o.id <> f.id AND o.status = 'approved' AND o.type_id = f.type_id AND o.about_thing =
	f.about_thing AND o.true_during && f.true_during AND NOT EXISTS (
      SELECT
        1
      FROM
        fact_condition a
        JOIN fact_condition b ON a.name = b.name
      WHERE
        a.fact_id = o.id AND b.fact_id = f.id AND NOT COALESCE(a.rng && b.rng, a.choice = b.choice))) THEN
    RAISE EXCEPTION 'clashes with an approved figure';
  END IF;
  UPDATE
    fact
  SET
    status = 'approved',
    proof_clause = ( WITH RECURSIVE up AS (
        SELECT
          p.clause_key,
          p.parent_id,
          0 d
        FROM
          reading r
          JOIN piece p ON p.reading_id = r.id
          JOIN piece_place l ON l.piece_id = p.id
        WHERE
          r.hash = f.proof_hash
          AND r.live
          AND l.page = f.proof_page
          AND position(f.printed IN p.body) > 0
        UNION ALL
        SELECT
          p.clause_key,
          p.parent_id,
          d + 1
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
          d
        LIMIT 1)
  WHERE
    id = f_id;
  INSERT INTO review (
    what,
    what_id,
    decision,
    who)
  VALUES (
    'fact',
    f_id,
    'approved',
    u);
END
$$;

CREATE FUNCTION replace_fact (
  pass text,
  old_id bigint,
  new_id bigint,
  from_date date
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  o fact;
  n fact;
BEGIN
  SELECT
    * INTO o
  FROM
    fact
  WHERE
    id = old_id
    AND status = 'approved'
  FOR UPDATE;
  SELECT
    * INTO n
  FROM
    fact
  WHERE
    id = new_id
    AND status = 'proposed'
  FOR UPDATE;
  IF o.id IS NULL OR n.id IS NULL OR (o.type_id,
    o.about_thing) <> (n.type_id,
  n.about_thing) OR NOT o.true_during @> from_date OR lower(o.true_during) = from_date OR
    lower(n.true_during) IS DISTINCT FROM from_date THEN
    RAISE EXCEPTION 'these two figures do not follow each other';
  END IF;
  PERFORM
    set_config('forge.closing', old_id::text, TRUE);
  UPDATE
    fact
  SET
    true_during = daterange(lower(true_during), from_date)
  WHERE
    id = old_id;
  PERFORM
    set_config('forge.closing', '', TRUE);
  PERFORM
    approve_fact (pass, new_id);
  INSERT INTO review (
    what,
    what_id,
    decision,
    who)
  VALUES (
    'fact',
    old_id,
    'ended by ' || new_id,
    u);
END
$$;

CREATE FUNCTION approve_version (
  pass text,
  v_id bigint,
  new_status text,
  dates daterange
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  IF new_status IN ('rejected', 'withdrawn', 'draft') AND held ((
    SELECT
      item_id
    FROM item_version
    WHERE
      id = v_id)) THEN
    RAISE EXCEPTION 'a legal hold is on this';
  END IF;
  IF dates IS NULL AND new_status IN ('current', 'replaced') AND EXISTS (
    SELECT
      1
    FROM
      item_version v
      JOIN item i ON i.id = v.item_id
      JOIN item_type y ON y.id = i.type_id
    WHERE
      v.id = v_id AND y.authority = 'law') THEN
    RAISE EXCEPTION 'a law needs its dates';
  END IF;
  IF new_status = 'current' AND EXISTS (
    SELECT
      1
    FROM
      item_version v
      JOIN item i ON i.id = v.item_id
      JOIN item_type y ON y.id = i.type_id
    WHERE
      v.id = v_id AND y.authority = 'law' AND NOT EXISTS (
      SELECT
        1
      FROM
        item_scope s
      WHERE
        s.item_id = i.id)) THEN
    RAISE EXCEPTION 'say which place this law covers';
  END IF;
  UPDATE
    item_version
  SET
    status = new_status,
    in_force = dates
  WHERE
    id = v_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no such version';
  END IF;
  INSERT INTO review (
    what,
    what_id,
    decision,
    who)
  VALUES (
    'version',
    v_id,
    new_status,
    u);
END
$$;

CREATE FUNCTION approve_change (
  pass text,
  c_id bigint
)
  RETURNS void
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
    WHERE
      c.id = c_id
      AND (c.action = 'delete'
        OR EXISTS (
          SELECT
            1
          FROM
            reading r
            JOIN piece p ON p.reading_id = r.id
            JOIN piece_place l ON l.piece_id = p.id
          WHERE
            r.hash = c.by_hash
            AND r.live
            AND l.page = c.by_page
            AND position(c.new_text IN p.body) > 0))) THEN
    RAISE EXCEPTION 'no such change, or its words are not on that page';
END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      clause_change c
    WHERE
      c.id = c_id
      AND c.action <> 'insert'
      AND NOT EXISTS (
        SELECT
          1
        FROM
          item_version v
          JOIN reading r ON r.hash = v.hash
            AND r.live
          JOIN piece p ON p.reading_id = r.id
        WHERE
          v.item_id = c.law_item
          AND p.clause_key = c.clause_key)) THEN
    RAISE EXCEPTION 'that clause is not in this law';
END IF;
  IF NOT EXISTS (
    SELECT
      1
    FROM
      clause_change c
      JOIN item_version v ON v.hash = c.by_hash
      JOIN item i ON i.id = v.item_id
      JOIN item_type t ON t.id = i.type_id
        AND t.authority = 'law'
    WHERE
      c.id = c_id) THEN
  RAISE EXCEPTION 'only a law paper can change a law';
END IF;
  UPDATE
    clause_change
  SET
    approved = TRUE
  WHERE
    id = c_id;
  INSERT INTO review (
    what,
    what_id,
    decision,
    who)
  VALUES (
    'clause_change',
    c_id,
    'approved',
    u);
END
$$;

-- approved things cannot be edited, and nothing may be born approved, outside the functions above
CREATE FUNCTION guard ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status <> 'proposed' THEN
    RAISE EXCEPTION 'new facts start as proposed';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' AND current_setting('forge.closing', TRUE) =
    OLD.id::text AND CURRENT_USER = (
    SELECT
      tableowner
    FROM
      pg_tables
    WHERE
      schemaname = 'public' AND tablename = 'fact') AND (to_jsonb (NEW) - 'true_during')
	= (to_jsonb (OLD) - 'true_during') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' AND (NEW.status NOT IN ('replaced',
    'wrong') OR (to_jsonb (NEW) - 'status') <> (to_jsonb (OLD) - 'status')) THEN
    RAISE EXCEPTION 'an approved fact cannot be edited';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER guard
  BEFORE INSERT OR UPDATE ON fact
  FOR EACH ROW
  EXECUTE FUNCTION guard ();

CREATE FUNCTION guard_c ()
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
      fact
    WHERE
      id = COALESCE(NEW.fact_id, OLD.fact_id)
      AND status = 'approved') THEN
  RAISE EXCEPTION 'an approved fact cannot be edited';
END IF;
  RETURN COALESCE(NEW, OLD);
END
$$;

CREATE TRIGGER guard_c
  BEFORE INSERT OR UPDATE OR DELETE ON fact_condition
  FOR EACH ROW
  EXECUTE FUNCTION guard_c ();

CREATE FUNCTION guard_p ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF (NEW.body,
    NEW.cells,
    NEW.heading,
    NEW.clause_key) IS DISTINCT FROM (OLD.body,
  OLD.cells,
  OLD.heading,
  OLD.clause_key) THEN
    RAISE EXCEPTION 'pieces are never edited; make a new reading';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER guard_p
  BEFORE UPDATE ON piece
  FOR EACH ROW
  EXECUTE FUNCTION guard_p ();

CREATE FUNCTION born_clean ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_TABLE_NAME = 'item_version' THEN
    IF NEW.status <> 'unchecked' OR NEW.in_force IS NOT NULL THEN
      RAISE EXCEPTION 'new versions start unchecked';
    END IF;
  ELSIF NEW.approved THEN
    RAISE EXCEPTION 'new changes start unapproved';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER born_clean
  BEFORE INSERT ON item_version
  FOR EACH ROW
  EXECUTE FUNCTION born_clean ();

CREATE TRIGGER born_clean
  BEFORE INSERT ON clause_change
  FOR EACH ROW
  EXECUTE FUNCTION born_clean ();

CREATE FUNCTION not_erased ()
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
      erased
    WHERE
      hash = NEW.hash) THEN
  RAISE EXCEPTION 'this file was erased and may not come back';
END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER not_erased
  BEFORE INSERT ON original
  FOR EACH ROW
  EXECUTE FUNCTION not_erased ();

-- one erase routine for the database side (the worker then clears originals, index builds and caches from "erased")
CREATE FUNCTION erase_item (
  pass text,
  i bigint
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
  h text[];
  al text[];
  ans bigint[];
  its bigint[];
BEGIN
  IF NOT 'group:erasers' = ANY (me) THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  WITH RECURSIVE t AS (
    SELECT
      id
    FROM
      item
    WHERE
      id = i
    UNION ALL
    SELECT
      c.id
    FROM
      item c
      JOIN t ON c.parent_item = t.id
)
  SELECT
    array_agg(id) INTO its
FROM
  t;
  IF its IS NULL THEN
    RAISE EXCEPTION 'no such item';
  END IF;
  SELECT
    array_agg(DISTINCT hash) INTO al
  FROM
    item_version
  WHERE
    item_id = ANY (its);
  IF EXISTS (
    SELECT
      1
    FROM
      clause_change
    WHERE
      by_hash = ANY (al)
      AND approved
      AND NOT law_item = ANY (its)) THEN
  RAISE EXCEPTION 'approved law changes rest on this paper';
END IF;
  SELECT
    array_agg(DISTINCT v.hash) INTO h
  FROM
    item_version v
  WHERE
    v.item_id = ANY (its)
    AND NOT EXISTS (
      SELECT
        1
      FROM
        item_version o
      WHERE
        o.hash = v.hash
        AND NOT o.item_id = ANY (its));
  SELECT
    array_agg(answer_id) INTO ans
  FROM
    answer_used
  WHERE
    hash = ANY (al);
  DELETE FROM test_question
  WHERE proof_hash = ANY (al)
    OR id IN (
      SELECT
        became_test
      FROM
        feedback
      WHERE
        answer_id = ANY (ans));
  DELETE FROM trace
  WHERE answer_id = ANY (ans);
  DELETE FROM feedback
  WHERE answer_id = ANY (ans);
  UPDATE
    answer_log
  SET
    asked = NULL,
    answered = NULL,
    erased_at = now()
  WHERE
    id IN (
      SELECT
        answer_id
      FROM
        answer_used
      WHERE
        hash = ANY (al));
  DELETE FROM fact
  WHERE proof_hash = ANY (h);
  DELETE FROM link
  WHERE proof_hash = ANY (h);
  DELETE FROM clause_change
  WHERE by_hash = ANY (h);
  DELETE FROM item
  WHERE id = i;
  DELETE FROM original
  WHERE hash = ANY (h)
    AND media = 'set';
  DELETE FROM original
  WHERE hash = ANY (h);
  INSERT INTO erased (
    hash,
    by_who)
  SELECT
    x,
    me[1]
  FROM
    unnest(h) x;
  INSERT INTO index_job (
    hash,
    why)
  SELECT
    x,
    'erased'
  FROM
    unnest(h) x;
  RETURN jsonb_build_object('files_erased', COALESCE(cardinality(h), 0), 'files_kept_elsewhere',
    COALESCE(cardinality(al), 0) - COALESCE(cardinality(h), 0));
END
$$;
