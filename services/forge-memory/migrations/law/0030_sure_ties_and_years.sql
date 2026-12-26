-- 1. A tie from a change to the rule it changes is certain only when the paper cites the number or the day of that rule and exactly one place
--    in it fits. Every other tie stays, but the answer must say "may belong to".
-- 2. A text that prints only the year of its last change is put in order from 1 January, and that day is never shown to anybody.

ALTER TABLE change_tie ADD COLUMN certain boolean NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION save_links (h text, points jsonb, ties jsonb)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  live_one bigint;
  made int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('links' || h));
  SELECT id INTO live_one FROM reading WHERE hash = h AND live;
  IF live_one IS NULL THEN
    RAISE EXCEPTION 'this paper is not read yet';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (SELECT (x ->> 'piece')::bigint AS i FROM jsonb_array_elements(points) x UNION SELECT (x ->> 'piece')::bigint FROM jsonb_array_elements(ties) x) q
      LEFT JOIN piece p ON p.id = q.i AND p.reading_id = live_one
    WHERE p.id IS NULL) THEN
    RAISE EXCEPTION 'a link starts in another paper';
  END IF;
  DELETE FROM refers f USING piece p WHERE p.id = f.from_piece AND p.reading_id = live_one;
  DELETE FROM change_tie t USING piece p WHERE p.id = t.piece_id AND p.reading_id = live_one;
  INSERT INTO refers (from_piece, said, to_item, to_clause)
  SELECT DISTINCT ON ((x ->> 'piece')::bigint, left(x ->> 'said', 200)) (x ->> 'piece')::bigint, left(x ->> 'said', 200), (x ->> 'item')::bigint, x ->> 'label'
  FROM jsonb_array_elements(points) x;
  GET DIAGNOSTICS made = ROW_COUNT;
  INSERT INTO refers_to (from_piece, said, to_piece, place, other_paper)
  SELECT (x ->> 'piece')::bigint, left(x ->> 'said', 200), (t ->> 0)::bigint, min((t ->> 1)::int), COALESCE((x ->> 'other')::boolean, FALSE)
  FROM jsonb_array_elements(points) x CROSS JOIN LATERAL jsonb_array_elements(x -> 'to') t
    JOIN piece p ON p.id = (t ->> 0)::bigint
  GROUP BY 1, 2, 3, 5
  ON CONFLICT DO NOTHING;
  WITH new AS (
    INSERT INTO change_tie (piece_id, kind, number, action, said, certain)
    SELECT DISTINCT ON ((x ->> 'piece')::bigint, x ->> 'kind', x ->> 'number') (x ->> 'piece')::bigint, x ->> 'kind', x ->> 'number', x ->> 'action', left(x ->> 'said', 200), COALESCE((x ->> 'certain')::boolean, FALSE)
    FROM jsonb_array_elements(ties) x
    RETURNING id, piece_id, kind, number)
  INSERT INTO change_tie_to (tie_id, to_piece)
  SELECT DISTINCT n.id, p.id
  FROM jsonb_array_elements(ties) x
    JOIN new n ON n.piece_id = (x ->> 'piece')::bigint AND n.kind = x ->> 'kind' AND n.number = x ->> 'number'
    CROSS JOIN LATERAL jsonb_array_elements_text(x -> 'to') t
    JOIN piece p ON p.id = t::bigint;
  RETURN made + jsonb_array_length(ties);
END
$$;

-- Which of these changes surely belong to these passages. Pairs that are not in the result came by rule_changes too, and only may belong to them.
CREATE FUNCTION sure_changes (pass text, mains bigint[], changes bigint[])
  RETURNS TABLE (for_piece bigint, piece_id bigint)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF COALESCE(cardinality(mains), 0) > 200 OR COALESCE(cardinality(changes), 0) > 400 THEN
    RAISE EXCEPTION 'too many passages at once';
  END IF;
  RETURN QUERY
  SELECT DISTINCT o.to_piece, t.piece_id
  FROM change_tie t
    JOIN change_tie_to o ON o.tie_id = t.id
    JOIN piece p ON p.id = o.to_piece
    JOIN reading r ON r.id = p.reading_id AND r.live
  WHERE t.certain AND t.piece_id = ANY (changes) AND o.to_piece = ANY (mains) AND may_look (me, r.hash);
END
$$;

-- The year, when the text names only the year of the last change worked into it.
CREATE FUNCTION year_only (p bigint)
  RETURNS text
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT to_char(a.text_date, 'YYYY') FROM paper_part a WHERE a.id = p AND a.proof @> '[{"field": "year only"}]'
$$;

CREATE FUNCTION day_to_show (x paper_part)
  RETURNS date
  LANGUAGE sql
  STABLE
  SET search_path = public, pg_temp
  AS $$
  SELECT CASE WHEN x.text_date IS NULL OR NOT x.proof @> '[{"field": "year only"}]' THEN part_text_day (x) END
$$;

CREATE OR REPLACE FUNCTION part_standing (p bigint, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (code text, words text, from_day date, to_day date, by_part bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT CASE WHEN s.code NOT IN ('latest', 'change') OR n.kind IS NULL THEN s.code WHEN n.kind = 'replaced' THEN 'replaced' ELSE 'not_sure' END,
    CASE WHEN s.code NOT IN ('latest', 'change') OR n.kind IS NULL THEN regexp_replace(s.words, ', dated [0-9-]{10}', COALESCE(', with changes up to the year ' || year_only (p), '\&'))
      WHEN n.kind = 'replaced' THEN 'replaced by: ' || n.words ELSE 'a later edition exists: ' || n.words END
      || COALESCE('; warning: ' || w.words, '') || COALESCE('; warning: ' || c.words, ''),
    s.from_day, s.to_day, s.by_part
  FROM part_standing_by_cards (p, d) s
    LEFT JOIN LATERAL (
      SELECT k.kind, k.words FROM part_note k
      WHERE k.part_id = p AND k.kind <> 'warning' AND NOT note_is_over (k.words, d)
      ORDER BY k.kind DESC, k.words LIMIT 1) n ON TRUE
    LEFT JOIN LATERAL (SELECT string_agg(k.words, ' ' ORDER BY k.words) AS words FROM part_note k WHERE k.part_id = p AND k.kind = 'warning') w ON TRUE
    LEFT JOIN LATERAL (
      SELECT string_agg('a court stopped ' || array_to_string(e.clauses, ', ') || ' on ' || e.on_day || ' (' || e.words || ')', '; ' ORDER BY e.on_day) AS words
      FROM paper_event e JOIN paper_part a ON a.hash = e.hash
      WHERE a.id = p AND NOT e.dropped AND e.kind = 'stopped' AND e.clauses IS NOT NULL AND e.on_day <= d
        AND NOT EXISTS (SELECT 1 FROM paper_event o WHERE o.hash = e.hash AND NOT o.dropped AND o.kind = 'stop_over' AND o.on_day BETWEEN e.on_day AND d AND (o.clauses IS NULL OR o.clauses @> e.clauses))) c ON TRUE
$$;

CREATE OR REPLACE FUNCTION open_rules (pass text, ids bigint[], asked bigint, d date DEFAULT CURRENT_DATE)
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
    SELECT a.id AS part, a.title, day_to_show (a) AS day, CASE WHEN a.place_id = ANY (path) THEN NULL ELSE t.name END AS inside_only,
      a.said_by IS NOT NULL AS person, s.code AS c, s.words AS w, a.place_id AS home, t.name AS home_name,
      (SELECT string_agg(o.name, ', ' ORDER BY o.name) FROM thing o WHERE o.id = ANY (z.left_out)) AS left_out
    FROM (SELECT DISTINCT spot.part FROM spot WHERE spot.part IS NOT NULL) q
      JOIN paper_part a ON a.id = q.part
      LEFT JOIN thing t ON t.id = a.place_id
      CROSS JOIN LATERAL (SELECT places_left_out (a.id) AS left_out) z
      CROSS JOIN LATERAL part_standing (a.id, d) s
    WHERE (a.place_id = ANY (path) OR asked = ANY (place_up (a.place_id))) AND NOT z.left_out && path)
  SELECT p.id, g.file, g.n, g.boxes, x.title, x.day, p.heading, p.clause_key, p.kind, p.body, z.how, p.read_quality,
    CASE WHEN c.words IS NULL OR x.c NOT IN ('latest', 'change') THEN x.c ELSE 'stopped' END, x.w || COALESCE('; this clause was ' || c.words, ''), x.inside_only,
    x.person, x.home, x.home_name, x.left_out
  FROM got g
    JOIN spot s ON s.file = g.file AND s.n = g.n
    JOIN parts x ON x.part = s.part
    JOIN piece p ON p.id = g.piece
    LEFT JOIN LATERAL clause_stopped (g.file, p.id, p.clause_key, d) c ON TRUE
    LEFT JOIN page z ON z.reading_id = g.reading AND z.n = g.n;
END
$$;

CREATE OR REPLACE FUNCTION list_papers (pass text, asked bigint, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (part bigint, title text, of_place text, place bigint, role text, code text, words text, dated date, first_page int, last_page int)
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
  SELECT a.id, a.title, t.name, a.place_id, a.role, CASE WHEN o.away THEN 'not_here' ELSE s.code END,
    CASE WHEN o.away THEN 'the paper itself says that it does not count in this place' ELSE s.words END, day_to_show (a), a.page_from, a.page_to
  FROM paper_part a
    JOIN thing t ON t.id = a.place_id
    CROSS JOIN LATERAL part_standing (a.id, d) s
    CROSS JOIN LATERAL (SELECT places_left_out (a.id) && path AS away) o
  WHERE a.newer IS NULL AND (a.place_id = ANY (path) OR asked = ANY (place_up (a.place_id))) AND may_look (me, a.hash)
  ORDER BY array_position(path, a.place_id) NULLS LAST, t.name, o.away, s.code NOT IN ('latest', 'change'), part_text_day (a) DESC NULLS LAST, a.id;
END
$$;

REVOKE EXECUTE ON FUNCTION sure_changes, year_only, day_to_show FROM PUBLIC;

GRANT EXECUTE ON FUNCTION sure_changes TO forge_chat;
