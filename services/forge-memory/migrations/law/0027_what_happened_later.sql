-- What happened to a paper after it was issued: withdrawn, stopped by a court (all of it or some clauses), the stop lifted, a start on a later day.
-- Sorted by AI from the papers and lists of the collectors, like the cards; a status signed by two people still wins. A withdrawn rule replaces nothing: the older one counts again.
CREATE TABLE paper_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hash text NOT NULL REFERENCES original,
  kind text NOT NULL CHECK (kind IN ('withdrawn', 'stopped', 'stop_over', 'starts')),
  on_day date NOT NULL CHECK (on_day BETWEEN '1850-01-01' AND '2100-01-01'),
  clauses text[] CHECK (cardinality(clauses) > 0), -- empty: the whole paper
  words text NOT NULL CHECK (length(words) BETWEEN 5 AND 400),
  source text NOT NULL CHECK (length(source) >= 5), -- the paper, page or list that says so
  recipe_id bigint NOT NULL REFERENCES recipe,
  at timestamptz NOT NULL DEFAULT now(),
  dropped boolean NOT NULL DEFAULT FALSE,
  CHECK (kind IN ('stopped', 'stop_over') OR clauses IS NULL)
);

CREATE INDEX ON paper_event (hash) WHERE NOT dropped;

CREATE TRIGGER no_loss
  BEFORE DELETE OR TRUNCATE ON paper_event
  FOR EACH STATEMENT
  EXECUTE FUNCTION no_loss ();

-- Is the whole paper out of use on this day? The last thing that happened decides.
CREATE FUNCTION paper_gone (h text, d date)
  RETURNS TABLE (kind text, on_day date, words text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT q.kind, q.on_day, CASE q.kind WHEN 'withdrawn' THEN 'withdrawn' ELSE 'stopped by a court' END || ' on ' || q.on_day || ': ' || q.words
  FROM (
    SELECT e.* FROM paper_event e
    WHERE e.hash = h AND NOT e.dropped AND e.clauses IS NULL AND e.kind <> 'starts' AND e.on_day <= d
    ORDER BY e.on_day DESC, e.id DESC LIMIT 1) q
  WHERE q.kind IN ('withdrawn', 'stopped')
$$;

CREATE FUNCTION part_begins (x paper_part)
  RETURNS date
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT COALESCE((SELECT e.on_day FROM paper_event e WHERE e.hash = x.hash AND NOT e.dropped AND e.kind = 'starts' ORDER BY e.id DESC LIMIT 1), part_start (x))
$$;

-- One clause a court has stopped, while the rest of the paper counts. In a changing paper the clause is the one it alters.
CREATE FUNCTION clause_stopped (h text, pid bigint, key text, d date)
  RETURNS TABLE (words text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT 'stopped by a court on ' || e.on_day || ': ' || e.words
  FROM paper_event e
    CROSS JOIN LATERAL unnest(e.clauses) c
  WHERE e.hash = h AND NOT e.dropped AND e.kind = 'stopped' AND e.on_day <= d
    AND NOT EXISTS (SELECT 1 FROM paper_event o WHERE o.hash = h AND NOT o.dropped AND o.kind = 'stop_over' AND o.on_day BETWEEN e.on_day AND d AND (o.clauses IS NULL OR c = ANY (o.clauses)))
    AND (touches (c, key) OR EXISTS (SELECT 1 FROM change_tie t WHERE t.piece_id = pid AND (t.kind || ' ' || t.number = c OR t.kind = 'clause' AND touches (c, t.number))))
  ORDER BY e.on_day DESC, e.id DESC
  LIMIT 1
$$;

-- All events of one paper at once, from the lists of the collectors. The old ones are kept, marked as dropped.
CREATE FUNCTION save_events (h text, events jsonb, recipe bigint)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  families text[];
  spots bigint[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('paper_event' || h));
  UPDATE paper_event SET dropped = TRUE WHERE hash = h AND NOT dropped;
  INSERT INTO paper_event (hash, kind, on_day, clauses, words, source, recipe_id)
  SELECT h, x ->> 'kind', (x ->> 'on_day')::date,
    (SELECT array_agg(CASE WHEN c ~ '^(table|schedule|annexure|appendix|form) ' THEN c ELSE tidy_clause (c) END) FROM jsonb_array_elements_text(x -> 'clauses') c), x ->> 'words', x ->> 'source', recipe
  FROM jsonb_array_elements(events) x;
  SELECT array_agg(DISTINCT f), array_agg(DISTINCT s) INTO families, spots
  FROM (
    SELECT p.family AS f, p.place_id AS s FROM paper_part p WHERE p.hash = h AND p.newer IS NULL
    UNION ALL
    SELECT r.family, p.place_id FROM part_replaces r JOIN paper_part p ON p.id = r.part_id WHERE p.hash = h AND p.newer IS NULL) q;
  PERFORM part_feed (families, spots);
  INSERT INTO index_job (hash, why) VALUES (h, 'paper card');
  RETURN jsonb_array_length(events);
END
$$;

CREATE OR REPLACE FUNCTION part_standing_by_cards (p bigint, d date DEFAULT CURRENT_DATE)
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
  up bigint[];
  gone record;
BEGIN
  SELECT * INTO x FROM paper_part WHERE id = p AND newer IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  begins := part_begins (x);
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
  up := place_up (x.place_id);
  -- what happened to the paper itself, or for a change to the rule it belongs to
  SELECT * INTO gone FROM paper_gone (x.hash, d);
  IF NOT FOUND AND x.role = 'change' THEN
    SELECT g.kind, g.on_day, 'the rule it changes was ' || g.words AS words INTO gone
    FROM (
      SELECT s.hash FROM paper_part s
      WHERE s.newer IS NULL AND s.role IN ('main', 'consolidated') AND s.family = x.family AND s.place_id = x.place_id AND part_sure (s) AND part_text_day (s) <= part_text_day (x)
        AND NOT EXISTS (SELECT 1 FROM paper_gone (s.hash, part_text_day (x))) -- a change made after a withdrawal belongs to the rule that counted then
      ORDER BY part_text_day (s) DESC, s.id DESC LIMIT 1) m
      CROSS JOIN LATERAL paper_gone (m.hash, d) g;
  END IF;
  IF FOUND THEN
    RETURN QUERY SELECT gone.kind, gone.words, begins, gone.on_day, NULL::bigint;
    RETURN;
  END IF;
  -- a newer main rule, by the same name or because it says so
  SELECT q.* INTO y
  FROM (
    SELECT s.id FROM paper_part s
    WHERE s.newer IS NULL AND s.role = 'main' AND s.family = x.family AND s.place_id = x.place_id AND part_text_day (s) > part_text_day (x)
    UNION
    SELECT s.id FROM part_replaces r JOIN paper_part s ON s.id = r.part_id
    WHERE r.family = x.family AND s.newer IS NULL AND s.family <> x.family AND s.role IN ('main', 'consolidated') AND s.place_id = ANY (up)
      AND part_begins (s) > begins) c
    JOIN paper_part q ON q.id = c.id
  WHERE q.id <> x.id AND part_sure (q) AND part_begins (q) <= d AND NOT EXISTS (SELECT 1 FROM paper_gone (q.hash, d))
  ORDER BY part_begins (q), q.id
  LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT 'replaced', 'replaced by: ' || y.title, begins, part_begins (y), y.id;
    RETURN;
  END IF;
  -- the same law, printed again with later changes worked in
  SELECT q.* INTO y
  FROM paper_part q
  WHERE q.newer IS NULL AND q.id <> x.id AND part_sure (q) AND q.role = 'consolidated' AND q.family = x.family AND q.place_id = x.place_id
    AND part_begins (q) <= d AND NOT EXISTS (SELECT 1 FROM paper_gone (q.hash, d))
    AND CASE WHEN x.role = 'change' THEN part_text_day (q) >= part_text_day (x) ELSE part_text_day (q) > part_text_day (x) END
  ORDER BY part_text_day (q) DESC, q.id
  LIMIT 1;
  IF FOUND THEN
    IF x.role = 'change' THEN
      RETURN QUERY SELECT 'worked_in', 'already worked into: ' || y.title, begins, part_begins (y), y.id;
    ELSE
      RETURN QUERY SELECT 'older_text', 'a newer text of the same law is here: ' || y.title, begins, part_begins (y), y.id;
    END IF;
    RETURN;
  END IF;
  -- a court stopped the rule that took its place: which of the two counts is for a person to say
  SELECT q.title, g.words INTO gone
  FROM (
    SELECT s.id FROM paper_part s WHERE s.newer IS NULL AND s.role = 'main' AND s.family = x.family AND s.place_id = x.place_id AND part_text_day (s) > part_text_day (x)
    UNION
    SELECT s.id FROM part_replaces r JOIN paper_part s ON s.id = r.part_id WHERE r.family = x.family AND s.newer IS NULL AND s.family <> x.family AND s.place_id = ANY (up)) c
    JOIN paper_part q ON q.id = c.id
    CROSS JOIN LATERAL paper_gone (q.hash, d) g
  WHERE q.id <> x.id AND part_sure (q) AND part_begins (q) <= d AND g.kind = 'stopped'
  LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT 'not_sure', 'its successor ' || gone.title || ' was ' || gone.words || '; whether this older rule counts again is open', begins, NULL::date, NULL::bigint;
    RETURN;
  END IF;
  IF part_text_day (x) IS NULL AND EXISTS (
    SELECT 1 FROM paper_part q
    WHERE q.newer IS NULL AND q.id <> x.id AND part_sure (q) AND q.role IN ('main', 'consolidated') AND q.family = x.family
      AND q.place_id = x.place_id) THEN
    RETURN QUERY SELECT 'not_sure', 'it has no date, so it cannot be put in order with the others', begins, NULL::date, NULL::bigint;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM paper_part q
    WHERE q.newer IS NULL AND q.id <> x.id AND q.family = x.family AND q.place_id = x.place_id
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

-- "Sample Rules, 2025" in a note, and that rule was withdrawn since: same name and same year.
CREATE FUNCTION note_is_over (said text, d date)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT EXISTS (
    SELECT 1
    FROM paper_event e JOIN paper_part q ON q.hash = e.hash AND q.newer IS NULL AND q.role IN ('main', 'consolidated')
    WHERE e.kind = 'withdrawn' AND NOT e.dropped AND e.on_day <= d AND q.family = tidy_family (said)
      AND COALESCE(substring(said from '(?:19|20)\d\d'), '') IN ('', substring(q.title from '(?:19|20)\d\d'), left(q.dated::text, 4))
      AND EXISTS (SELECT 1 FROM paper_gone (e.hash, d) g WHERE g.kind = 'withdrawn'))
$$;

-- The standing by the cards, then what the notes say. A note that names a law which is itself withdrawn no longer takes the older paper away.
CREATE OR REPLACE FUNCTION part_standing (p bigint, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (code text, words text, from_day date, to_day date, by_part bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT CASE WHEN s.code NOT IN ('latest', 'change') OR n.kind IS NULL THEN s.code WHEN n.kind = 'replaced' THEN 'replaced' ELSE 'not_sure' END,
    CASE WHEN s.code NOT IN ('latest', 'change') OR n.kind IS NULL THEN s.words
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
    SELECT a.id AS part, a.title, part_text_day (a) AS day, CASE WHEN a.place_id = ANY (path) THEN NULL ELSE t.name END AS inside_only,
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

REVOKE ALL ON paper_event FROM PUBLIC;

GRANT SELECT ON paper_event TO forge_worker, forge_checker, forge_tester;

REVOKE EXECUTE ON FUNCTION paper_gone, part_begins, clause_stopped, save_events, note_is_over FROM PUBLIC;

GRANT EXECUTE ON FUNCTION save_events TO forge_worker;
