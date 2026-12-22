-- What a program says about a paper, page range by page range: which law, draft or final, dates, what it replaces or
-- changes. It is a label, never a legal status: a status signed by two people always wins, and "in force" is never said here.

CREATE FUNCTION tidy_family (t text)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT NULLIF (trim(regexp_replace(regexp_replace(regexp_replace(lower(plain_digits (t)), 'bye?[\s-]*laws?', 'byelaws', 'g'),
    '\m(19|20)\d\d\M|\m(the|amendment|amended|draft)\M', ' ', 'g'), '[[:punct:]\s]+', ' ', 'g')), '')
$$;

CREATE TABLE paper_part (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hash text NOT NULL REFERENCES original,
  page_from int NOT NULL CHECK (page_from >= 1),
  page_to int NOT NULL,
  place_id bigint REFERENCES thing,
  family text, -- one name for a rule and all its changes
  role text NOT NULL CHECK (role IN ('main', 'consolidated', 'change', 'other', 'notice')),
  stage text NOT NULL CHECK (stage IN ('final', 'draft', 'not_a_law', 'unsure')),
  title text NOT NULL,
  number text,
  dated date,
  starts date,
  text_date date, -- "as amended up to": the last change already worked into this text
  proof jsonb NOT NULL CHECK (jsonb_typeof(proof) = 'array' AND jsonb_array_length(proof) > 0),
  agreed boolean NOT NULL, -- did independent readings say the same?
  recipe_id bigint REFERENCES recipe,
  said_by text, -- a person, or empty for a program
  at timestamptz NOT NULL DEFAULT now(),
  newer bigint REFERENCES paper_part,
  CHECK (page_to >= page_from),
  CHECK (recipe_id IS NOT NULL OR said_by IS NOT NULL),
  CHECK (dated IS NULL OR dated BETWEEN '1850-01-01' AND '2100-01-01'),
  CHECK (starts IS NULL OR starts BETWEEN '1850-01-01' AND '2100-01-01'),
  CHECK (text_date IS NULL OR text_date BETWEEN '1850-01-01' AND '2100-01-01')
);

CREATE INDEX ON paper_part (hash) WHERE newer IS NULL;
CREATE INDEX ON paper_part (family, place_id) WHERE newer IS NULL;

CREATE TABLE part_replaces (
  part_id bigint NOT NULL REFERENCES paper_part,
  family text NOT NULL,
  page int NOT NULL,
  words text NOT NULL,
  PRIMARY KEY (part_id, family)
);

CREATE INDEX ON part_replaces (family);

CREATE TABLE part_touch (
  part_id bigint NOT NULL REFERENCES paper_part,
  clause text NOT NULL,
  action text NOT NULL CHECK (action IN ('replace', 'insert', 'delete', 'unknown')),
  page int NOT NULL,
  PRIMARY KEY (part_id, clause, page)
);

CREATE TRIGGER no_loss
  BEFORE DELETE OR TRUNCATE ON paper_part
  FOR EACH STATEMENT
  EXECUTE FUNCTION no_loss ();

-- From which day does this text count, and how fresh is the text itself?
CREATE FUNCTION part_start (x paper_part)
  RETURNS date
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT CASE WHEN x.role = 'consolidated' THEN greatest (COALESCE(x.starts, x.dated), x.text_date) ELSE COALESCE(x.starts, x.dated) END
$$;

CREATE FUNCTION part_text_day (x paper_part)
  RETURNS date
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT COALESCE(x.text_date, x.dated, x.starts)
$$;

CREATE FUNCTION part_sure (x paper_part)
  RETURNS boolean
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT x.newer IS NULL AND x.stage = 'final' AND x.agreed AND x.family IS NOT NULL AND x.place_id IS NOT NULL
$$;

CREATE FUNCTION part_at (h text, page int)
  RETURNS bigint
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT id FROM paper_part WHERE hash = h AND newer IS NULL AND page BETWEEN page_from AND page_to
$$;

-- Only a sure, final paper can put another one away. Codes: latest, change (both may be used for an answer today),
-- draft, not_sure, not_started, replaced, older_text, worked_in, other.
CREATE FUNCTION part_standing (p bigint, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (code text, words text, from_day date, to_day date, by_part bigint)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  x paper_part;
  y paper_part;
  begins date;
  doubt text := '';
BEGIN
  SELECT * INTO x FROM paper_part WHERE id = p AND newer IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  begins := part_start (x);
  IF x.stage = 'draft' THEN
    RETURN QUERY SELECT 'draft', 'a draft, not a rule', begins, NULL::date, NULL::bigint;
    RETURN;
  ELSIF x.stage = 'not_a_law' OR x.role IN ('other', 'notice') THEN
    RETURN QUERY SELECT 'other', 'not a rule text itself', begins, NULL::date, NULL::bigint;
    RETURN;
  ELSIF NOT part_sure (x) THEN
    RETURN QUERY SELECT 'not_sure', 'not clear what this paper is', begins, NULL::date, NULL::bigint;
    RETURN;
  ELSIF begins > d THEN
    RETURN QUERY SELECT 'not_started', 'starts only on ' || begins, begins, NULL::date, NULL::bigint;
    RETURN;
  END IF;
  -- a newer main rule, by the same name or because it says so
  SELECT q.* INTO y
  FROM paper_part q
  WHERE q.id <> x.id AND part_sure (q) AND q.role IN ('main', 'consolidated') AND part_start (q) <= d
    AND ((q.role = 'main' AND q.family = x.family AND q.place_id = x.place_id AND part_text_day (q) > part_text_day (x))
      OR (q.family <> x.family AND q.place_id = ANY (place_up (x.place_id)) AND part_start (q) > begins
        AND EXISTS (SELECT 1 FROM part_replaces r WHERE r.part_id = q.id AND r.family = x.family)))
  ORDER BY part_start (q), q.id
  LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT 'replaced', 'replaced by: ' || y.title, begins, part_start (y), y.id;
    RETURN;
  END IF;
  -- the same law, printed again with later changes worked in
  SELECT q.* INTO y
  FROM paper_part q
  WHERE q.id <> x.id AND part_sure (q) AND q.role = 'consolidated' AND q.family = x.family AND q.place_id = x.place_id
    AND part_start (q) <= d
    AND CASE WHEN x.role = 'change' THEN part_text_day (q) >= part_text_day (x) ELSE part_text_day (q) > part_text_day (x) END
  ORDER BY part_text_day (q) DESC, q.id
  LIMIT 1;
  IF FOUND THEN
    IF x.role = 'change' THEN
      RETURN QUERY SELECT 'worked_in', 'already worked into: ' || y.title, begins, part_start (y), y.id;
    ELSE
      RETURN QUERY SELECT 'older_text', 'a newer text of the same law is here: ' || y.title, begins, part_start (y), y.id;
    END IF;
    RETURN;
  END IF;
  IF part_text_day (x) IS NULL AND EXISTS (
    SELECT 1 FROM paper_part q
    WHERE q.id <> x.id AND part_sure (q) AND q.role IN ('main', 'consolidated') AND q.family = x.family AND q.place_id = x.place_id) THEN
    RETURN QUERY SELECT 'not_sure', 'it has no date, so it cannot be put in order with the others', begins, NULL::date, NULL::bigint;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM paper_part q
    WHERE q.newer IS NULL AND q.id <> x.id AND q.family = x.family AND q.place_id IS NOT DISTINCT FROM x.place_id
      AND q.stage IN ('final', 'unsure') AND (NOT part_sure (q) OR part_text_day (q) IS NULL)) THEN
    doubt := '; another paper of this family is not sorted for sure';
  END IF;
  IF x.role = 'change' THEN
    RETURN QUERY SELECT 'change', 'a later change of ' || COALESCE(x.dated::text, 'an unknown day') || doubt, begins, NULL::date, NULL::bigint;
  ELSE
    RETURN QUERY SELECT 'latest', 'latest final text we hold, dated ' || COALESCE(part_text_day (x)::text, 'unknown') || doubt,
      begins, NULL::date, NULL::bigint;
  END IF;
END
$$;

-- Which papers changed this clause later? A change whose clauses are not known is always named, with an empty clause.
CREATE FUNCTION later_changes (h text, clause text, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (hash text, page int, clause text, action text, title text, dated date)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT c.hash, COALESCE(t.page, c.page_from), t.clause, COALESCE(t.action, 'unknown'), c.title, c.dated
  FROM paper_part m
    JOIN paper_part c ON c.newer IS NULL AND c.role = 'change' AND c.family = m.family AND c.place_id = m.place_id
    LEFT JOIN part_touch t ON t.part_id = c.id
    CROSS JOIN LATERAL part_standing (c.id, d) s
  WHERE m.hash = later_changes.h AND m.newer IS NULL AND m.role IN ('main', 'consolidated') AND s.code = 'change'
    AND COALESCE(part_text_day (c) > part_text_day (m), TRUE)
    AND (t.clause IS NULL OR later_changes.clause IS NULL OR touches (t.clause, later_changes.clause))
  ORDER BY c.dated, t.page
$$;

-- Every paper whose standing may have moved goes to the index again.
CREATE FUNCTION part_feed (families text[], place bigint[])
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  INSERT INTO index_job (hash, why)
  SELECT DISTINCT p.hash, 'paper card'
  FROM paper_part p
  WHERE p.newer IS NULL AND p.family = ANY (families) AND (p.place_id = ANY (place) OR place_up (p.place_id) && place)
  ORDER BY 1
$$;

CREATE FUNCTION add_part (h text, x jsonb, recipe bigint, person text)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  i bigint;
BEGIN
  INSERT INTO paper_part (hash, page_from, page_to, place_id, family, role, stage, title, number, dated, starts, text_date, proof,
    agreed, recipe_id, said_by)
  VALUES (h, (x ->> 'from')::int, (x ->> 'to')::int, (x ->> 'place')::bigint, tidy_family (x ->> 'family'), x ->> 'role', x ->> 'stage',
    x ->> 'title', tidy_no (x ->> 'number'), (x ->> 'dated')::date, (x ->> 'starts')::date, (x ->> 'text_date')::date, x -> 'proof',
    (x ->> 'agreed')::boolean, recipe, person)
  RETURNING id INTO i;
  INSERT INTO part_replaces (part_id, family, page, words)
  SELECT DISTINCT ON (tidy_family (r ->> 'family')) i, tidy_family (r ->> 'family'), (r ->> 'page')::int, r ->> 'words'
  FROM jsonb_array_elements(COALESCE(x -> 'replaces', '[]')) r
  WHERE tidy_family (r ->> 'family') IS NOT NULL;
  INSERT INTO part_touch (part_id, clause, action, page)
  SELECT DISTINCT ON (tidy_clause (r ->> 'clause'), (r ->> 'page')::int) i, tidy_clause (r ->> 'clause'), r ->> 'action', (r ->> 'page')::int
  FROM jsonb_array_elements(COALESCE(x -> 'touches', '[]')) r
  WHERE tidy_clause (r ->> 'clause') IS NOT NULL;
  RETURN i;
END
$$;

-- All cards of one paper at once: the new set takes the place of the old one, or nothing changes.
CREATE FUNCTION save_parts (h text, parts jsonb, recipe bigint)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  pages int;
  first bigint;
  was bigint[];
  families text[];
  spots bigint[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('paper_part' || h));
  IF EXISTS (SELECT 1 FROM paper_part WHERE hash = h AND newer IS NULL AND said_by IS NOT NULL) THEN
    RAISE EXCEPTION 'a person has decided about this paper';
  END IF;
  SELECT max(pages_in_file) INTO pages FROM reading WHERE hash = h AND live;
  IF pages IS NULL THEN
    RAISE EXCEPTION 'this paper is not read yet';
  END IF;
  IF jsonb_array_length(parts) = 0 THEN
    RAISE EXCEPTION 'no cards given';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(parts) x WHERE (x ->> 'to')::int > pages) THEN
    RAISE EXCEPTION 'the paper has only % pages', pages;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(parts) WITH ORDINALITY a (x, n)
      JOIN jsonb_array_elements(parts) WITH ORDINALITY b (x, n) ON a.n < b.n
        AND int4range((a.x ->> 'from')::int, (a.x ->> 'to')::int, '[]') && int4range((b.x ->> 'from')::int, (b.x ->> 'to')::int, '[]')) THEN
    RAISE EXCEPTION 'page ranges overlap';
  END IF;
  SELECT array_agg(id) INTO was FROM paper_part WHERE hash = h AND newer IS NULL;
  SELECT min(i) INTO first FROM (SELECT add_part (h, x, recipe, NULL) i FROM jsonb_array_elements(parts) x) q;
  UPDATE paper_part SET newer = first WHERE id = ANY (was);
  SELECT array_agg(DISTINCT f), array_agg(DISTINCT s) INTO families, spots
  FROM (
    SELECT family f, place_id s FROM paper_part WHERE hash = h AND (newer IS NULL OR id = ANY (was))
    UNION ALL
    SELECT r.family, p.place_id FROM part_replaces r JOIN paper_part p ON p.id = r.part_id
    WHERE p.hash = h AND (p.newer IS NULL OR p.id = ANY (was))) q;
  PERFORM part_feed (families, spots);
  INSERT INTO index_job (hash, why) VALUES (h, 'paper card');
  RETURN jsonb_array_length(parts);
END
$$;

-- One person may take trust away. Giving it ("final") needs two.
CREATE FUNCTION person_says (pass text, p bigint, new_stage text, why text)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
  x paper_part;
  i bigint;
BEGIN
  IF COALESCE(length(trim(why)), 0) < 5 THEN
    RAISE EXCEPTION 'say why';
  END IF;
  SELECT * INTO x FROM paper_part WHERE id = p AND newer IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no such card, or a newer one exists';
  END IF;
  IF new_stage = 'final' AND NOT two_people ('paper_part', p, new_stage, me) THEN
    RETURN 'needs a second person';
  END IF;
  i := add_part (x.hash, to_jsonb (x) || jsonb_build_object('from', x.page_from, 'to', x.page_to, 'place', x.place_id, 'stage', new_stage,
    'agreed', TRUE,
    'replaces', (SELECT COALESCE(jsonb_agg(to_jsonb (r)), '[]') FROM part_replaces r WHERE r.part_id = p),
    'touches', (SELECT COALESCE(jsonb_agg(to_jsonb (t)), '[]') FROM part_touch t WHERE t.part_id = p)), x.recipe_id, me);
  UPDATE paper_part SET newer = i WHERE id = p;
  PERFORM note_it ('paper_part', i, new_stage || ', because: ' || why, me);
  PERFORM part_feed (array_append((SELECT array_agg(family) FROM part_replaces WHERE part_id = i), x.family), ARRAY[x.place_id]);
  INSERT INTO index_job (hash, why) VALUES (x.hash, 'paper card');
  RETURN 'done';
END
$$;

-- The words shown with an opened passage when no two people signed a status for this law.
CREATE OR REPLACE FUNCTION unsigned_words (h text, pid bigint, d date)
  RETURNS text
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT COALESCE((
    SELECT CASE WHEN p.said_by IS NULL THEN 'sorted by AI, not checked by a person: ' ELSE 'sorted by a person: ' END || s.words
      || COALESCE((SELECT ' (note: a later paper changes this clause: ' || string_agg(DISTINCT c.title || ', page ' || c.page, '; ') || ')'
        FROM piece q CROSS JOIN LATERAL later_changes (h, q.clause_key, d) c
        WHERE q.id = pid AND q.clause_key IS NOT NULL AND s.code = 'latest' AND c.clause IS NOT NULL), '')
    FROM paper_part p
      CROSS JOIN LATERAL part_standing (p.id, d) s
    WHERE p.id = part_at (h, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = pid))),
    'not checked: not in the register, not sorted yet')
$$;

-- Fields the search may filter on. Days are whole numbers, 20261223.
CREATE OR REPLACE FUNCTION index_extra (h text, pid bigint)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  AS $$
  SELECT COALESCE((
    SELECT jsonb_strip_nulls(jsonb_build_object('part', p.id, 'place', p.place_id, 'places', to_jsonb (place_up (p.place_id)),
      'family', p.family, 'part_role', p.role, 'stage', p.stage, 'standing', s.code,
      'from', to_char(s.from_day, 'YYYYMMDD')::int, 'to', to_char(s.to_day, 'YYYYMMDD')::int))
    FROM paper_part p
      CROSS JOIN LATERAL part_standing (p.id, CURRENT_DATE) s
    WHERE p.id = part_at (h, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = pid))),
    '{"standing": "not_sorted"}'::jsonb)
$$;

REVOKE ALL ON paper_part, part_replaces, part_touch FROM PUBLIC;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT SELECT ON paper_part, part_replaces, part_touch TO forge_worker, forge_checker, forge_tester;

GRANT EXECUTE ON FUNCTION save_parts, part_at, part_standing TO forge_worker;

GRANT EXECUTE ON FUNCTION later_changes TO forge_chat, forge_worker;

GRANT EXECUTE ON FUNCTION person_says, part_at, part_standing, later_changes TO forge_checker;
