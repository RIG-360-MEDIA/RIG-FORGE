-- An Act may count from the very day of the ordinance that it replaces, and some Acts print no day at all, only "Act No. 12 of 2018".
-- part_since: the day from which a rule counts, or else the last day of the year in its name. It serves only to put two rules in order where one names the other; no reader is told such a day.
CREATE FUNCTION part_since (p paper_part)
  RETURNS date
  LANGUAGE sql
  STABLE
  SET search_path = public, pg_temp
  AS $$
  SELECT coalesce(part_begins (p), make_date(substring(p.title FROM ',\s*((?:18|19|20)\d\d)\s*$')::int, 12, 31))
$$;

REVOKE ALL ON FUNCTION part_since (paper_part) FROM PUBLIC;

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
      AND (part_begins (s) >= begins OR (begins IS NULL OR part_begins (s) IS NULL) AND strpos (r.words, x.title) > 0 AND part_since (s) > coalesce(part_since (x), '-infinity'))) c
    JOIN paper_part q ON q.id = c.id
  WHERE q.id <> x.id AND part_sure (q) AND part_since (q) <= d AND NOT EXISTS (SELECT 1 FROM paper_gone (q.hash, d))
  ORDER BY part_since (q), q.id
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
