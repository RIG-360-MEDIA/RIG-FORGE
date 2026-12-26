-- Test questions, results, the gate for a new index build, the control room and daily jobs.

-- F. MEASURING: one line per question; the database counts, not the tester
CREATE TABLE test_question (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL,
  lang text NOT NULL,
  question text NOT NULL,
  should text NOT NULL CHECK (should IN ('answer', 'ask', 'not_found')),
  proof_hash text,
  proof_page int,
  came_from text NOT NULL
);

CREATE TABLE question_set (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text UNIQUE NOT NULL,
  hidden boolean NOT NULL,
  locked boolean NOT NULL DEFAULT FALSE
);

CREATE TABLE question_in (
  set_id bigint REFERENCES question_set,
  question_id bigint REFERENCES test_question ON DELETE CASCADE,
  PRIMARY KEY (set_id, question_id)
);

CREATE TABLE test_run (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  build_id bigint NOT NULL REFERENCES index_build,
  set_id bigint NOT NULL REFERENCES question_set,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (build_id, set_id)
);

-- one try per build and set: no "again until lucky"
CREATE TABLE test_result (
  run_id bigint REFERENCES test_run,
  question_id bigint REFERENCES test_question ON DELETE CASCADE,
  got text NOT NULL CHECK (got IN ('answer', 'ask', 'not_found', 'failed')),
  good boolean NOT NULL,
  dangerous boolean NOT NULL,
  ms int NOT NULL CHECK (ms > 0),
  said text,
  PRIMARY KEY (run_id, question_id),
  CHECK (NOT (good AND dangerous))
);

CREATE TABLE promise (
  one boolean PRIMARY KEY DEFAULT TRUE CHECK (one),
  right_when_answered real NOT NULL,
  min_share_answered real NOT NULL,
  max_dangerous int NOT NULL,
  p95_ms int NOT NULL,
  min_asked int NOT NULL,
  group_may_lose int NOT NULL DEFAULT 1
);

CREATE TABLE switch (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_build bigint REFERENCES index_build,
  to_build bigint NOT NULL REFERENCES index_build,
  who text NOT NULL,
  why text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  search_confirmed timestamptz
);

CREATE FUNCTION set_locked ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_TABLE_NAME = 'question_in' THEN
    IF TG_OP = 'INSERT' AND EXISTS (
      SELECT
        1
      FROM
        question_set
      WHERE
        id = NEW.set_id AND LOCKED) THEN
      RAISE EXCEPTION 'this question set is locked';
    END IF;
    RETURN COALESCE(NEW, OLD);
  ELSIF TG_TABLE_NAME = 'test_run' THEN
    UPDATE
      question_set
    SET
      LOCKED = TRUE
    WHERE
      id = NEW.set_id;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'index_build' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.live THEN
        RAISE EXCEPTION 'a build is never born live';
      END IF;
    ELSIF (NEW.name,
        NEW.search_model,
        NEW.made_from) <> (OLD.name,
        OLD.search_model,
        OLD.made_from) THEN
      RAISE EXCEPTION 'a build is never changed; make a new one';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT
      1
    FROM
      test_run t
      JOIN question_in i ON i.set_id = t.set_id
    WHERE
      t.id = NEW.run_id
      AND i.question_id = NEW.question_id) THEN
  RAISE EXCEPTION 'that question is not in the set';
END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'results are never edited';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER t
  BEFORE INSERT ON question_in
  FOR EACH ROW
  EXECUTE FUNCTION set_locked ();

CREATE TRIGGER t
  BEFORE INSERT ON test_run
  FOR EACH ROW
  EXECUTE FUNCTION set_locked ();

CREATE TRIGGER t
  BEFORE INSERT OR UPDATE ON index_build
  FOR EACH ROW
  EXECUTE FUNCTION set_locked ();

CREATE TRIGGER t
  BEFORE INSERT OR UPDATE ON test_result
  FOR EACH ROW
  EXECUTE FUNCTION set_locked ();

CREATE FUNCTION sure_at_least (
  k numeric,
  n numeric
)
  RETURNS numeric
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT
    CASE WHEN n = 0 THEN
      0
    ELSE
      (k / n + 2.706 / (2 * n) - 1.645 * sqrt((k / n * (1 - k / n) + 2.706 / (4 * n)) / n)) / (1 + 2.706 / n)
    END
$$;

-- low end of what the test proves (95% one-sided)
CREATE FUNCTION go_live (
  pass text,
  b bigint
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  p promise;
  t test_run;
  lv bigint;
  o bigint;
  q int;
  n int;
  an int;
  rt int;
  dg int;
  p95 numeric;
  sa int;
  bad text;
BEGIN
  PERFORM
    pg_advisory_xact_lock(77);
  SELECT
    * INTO p
  FROM
    promise;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no promise set';
  END IF;
  SELECT
    r.* INTO t
  FROM
    test_run r
    JOIN question_set s ON s.id = r.set_id
      AND s.hidden
  WHERE
    r.build_id = b
  ORDER BY
    r.id DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not tested on the hidden questions';
  END IF;
  SELECT
    count(*) INTO q
  FROM
    question_in
  WHERE
    set_id = t.set_id;
  SELECT
    count(*),
    count(*) FILTER (WHERE got = 'answer'),
    count(*) FILTER (WHERE got = 'answer'
      AND good),
    count(*) FILTER (WHERE dangerous),
    percentile_cont(0.95) WITHIN GROUP (ORDER BY ms),
    count(*) FILTER (WHERE x.should = 'answer') INTO n,
    an,
    rt,
    dg,
    p95,
    sa
  FROM
    test_result
    JOIN test_question x ON x.id = question_id
  WHERE
    run_id = t.id;
  IF n < q THEN
    RAISE EXCEPTION 'test not finished';
  END IF;
  IF n < p.min_asked OR an < p.min_share_answered * sa OR sure_at_least (rt, an) < p.right_when_answered OR
    dg > p.max_dangerous OR p95 > p.p95_ms THEN
    RAISE EXCEPTION 'below the promise';
  END IF;
  SELECT
    id INTO lv
  FROM
    index_build
  WHERE
    live;
  IF lv = b THEN
    RAISE EXCEPTION 'already live';
  END IF;
  IF index_open (b) > 0 THEN
    RAISE EXCEPTION 'this build has changes waiting';
  END IF;
  IF lv IS NOT NULL THEN
    SELECT
      id INTO o
    FROM
      test_run
    WHERE
      build_id = lv
      AND set_id = t.set_id;
    IF o IS NULL THEN
      RAISE EXCEPTION 'test the live one on the same questions first';
    END IF;
    SELECT
      string_agg(g, ', ') INTO bad
    FROM (
      SELECT
        x.kind || '/' || x.lang g
      FROM
        test_result a
        JOIN test_result z ON z.question_id = a.question_id
          AND z.run_id = o
        JOIN test_question x ON x.id = a.question_id
      WHERE
        a.run_id = t.id
      GROUP BY
        1
      HAVING
        sum(z.good::int) - sum(a.good::int) > p.group_may_lose) y;
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'worse than the live one in: %', bad;
    END IF;
  END IF;
  UPDATE
    index_build
  SET
    live = FALSE
  WHERE
    live;
  UPDATE
    index_build
  SET
    live = TRUE
  WHERE
    id = b;
  INSERT INTO switch (
    from_build,
    to_build,
    who,
    why)
  VALUES (
    lv,
    b,
    u,
    'passed');
  RETURN 'live';
END
$$;

-- undo needs no score: back to the one before, with a reason
CREATE FUNCTION go_back (
  pass text,
  why text
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  lv bigint;
  pr bigint;
BEGIN
  PERFORM
    pg_advisory_xact_lock(77);
  SELECT
    id INTO lv
  FROM
    index_build
  WHERE
    live;
  SELECT
    from_build INTO pr
  FROM
    switch s
  WHERE
    to_build = lv
    AND s.why = 'passed'
  ORDER BY
    id DESC
  LIMIT 1;
  IF pr IS NULL THEN
    RAISE EXCEPTION 'nothing to go back to';
  END IF;
  UPDATE
    index_build
  SET
    live = FALSE
  WHERE
    live;
  UPDATE
    index_build
  SET
    live = TRUE
  WHERE
    id = pr;
  INSERT INTO switch (
    from_build,
    to_build,
    who,
    why)
  VALUES (
    lv,
    pr,
    u,
    'undo: ' || why);
  RETURN pr;
END
$$;

CREATE TABLE trace (
  answer_id bigint REFERENCES answer_log ON DELETE CASCADE,
  step text,
  ms int NOT NULL,
  notes jsonb,
  PRIMARY KEY (answer_id, step)
);

CREATE TABLE feedback (
  answer_id bigint REFERENCES answer_log ON DELETE CASCADE,
  who text,
  good boolean NOT NULL,
  why text,
  became_test bigint REFERENCES test_question ON DELETE SET NULL,
  PRIMARY KEY (answer_id, who)
);

-- G. THE CONTROL ROOM: one look tells the owner what is wrong. "Not checked" is counted beside "failed".
CREATE TABLE heartbeat (
  what text PRIMARY KEY,
  last_ok timestamptz NOT NULL,
  max_age interval NOT NULL
);

-- backup, restore drill, each source, index compare
CREATE TABLE schema_step (
  n int PRIMARY KEY,
  name text NOT NULL,
  began timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz
);

CREATE VIEW control_room AS
SELECT
  'files waiting' AS what,
  count(*) AS n
FROM
  WORK
WHERE
  state IN ('waiting', 'running')
UNION ALL
SELECT
  'files needing a person',
  count(*)
FROM
  WORK
WHERE
  state = 'needs_person'
UNION ALL
SELECT
  'pages not read',
  count(*)
FROM
  page p
  JOIN reading r ON r.id = p.reading_id
    AND r.live
WHERE
  how = 'not_read'
UNION ALL
SELECT
  'pages hard to read or not scored',
  count(*)
FROM
  page p
  JOIN reading r ON r.id = p.reading_id
    AND r.live
WHERE
  how <> 'not_read'
  AND COALESCE(score, 0) < 0.7
UNION ALL
SELECT
  'tables that failed checks',
  count(*)
FROM
  grid
WHERE
  checks_passed = FALSE
UNION ALL
SELECT
  'tables not checked',
  count(*)
FROM
  grid
WHERE
  checks_passed IS NULL
UNION ALL
SELECT
  'files missing a needed field',
  count(*)
FROM
  item i
WHERE
  deleted_at IS NULL
  AND EXISTS (
    SELECT
      1
    FROM
      prop_def d
    WHERE
      d.item_type = i.type_id
      AND d.required
      AND NOT i.details ? d.name)
UNION ALL
SELECT
  'figures waiting for a check',
  count(*)
FROM
  fact
WHERE
  status = 'proposed'
UNION ALL
SELECT
  'law changes waiting for a check',
  count(*)
FROM
  clause_change
WHERE
  NOT approved
UNION ALL
SELECT
  'law with no dates or place',
  count(*)
FROM
  item i
  JOIN item_type t ON t.id = i.type_id
    AND t.authority = 'law'
WHERE
  NOT EXISTS (
    SELECT
      1
    FROM
      item_scope s
    WHERE
      s.item_id = i.id)
  OR NOT EXISTS (
    SELECT
      1
    FROM
      item_version v
    WHERE
      v.item_id = i.id
      AND v.in_force IS NOT NULL)
UNION ALL
SELECT
  'changes not yet in search',
  COALESCE((
    SELECT
      index_open (id)
    FROM index_build
    WHERE
      live), (
      SELECT
        count(*)
      FROM index_file))
UNION ALL
SELECT
  'files the index worker gave up on',
  count(*)
FROM
  index_claim
WHERE
  tries >= 6
UNION ALL
SELECT
  'switch not confirmed by search',
  count(*)
FROM
  switch
WHERE
  search_confirmed IS NULL
  AND id = (
    SELECT
      max(id)
    FROM
      switch)
UNION ALL
SELECT
  'sources stopped by the brake',
  count(*)
FROM ( SELECT DISTINCT ON (source_id)
    result
  FROM
    sweep
  ORDER BY
    source_id,
    id DESC) x
WHERE
  result LIKE 'STOPPED%'
UNION ALL
SELECT
  'late jobs (backup, checks)',
  count(*)
FROM
  heartbeat
WHERE
  last_ok + max_age < now()
UNION ALL
SELECT
  'half-done upgrades',
  count(*)
FROM
  schema_step
WHERE
  done_at IS NULL
UNION ALL
SELECT
  'bad answers not yet a test',
  count(*)
FROM
  feedback
WHERE
  NOT good
  AND became_test IS NULL;

-- H. THE REST OF THE DOOR: rights are checked inside every one
CREATE FUNCTION make_pass (
  names text[],
  mins int
)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  b text;
BEGIN
  IF EXISTS (
    SELECT
      1
    FROM
      unnest(names) x
    WHERE
      x !~ '^(user|group):[^,|]+$') THEN
  RAISE EXCEPTION 'bad name';
END IF;
  IF mins IS NULL OR mins < 1 OR mins > 60 THEN
    RAISE EXCEPTION 'a pass lasts 1 to 60 minutes';
  END IF;
  IF EXISTS (
    SELECT
      1
    FROM
      special_group s
    WHERE
      s.who = ANY (names)
      AND NOT s.open) THEN
  RAISE EXCEPTION 'this group is not open here';
END IF;
  IF NOT EXISTS (
    SELECT
      1
    FROM
      pass_key k,
      firm_info f) THEN
  RAISE EXCEPTION 'the signing key is not loaded';
END IF;
  b := array_to_string(names, ',') || '|' || (extract(epoch FROM now())::bigint + mins * 60);
  RETURN b || '|' || sign_pass (b);
END
$$;

CREATE FUNCTION find_items (
  pass text,
  itype text,
  want jsonb,
  top int DEFAULT 20
)
  RETURNS TABLE (
      id bigint,
      title text,
      details jsonb,
      last_date timestamptz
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
    i.id,
    i.title,
    i.details,
    (
      SELECT
        max(COALESCE(v.file_date, v.seen_at))
      FROM
        item_version v
      WHERE
        v.item_id = i.id)
  FROM
    item i
  WHERE
    i.type_id = itype
    AND i.details @> want
    AND can_item (me, i.id)
  ORDER BY
    4 DESC NULLS LAST
  LIMIT least (top, 100);
END
$$;

-- rows of tables by meaning and value, e.g. {"plot":"300"} wanting "setback_front"
CREATE FUNCTION find_rows (
  pass text,
  conds jsonb,
  want text,
  as_of date DEFAULT CURRENT_DATE,
  top int DEFAULT 20
)
  RETURNS TABLE (
      grid_id bigint,
      r int,
      words text,
      title text,
      page int,
      state text,
      changed_to text,
      doubt boolean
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
  RETURN QUERY WITH cand AS MATERIALIZED (
    SELECT DISTINCT
      w.grid_id
    FROM
      grid_col w
      JOIN grid y ON y.id = w.grid_id
      JOIN reading d ON d.id = y.reading_id
        AND d.live
    WHERE
      w.means = want
      AND NOT y.hidden
      AND can_file (
        me, d.hash
)
),
  hit AS MATERIALIZED (
    SELECT
      c.grid_id g,
      c.r rr
    FROM
      cand
      JOIN grid_col k ON k.grid_id = cand.grid_id
      JOIN jsonb_each_text(
        conds
) q ON k.means = q.key
      JOIN grid_cell c ON c.grid_id = k.grid_id
        AND c.c = k.n
        AND CASE WHEN q.value ~ '^[0-9]+(\.[0-9]+)?$' THEN
          COALESCE(
            c.rng @> q.value::numeric, c.num = q.value::numeric, FALSE
)
        ELSE
          lower(
            c.raw
) = lower(
            q.value
)
        END
    GROUP BY
      1, 2
    HAVING
      count(
        DISTINCT q.key
) = (
        SELECT
          count(
            *
)
        FROM
          jsonb_object_keys(
            conds
)
))
  SELECT
    g.id,
    h.rr,
    row_in_words (g.id, h.rr),
  s.title,
  (
    SELECT
      min(x.page)
    FROM
      grid_cell x
    WHERE
      x.grid_id = g.id
      AND x.r = h.rr),
  s.state,
  s.changed_to,
  (
    SELECT
      bool_or(x.doubt)
    FROM
      grid_cell x
    WHERE
      x.grid_id = g.id
      AND x.r = h.rr)
    OR g.checks_passed IS NOT TRUE
  FROM
    hit h
    JOIN grid g ON g.id = h.g
    JOIN reading d ON d.id = g.reading_id
      AND d.live
  CROSS JOIN LATERAL state_of (me, d.hash, g.piece_id, as_of) s
WHERE
  words_ok (d.hash)
ORDER BY
  (s.state = 'in force') DESC,
  g.id,
  h.rr
LIMIT least (top, 100);
END
$$;

CREATE FUNCTION get_grid (
  pass text,
  g_id bigint,
  as_of date DEFAULT CURRENT_DATE
)
  RETURNS TABLE (
      r int,
      words text,
      state text,
      notes text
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
    x.r,
    row_in_words (g.id, x.r),
    s.state,
    g.notes
  FROM
    grid g
    JOIN reading d ON d.id = g.reading_id
      AND d.live
  CROSS JOIN LATERAL state_of (me, d.hash, g.piece_id, as_of) s
  CROSS JOIN LATERAL ( SELECT DISTINCT
      c.r
    FROM
      grid_cell c
    WHERE
      c.grid_id = g.id) x
WHERE
  g.id = g_id
    AND words_ok (d.hash)
  ORDER BY
    1
  LIMIT 500;
END
$$;

CREATE FUNCTION get_card (
  pass text,
  i bigint
)
  RETURNS TABLE (
      one_line text,
      contents jsonb,
      state text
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
    c.one_line,
    c.contents,
    s.state
  FROM
    item_version v
    JOIN reading d ON d.hash = v.hash
      AND d.live
    JOIN card c ON c.reading_id = d.id
    CROSS JOIN LATERAL state_of (me, v.hash, NULL, CURRENT_DATE) s
  WHERE
    v.item_id = i
    AND can_item (me, i)
    AND words_ok (v.hash)
  ORDER BY
    (v.status = 'current') DESC,
    COALESCE(v.file_date, v.seen_at) DESC
  LIMIT 1;
END
$$;

-- I. DAILY JOBS, each a small function, so no program needs the owner's login
CREATE FUNCTION set_access (
  pass text,
  i bigint,
  w text,
  a boolean,
  till timestamptz DEFAULT NULL
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF NOT 'group:admins' = ANY (me) THEN
    RAISE EXCEPTION 'only an admin';
  END IF;
  IF a IS NULL THEN
    DELETE FROM item_access
    WHERE item_id = i
      AND who = w;
  ELSE
    INSERT INTO item_access
    VALUES (
      i,
      w,
      a,
      me[1],
      till)
  ON CONFLICT (
    item_id,
    who)
    DO UPDATE SET
      allow = a,
      given_by = me[1],
      until = till;
  END IF;
  INSERT INTO review (
    what,
    what_id,
    decision,
    who)
  SELECT
    'access',
    i,
    w || ' ' || COALESCE(a::text, 'removed'),
    x
  FROM
    unnest(me) x
WHERE
  x LIKE 'user:%'
LIMIT 1;
END
$$;

CREATE FUNCTION source_access (
  i bigint,
  ws text[]
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  DELETE FROM item_access
  WHERE item_id = i
    AND given_by = 'source'
    AND NOT who = ANY (ws);
  INSERT INTO item_access
  SELECT
    i,
    w,
    TRUE,
    'source',
    NULL
  FROM
    unnest(ws) w
ON CONFLICT
  DO NOTHING;
END
$$;

-- the loader copies the source's list; what an admin set stays
CREATE FUNCTION save_answer (
  pass text,
  q text,
  a text,
  m text,
  used jsonb,
  steps jsonb
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
  n bigint;
BEGIN
  IF EXISTS (
    SELECT
      1
    FROM
      jsonb_array_elements(used) u
    WHERE
      u ->> 'library' IS NULL
      AND NOT can_file (me, u ->> 'hash')) THEN
  RAISE EXCEPTION 'answer used a file this person may not see';
END IF;
INSERT INTO answer_log (
  who,
  asked,
  answered,
  model,
  index_build)
VALUES (
  me[1],
  q,
  a,
  m,
  (
    SELECT
      id
    FROM
      index_build
    WHERE
      live))
RETURNING
  id INTO n;
INSERT INTO answer_used SELECT DISTINCT ON (u ->> 'hash')
  n,
  u ->> 'hash',
  (u ->> 'page')::int,
  u ->> 'library'
FROM
  jsonb_array_elements(used) u;
INSERT INTO trace
SELECT
  n,
  t ->> 'step',
  (t ->> 'ms')::int,
  t -> 'notes'
FROM
  jsonb_array_elements(steps) t;
  RETURN n;
END
$$;

CREATE FUNCTION save_feedback (
  pass text,
  n bigint,
  g boolean,
  w text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF NOT EXISTS (
    SELECT
      1
    FROM
      answer_log
    WHERE
      id = n
      AND who = me[1]) THEN
  RAISE EXCEPTION 'not your answer';
END IF;
INSERT INTO feedback (
  answer_id,
  who,
  good,
  why)
VALUES (
  n,
  me[1],
  g,
  w)
ON CONFLICT (
  answer_id,
  who)
  DO UPDATE SET
    good = g,
    why = w;
END
$$;

CREATE FUNCTION try_again (
  pass text,
  h text
)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
  n int;
BEGIN
  UPDATE
    WORK
  SET
    state = 'waiting',
    tries = 0,
    not_before = now(),
    error = NULL
  WHERE
    hash = h
    AND state = 'needs_person';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;

CREATE FUNCTION search_confirms (
  b bigint
)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  UPDATE
    switch
  SET
    search_confirmed = now()
  WHERE
    id = (
      SELECT
        max(id)
      FROM
        switch)
    AND to_build = b
$$;

CREATE FUNCTION still_ok (
  w text
)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  UPDATE
    heartbeat
  SET
    last_ok = now()
  WHERE
    what = w
$$;
