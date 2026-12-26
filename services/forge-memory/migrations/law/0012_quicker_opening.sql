-- Same answers as before, with less work: every file and every paper is checked once per question, not once per passage,
-- and "who replaced this" is looked up by name instead of walking through all papers.
CREATE OR REPLACE FUNCTION part_standing (p bigint, d date DEFAULT CURRENT_DATE)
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
  up := place_up (x.place_id);
  -- a newer main rule, by the same name or because it says so
  SELECT q.* INTO y
  FROM (
    SELECT s.id FROM paper_part s
    WHERE s.newer IS NULL AND s.role = 'main' AND s.family = x.family AND s.place_id = x.place_id AND part_text_day (s) > part_text_day (x)
    UNION
    SELECT s.id FROM part_replaces r JOIN paper_part s ON s.id = r.part_id
    WHERE r.family = x.family AND s.newer IS NULL AND s.family <> x.family AND s.role IN ('main', 'consolidated') AND s.place_id = ANY (up)
      AND part_start (s) > begins) c
    JOIN paper_part q ON q.id = c.id
  WHERE q.id <> x.id AND part_sure (q) AND part_start (q) <= d
  ORDER BY part_start (q), q.id
  LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT 'replaced', 'replaced by: ' || y.title, begins, part_start (y), y.id;
    RETURN;
  END IF;
  -- the same law, printed again with later changes worked in
  SELECT q.* INTO y
  FROM paper_part q
  WHERE q.newer IS NULL AND q.id <> x.id AND part_sure (q) AND q.role = 'consolidated' AND q.family = x.family AND q.place_id = x.place_id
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

CREATE OR REPLACE FUNCTION open_rules (pass text, ids bigint[], asked bigint, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (id bigint, hash text, page int, spots jsonb, paper text, dated date, heading text, clause text, kind text,
    body text, how text, read_quality real, code text, words text, only_in text, by_person boolean)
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
      a.said_by IS NOT NULL AS person, s.code AS c, s.words AS w
    FROM (SELECT DISTINCT spot.part FROM spot WHERE spot.part IS NOT NULL) q
      JOIN paper_part a ON a.id = q.part
      LEFT JOIN thing t ON t.id = a.place_id
      CROSS JOIN LATERAL part_standing (a.id, d) s
    WHERE a.place_id = ANY (path) OR asked = ANY (place_up (a.place_id)))
  SELECT p.id, g.file, g.n, g.boxes, x.title, x.day, p.heading, p.clause_key, p.kind, p.body, z.how, p.read_quality, x.c, x.w, x.inside_only, x.person
  FROM got g
    JOIN spot s ON s.file = g.file AND s.n = g.n
    JOIN parts x ON x.part = s.part
    JOIN piece p ON p.id = g.piece
    LEFT JOIN page z ON z.reading_id = g.reading AND z.n = g.n;
END
$$;

CREATE OR REPLACE FUNCTION rule_changes (pass text, ids bigint[], d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (for_piece bigint, piece_id bigint, clause text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
BEGIN
  PERFORM who_is (pass);
  RETURN QUERY
  WITH mine AS MATERIALIZED (
    SELECT p.id AS piece, r.hash AS file, p.clause_key AS key
    FROM (SELECT DISTINCT unnest(ids) AS i) u
      JOIN piece p ON p.id = u.i AND p.clause_key IS NOT NULL
      JOIN reading r ON r.id = p.reading_id AND r.live),
  later AS MATERIALIZED (
    SELECT f.file, c.hash AS changer, c.page AS n, c.clause AS touched
    FROM (SELECT DISTINCT mine.file FROM mine) f
      CROSS JOIN LATERAL later_changes (f.file, NULL, d) c
    WHERE c.clause IS NOT NULL),
  hit AS MATERIALIZED (
    SELECT DISTINCT m.piece, l.changer, l.n, l.touched
    FROM mine m JOIN later l ON l.file = m.file AND touches (l.touched, m.key)),
  there AS MATERIALIZED (
    SELECT DISTINCT h.changer, h.n, q.id AS piece
    FROM (SELECT DISTINCT hit.changer, hit.n FROM hit) h
      JOIN reading z ON z.hash = h.changer AND z.live
      JOIN piece q ON q.reading_id = z.id
      JOIN piece_place l ON l.piece_id = q.id AND l.page = h.n)
  SELECT DISTINCT h.piece, t.piece, h.touched
  FROM hit h JOIN there t ON t.changer = h.changer AND t.n = h.n;
END
$$;
