-- What the logins may do with the ready figures (0033): the program writes one paper whole, the chat reads what stands today, a person looks at the doubtful ones.

-- What the model called the rows and columns of one table, kept at once: a run that is stopped does not ask again.
CREATE FUNCTION keep_labels (h text, piece bigint, question text, answer jsonb)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  INSERT INTO figure_run (piece_id, hash, ground, way, asked, said, done)
  SELECT p.id, r.hash, '', '', question, answer, FALSE FROM piece p JOIN reading r ON r.id = p.reading_id AND r.hash = h WHERE p.id = piece
  ON CONFLICT (piece_id) DO UPDATE SET asked = excluded.asked, said = excluded.said
$$;

-- Everything the program found in one paper, at once: what it did not find again becomes old, what a person called wrong is not proposed again.
-- runs: piece, ground, asked, said. entries: see forge_memory/figures/entry.py. seen: figure_paper_mark when the program began to read. A ground that moved while the program was reading stops the whole paper.
CREATE FUNCTION save_figures (h text, runs jsonb, entries jsonb, gaps jsonb, rules text, seen text)
  RETURNS TABLE (made int, kept int, ready int)
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  mine bigint[];
  e jsonb;
  f_id bigint;
  g figure;
  bad text[];
BEGIN
  made := 0; kept := 0;
  PERFORM pg_advisory_xact_lock(hashtext('figure' || h));
  SELECT COALESCE(array_agg((x ->> 'piece')::bigint), '{}') INTO mine FROM jsonb_array_elements(runs) x;
  IF EXISTS (SELECT 1 FROM unnest(mine) i LEFT JOIN piece p ON p.id = i LEFT JOIN reading r ON r.id = p.reading_id AND r.live AND r.hash = h WHERE r.id IS NULL) THEN
    RAISE EXCEPTION 'these pieces do not stand in the live reading of this paper';
  END IF;
  IF figure_paper_mark (h) IS DISTINCT FROM seen
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(runs) x LEFT JOIN figure_grounds (mine) z ON z.piece_id = (x ->> 'piece')::bigint WHERE z.ground IS DISTINCT FROM x ->> 'ground') THEN
    RAISE EXCEPTION 'the paper moved while it was read' USING ERRCODE = 'serialization_failure';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(entries) x WHERE NOT (x ->> 'run_piece')::bigint = ANY (mine)) THEN
    RAISE EXCEPTION 'an entry of a piece that was not read';
  END IF;
  INSERT INTO figure_run (piece_id, hash, ground, way, asked, said)
  SELECT (x ->> 'piece')::bigint, h, x ->> 'ground', rules, COALESCE(x ->> 'asked', ''), NULLIF(x -> 'said', 'null') FROM jsonb_array_elements(runs) x
  ON CONFLICT (piece_id) DO UPDATE SET ground = excluded.ground, way = excluded.way, asked = excluded.asked, said = excluded.said, done = TRUE, at = now();
  UPDATE figure_run SET done = FALSE WHERE figure_run.hash = h AND NOT piece_id = ANY (mine);
  INSERT INTO figure_paper (hash, mark, counted, way) VALUES (h, seen, figure_counted (h), rules)
  ON CONFLICT (hash) DO UPDATE SET mark = excluded.mark, counted = excluded.counted, way = excluded.way, done = TRUE, at = now();
  UPDATE figure_gap SET gone = TRUE WHERE figure_gap.hash = h AND NOT gone;
  INSERT INTO figure_gap (piece_id, hash, row_no, col_no, type_id, printed, why, about, cases, way)
  SELECT (x ->> 'piece')::bigint, h, (x ->> 'row')::int, (x ->> 'col')::int, x ->> 'type', left(COALESCE(x ->> 'printed', ''), 300), x ->> 'why', ARRAY(SELECT jsonb_array_elements_text(x -> 'about')), x -> 'cases', rules
  FROM jsonb_array_elements(gaps) x;
  PERFORM figures_old ((SELECT array_agg(o.fact_id) FROM figure o WHERE o.hash = h AND o.old_because IS NULL
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(entries) x WHERE x ->> 'sign' = o.sign)), 'read again with another result');
  -- all of them are put aside first: one that is ready no longer must not stand in the way of one that has become so
  UPDATE figure SET checked = FALSE, why = '{being read}' WHERE figure.hash = h AND old_because IS NULL;
  FOR e IN SELECT x FROM jsonb_array_elements(entries) x LOOP
    SELECT array_agg(w ORDER BY w) INTO bad FROM jsonb_array_elements_text(e -> 'why') w;
    bad := COALESCE(bad, '{}');
    SELECT * INTO g FROM figure o WHERE o.hash = h AND o.sign = e ->> 'sign' AND (o.old_because IS NULL OR EXISTS (SELECT 1 FROM fact f WHERE f.id = o.fact_id AND f.status = 'wrong')) LIMIT 1;
    IF FOUND THEN
      kept := kept + 1;
      UPDATE figure SET why = bad, checked = cardinality(bad) = 0, about = ARRAY(SELECT jsonb_array_elements_text(e -> 'about')), cases = e -> 'cases', way = rules
      WHERE fact_id = g.fact_id AND old_because IS NULL;
      CONTINUE;
    END IF;
    INSERT INTO fact (type_id, about_thing, num, printed, unit, true_during, proof_hash, proof_page, proof_clause)
    VALUES (e ->> 'type', (e ->> 'place')::bigint, (e ->> 'num')::numeric, e ->> 'printed', e ->> 'unit', daterange((e ->> 'from')::date, (e ->> 'to')::date), e ->> 'proof_hash', (e ->> 'page')::int, e ->> 'clause')
    RETURNING id INTO f_id;
    INSERT INTO fact_condition (fact_id, name, rng, choice)
    SELECT f_id, c.key, CASE WHEN c.value ? 'rng' THEN (c.value ->> 'rng')::numrange END, c.value ->> 'choice' FROM jsonb_each(e -> 'case') c;
    INSERT INTO figure (fact_id, type_id, place_id, hash, run_piece, proof_piece, row_no, col_no, row_words, col_words, value, direction, per, per_what, case_words,
      plot, width, depth, road, height, floors, checked, why, about, cases, changed_by, sign, way)
    VALUES (f_id, e ->> 'type', (e ->> 'place')::bigint, h, (e ->> 'run_piece')::bigint, (e ->> 'proof_piece')::bigint, (e ->> 'row')::int, (e ->> 'col')::int,
      left(COALESCE(e ->> 'row_words', ''), 600), left(COALESCE(e ->> 'col_words', ''), 600), in_unit ((e ->> 'num')::numeric, e ->> 'unit', (SELECT t.unit FROM fact_type t WHERE t.id = e ->> 'type')),
      e ->> 'direction', (e ->> 'per')::numeric, COALESCE(e ->> 'per_what', ''), e ->> 'case_words',
      COALESCE((e #>> '{case,plot,rng}')::numrange, '(,)'), COALESCE((e #>> '{case,width,rng}')::numrange, '(,)'), COALESCE((e #>> '{case,depth,rng}')::numrange, '(,)'),
      COALESCE((e #>> '{case,road,rng}')::numrange, '(,)'), COALESCE((e #>> '{case,height,rng}')::numrange, '(,)'), COALESCE((e #>> '{case,floors,rng}')::numrange, '(,)'),
      cardinality(bad) = 0, bad, ARRAY(SELECT jsonb_array_elements_text(e -> 'about')), e -> 'cases', COALESCE((SELECT array_agg(b::bigint) FROM jsonb_array_elements_text(e -> 'changed_by') b), '{}'), e ->> 'sign', rules);
    made := made + 1;
  END LOOP;
  -- another paper of the same place that says something else for the same case: nobody but a person can settle that. What two people approved stays.
  WITH rivals AS (
    SELECT a.fact_id AS one, b.fact_id AS two
    FROM figure a JOIN figure b ON b.place_id = a.place_id AND b.type_id = a.type_id AND b.hash <> a.hash AND b.old_because IS NULL AND (b.checked OR b.why = ARRAY['another paper says another figure'])
    WHERE a.run_piece = ANY (mine) AND a.old_because IS NULL AND a.checked AND a.value <> b.value AND same_case (a, b))
  UPDATE figure u SET checked = FALSE, why = ARRAY['another paper says another figure']
  WHERE u.fact_id IN (SELECT one FROM rivals UNION SELECT two FROM rivals) AND EXISTS (SELECT 1 FROM fact f WHERE f.id = u.fact_id AND f.status = 'proposed');
  SELECT count(*) INTO ready FROM figure o WHERE o.run_piece = ANY (mine) AND o.old_because IS NULL AND o.checked;
  RETURN NEXT;
END
$$;

CREATE FUNCTION figure_state (status text, checked boolean)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT CASE status WHEN 'approved' THEN 'checked by a person' WHEN 'proposed' THEN CASE WHEN checked THEN 'checked by a program' ELSE 'proposed by AI' END ELSE status END
$$;

-- What may hold another rule for the same case and is not certain, in the papers that count today in these places: entries that did not pass, cells and tables that gave none or wait,
-- and papers that were not read to their end. nth: how near the place is, 1 is the asked one. note: for whom it may count, and where to look; no page of a paper that this person may not open.
CREATE FUNCTION figures_in_doubt (me text[], places bigint[], types text[])
  RETURNS TABLE (hash text, family text, nth int, about text[], note jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
  WITH part AS MATERIALIZED (
    SELECT a.id, a.hash, a.family, a.title, a.page_from, array_position(places, a.place_id) AS nth
    FROM paper_part a CROSS JOIN LATERAL part_standing (a.id) s
    WHERE a.newer IS NULL AND a.place_id = ANY (places) AND s.code IN ('latest', 'change')),
  cell AS (
    SELECT g.hash, g.run_piece AS piece, g.about, g.why[1] AS why, g.cases
    FROM figure g JOIN fact f ON f.id = g.fact_id JOIN figure_run r ON r.piece_id = g.run_piece
    WHERE g.hash IN (SELECT part.hash FROM part) AND g.about && types AND f.true_during @> CURRENT_DATE
      AND (g.old_because IS NULL AND NOT (r.done AND (f.status = 'approved' OR f.status = 'proposed' AND g.checked) AND may_look (me, g.hash) AND may_look (me, f.proof_hash))
        OR f.status = 'wrong' AND r.done) -- a person said that this figure is wrong: the cell has another one, and nobody knows it
    UNION ALL
    SELECT p.hash, p.piece_id, p.about, p.why, p.cases FROM figure_gap p WHERE NOT p.gone AND p.hash IN (SELECT part.hash FROM part) AND p.about && types),
  placed AS (
    SELECT c.*, l.page, part_at (c.hash, l.page) AS part FROM cell c CROSS JOIN LATERAL (SELECT min(x.page) AS page FROM piece_place x WHERE x.piece_id = c.piece) l),
  every AS (
    SELECT part.hash, part.family, part.nth, c.about, c.cases, part.title, c.page, c.why FROM placed c JOIN part ON part.id = c.part
    UNION ALL
    SELECT part.hash, part.family, part.nth, types, '[]', part.title, part.page_from, 'this paper was not read to its end yet'
    FROM part WHERE NOT EXISTS (SELECT 1 FROM figure_paper x WHERE x.hash = part.hash AND x.done AND part.id = ANY (x.counted)))
  SELECT DISTINCT e.hash, e.family, e.nth, e.about,
    jsonb_build_object('cases', e.cases) || CASE WHEN may_look (me, e.hash) THEN jsonb_build_object('paper', e.title, 'page', e.page, 'why', e.why) ELSE '{}' END
  FROM every e
$$;

-- All ready entries of these kinds that can count in this place. Which case they are for is held against the question by the program.
-- Only the nearest place that has a rulebook of its own: a town with its own byelaws is never answered from those of its state.
-- doubts: what stands in the same paper, in a paper of the same law, in the asked place itself or in one that is nearer, and may be a more special rule. They come with every entry, so that
-- nobody can tell the one without having seen the others.
CREATE FUNCTION ready_figures (pass text, asked bigint, types text[])
  RETURNS TABLE (id bigint, type text, label text, num numeric, unit text, printed text, value numeric, direction text, per numeric, per_what text, conditions jsonb,
    piece bigint, run_piece bigint, row_no int, col_no int, row_words text, col_words text, page int, clause text, place bigint, state text, changed_by bigint[], doubts jsonb)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
DECLARE
  me text[] := who_is (pass);
  path bigint[] := place_up (asked);
  reach int;
BEGIN
  IF asked IS NULL THEN
    RAISE EXCEPTION 'which place?';
  END IF;
  SELECT min(array_position(path, a.place_id)) INTO reach
  FROM paper_part a CROSS JOIN LATERAL part_standing (a.id) s
  WHERE a.newer IS NULL AND a.place_id = ANY (path) AND a.role IN ('main', 'consolidated') AND s.code = 'latest' AND NOT places_left_out (a.id) && path;
  RETURN QUERY
  WITH doubt AS MATERIALIZED (SELECT * FROM figures_in_doubt (me, path[1:COALESCE(reach, 1)], types)),
  beside AS MATERIALIZED (
    SELECT o.hash, o.place_id, o.type_id, (
      SELECT jsonb_agg(DISTINCT d.note) FROM doubt d
      WHERE o.type_id = ANY (d.about) AND (d.hash = o.hash OR d.nth = 1 OR d.nth < array_position(path, o.place_id)
        OR d.family IN (SELECT a.family FROM paper_part a WHERE a.hash = o.hash AND a.newer IS NULL AND a.place_id = o.place_id))) AS notes
    FROM (SELECT DISTINCT x.hash, x.place_id, x.type_id FROM figure x WHERE x.place_id = ANY (path[1:COALESCE(reach, 1)]) AND x.type_id = ANY (types) AND x.old_because IS NULL) o)
  SELECT f.id, f.type_id, t.label, f.num, f.unit, f.printed, g.value, g.direction, g.per, g.per_what,
    COALESCE((SELECT jsonb_object_agg(c.name, CASE WHEN c.rng IS NULL THEN jsonb_build_object('choice', c.choice) ELSE jsonb_build_object('low', lower(c.rng), 'high', upper(c.rng),
      'with_low', lower_inc(c.rng), 'with_high', upper_inc(c.rng)) END) FROM fact_condition c WHERE c.fact_id = f.id), '{}'),
    g.proof_piece, g.run_piece, g.row_no, g.col_no, g.row_words, g.col_words, f.proof_page, f.proof_clause, g.place_id, figure_state (f.status, g.checked), g.changed_by, COALESCE(b.notes, '[]')
  FROM figure g
    JOIN fact f ON f.id = g.fact_id
    JOIN fact_type t ON t.id = f.type_id
    JOIN figure_run r ON r.piece_id = g.run_piece AND r.done
    JOIN beside b ON b.hash = g.hash AND b.place_id = g.place_id AND b.type_id = g.type_id
  WHERE g.place_id = ANY (path[1:COALESCE(reach, 1)]) AND g.type_id = ANY (types) AND g.old_because IS NULL
    AND (f.status = 'approved' OR f.status = 'proposed' AND g.checked)
    AND f.true_during @> CURRENT_DATE AND may_look (me, g.hash) AND may_look (me, f.proof_hash)
  ORDER BY f.id;
END
$$;

-- Do these entries still stand on their ground this very day? Asked right before one is told.
CREATE FUNCTION figures_stand (pass text, facts bigint[])
  RETURNS bigint[]
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
BEGIN
  PERFORM who_is (pass);
  IF cardinality(facts) > 200 THEN
    RAISE EXCEPTION 'too many entries at once';
  END IF;
  RETURN (SELECT COALESCE(array_agg(g.fact_id ORDER BY g.fact_id), '{}')
    FROM figure g
      JOIN figure_run r ON r.piece_id = g.run_piece AND r.done
      JOIN figure_grounds ((SELECT array_agg(DISTINCT x.run_piece) FROM figure x WHERE x.fact_id = ANY (facts))) z ON z.piece_id = g.run_piece AND z.ground = r.ground
    WHERE g.fact_id = ANY (facts) AND g.old_because IS NULL);
END
$$;

-- The list for a person: entries that did not pass and cells that gave none, paper by paper. A table that only waits for its second look is nothing for a person yet.
CREATE FUNCTION doubtful_figures (pass text, asked bigint DEFAULT NULL, skip int DEFAULT 0, most int DEFAULT 100)
  RETURNS TABLE (id bigint, hash text, page int, type text, printed text, row_no int, col_no int, why text[])
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  SELECT q.* FROM (
    SELECT g.fact_id, f.proof_hash AS file, f.proof_page AS n, g.type_id, f.printed, g.row_no AS r, g.col_no AS c, g.why
    FROM figure g JOIN fact f ON f.id = g.fact_id
    WHERE g.old_because IS NULL AND NOT g.checked AND f.status = 'proposed' AND (asked IS NULL OR asked = ANY (place_up (g.place_id)))
    UNION ALL
    SELECT NULL, p.hash, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.piece_id), p.type_id, p.printed, p.row_no, p.col_no, ARRAY[p.why]
    FROM figure_gap p
    WHERE NOT p.gone AND p.why <> 'this table waits for its second look' AND (asked IS NULL OR EXISTS (
      SELECT 1 FROM paper_part a WHERE a.id = part_at (p.hash, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.piece_id)) AND asked = ANY (place_up (a.place_id))))) q
  WHERE may_look (me, q.file)
  ORDER BY q.file, q.n, q.r, q.c
  OFFSET GREATEST(skip, 0) LIMIT LEAST(GREATEST(most, 1), 1000);
END
$$;

-- One person may take trust away; giving it needs two (approve_fact). The same cell is not proposed again.
CREATE FUNCTION figure_wrong (pass text, f_id bigint, because text)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text := checker (pass);
BEGIN
  IF COALESCE(length(trim(because)), 0) < 5 THEN
    RAISE EXCEPTION 'say why';
  END IF;
  UPDATE figure SET old_because = 'wrong: ' || because, old_at = now() WHERE fact_id = f_id AND old_because IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no such entry, or it is old already';
  END IF;
  UPDATE fact SET status = 'wrong' WHERE id = f_id;
  PERFORM note_it ('fact', f_id, 'wrong, because: ' || because, me);
  RETURN 'done';
END
$$;

REVOKE EXECUTE ON FUNCTION keep_labels, save_figures, figure_state, figures_in_doubt, ready_figures, figures_stand, doubtful_figures, figure_wrong FROM PUBLIC;

GRANT EXECUTE ON FUNCTION keep_labels, save_figures, figure_state TO forge_worker;

GRANT EXECUTE ON FUNCTION ready_figures, figures_stand, doubtful_figures TO forge_chat;

GRANT EXECUTE ON FUNCTION figure_wrong, doubtful_figures TO forge_checker;
