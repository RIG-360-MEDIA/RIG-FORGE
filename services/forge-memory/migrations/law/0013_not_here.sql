-- "All towns except X": where a paper itself says it does not count. A change follows the rule it changes.
CREATE TABLE part_not_in (
  part_id bigint NOT NULL REFERENCES paper_part,
  place_id bigint NOT NULL REFERENCES thing,
  page int NOT NULL,
  words text NOT NULL,
  PRIMARY KEY (part_id, place_id)
);

CREATE OR REPLACE FUNCTION add_part (h text, x jsonb, recipe bigint, person text)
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
  INSERT INTO part_not_in (part_id, place_id, page, words)
  SELECT DISTINCT ON ((r ->> 'place')::bigint) i, (r ->> 'place')::bigint, (r ->> 'page')::int, r ->> 'words'
  FROM jsonb_array_elements(COALESCE(x -> 'not_in', '[]')) r
  WHERE (r ->> 'place')::bigint <> (x ->> 'place')::bigint;
  RETURN i;
END
$$;

CREATE OR REPLACE FUNCTION person_says (pass text, p bigint, new_stage text, why text)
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
    'touches', (SELECT COALESCE(jsonb_agg(to_jsonb (t)), '[]') FROM part_touch t WHERE t.part_id = p),
    'not_in', (SELECT COALESCE(jsonb_agg(jsonb_build_object('place', n.place_id, 'page', n.page, 'words', n.words)), '[]')
      FROM part_not_in n WHERE n.part_id = p)), x.recipe_id, me);
  UPDATE paper_part SET newer = i WHERE id = p;
  PERFORM note_it ('paper_part', i, new_stage || ', because: ' || why, me);
  PERFORM part_feed (array_append((SELECT array_agg(family) FROM part_replaces WHERE part_id = i), x.family), ARRAY[x.place_id]);
  INSERT INTO index_job (hash, why) VALUES (x.hash, 'paper card');
  RETURN 'done';
END
$$;

-- Its own words, and for a change also the words of the newest rule it belongs to.
CREATE FUNCTION places_left_out (p bigint)
  RETURNS bigint[]
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT COALESCE(array_agg(DISTINCT n.place_id ORDER BY n.place_id), '{}')
  FROM part_not_in n
  WHERE n.part_id = p
    OR n.part_id = (
      SELECT q.id
      FROM paper_part x JOIN paper_part q ON q.family = x.family AND q.place_id = x.place_id
      WHERE x.id = p AND x.role = 'change' AND q.newer IS NULL AND q.role IN ('main', 'consolidated') AND part_sure (q)
      ORDER BY part_text_day (q) DESC NULLS LAST, q.id DESC
      LIMIT 1)
$$;

CREATE OR REPLACE FUNCTION index_extra (h text, pid bigint)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  AS $$
  SELECT COALESCE((
    SELECT jsonb_strip_nulls(jsonb_build_object('part', p.id, 'place', p.place_id, 'places', to_jsonb (place_up (p.place_id)),
      'not_in', NULLIF(to_jsonb (places_left_out (p.id)), '[]'), 'family', p.family, 'part_role', p.role, 'stage', p.stage, 'standing', s.code,
      'from', to_char(s.from_day, 'YYYYMMDD')::int, 'to', to_char(s.to_day, 'YYYYMMDD')::int))
    FROM paper_part p
      CROSS JOIN LATERAL part_standing (p.id, CURRENT_DATE) s
    WHERE p.id = part_at (h, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = pid))),
    '{"standing": "not_sorted"}'::jsonb)
$$;

-- place_id and of_place: which place's rule this is. not_in: the towns it leaves out, for a question about the whole state.
DROP FUNCTION open_rules (text, bigint[], bigint, date);

CREATE FUNCTION open_rules (pass text, ids bigint[], asked bigint, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (id bigint, hash text, page int, spots jsonb, paper text, dated date, heading text, clause text, kind text,
    body text, how text, read_quality real, code text, words text, only_in text, by_person boolean, place_id bigint, of_place text, not_in text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
DECLARE
  me text[] := who_is (pass);
  path bigint[] := place_up (asked);
BEGIN
  IF asked IS NULL THEN
    RAISE EXCEPTION 'which place?';
  END IF;
  RETURN QUERY
  WITH got AS MATERIALIZED (
    SELECT p.id AS piece, r.id AS reading, r.hash AS file, w.page AS n, w.spots AS boxes
    FROM (SELECT DISTINCT unnest(ids) AS i) u
      JOIN piece p ON p.id = u.i
      JOIN reading r ON r.id = p.reading_id AND r.live
      CROSS JOIN LATERAL (
        SELECT min(l.page) AS page, jsonb_agg(jsonb_build_object('page', l.page, 'box', l.box) ORDER BY l.page) AS spots
        FROM piece_place l WHERE l.piece_id = p.id) w),
  files AS MATERIALIZED (
    SELECT f.file
    FROM (SELECT DISTINCT got.file FROM got) f
    WHERE words_ok (f.file) AND open_ok (f.file)
      AND EXISTS (SELECT 1 FROM item_version v JOIN item i ON i.id = v.item_id
        WHERE v.hash = f.file AND v.status <> 'rejected' AND i.deleted_at IS NULL AND can_item (me, i.id))),
  spot AS MATERIALIZED (
    SELECT q.file, q.n, part_at (q.file, q.n) AS part
    FROM (SELECT DISTINCT got.file, got.n FROM got JOIN files USING (file)) q),
  parts AS MATERIALIZED (
    SELECT a.id AS part, a.title, part_text_day (a) AS day, CASE WHEN a.place_id = ANY (path) THEN NULL ELSE t.name END AS inside_only,
      a.said_by IS NOT NULL AS person, s.code AS c, s.words AS w, a.place_id AS home, t.name AS home_name,
      (SELECT string_agg(o.name, ', ' ORDER BY o.name) FROM thing o WHERE o.id = ANY (z.left_out)) AS left_out
    FROM (SELECT DISTINCT spot.part FROM spot WHERE spot.part IS NOT NULL) q
      JOIN paper_part a ON a.id = q.part
      LEFT JOIN thing t ON t.id = a.place_id
      CROSS JOIN LATERAL (SELECT places_left_out (a.id) AS left_out) z
      CROSS JOIN LATERAL part_standing (a.id, d) s
    WHERE (a.place_id = ANY (path) OR asked = ANY (place_up (a.place_id))) AND NOT z.left_out && path)
  SELECT p.id, g.file, g.n, g.boxes, x.title, x.day, p.heading, p.clause_key, p.kind, p.body, z.how, p.read_quality, x.c, x.w, x.inside_only,
    x.person, x.home, x.home_name, x.left_out
  FROM got g
    JOIN spot s ON s.file = g.file AND s.n = g.n
    JOIN parts x ON x.part = s.part
    JOIN piece p ON p.id = g.piece
    LEFT JOIN page z ON z.reading_id = g.reading AND z.n = g.n;
END
$$;

REVOKE ALL ON part_not_in FROM PUBLIC;

REVOKE EXECUTE ON FUNCTION places_left_out, open_rules FROM PUBLIC;

GRANT SELECT ON part_not_in TO forge_worker, forge_checker, forge_tester;

GRANT EXECUTE ON FUNCTION places_left_out TO forge_worker;

GRANT EXECUTE ON FUNCTION open_rules TO forge_chat;
