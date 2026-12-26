-- What is known about a paper beside its card. replaced: another law took its place, but that law is not here as a main text.
-- maybe_replaced: a later edition with the same name exists. warning: something the reader of an answer must be told.
CREATE TABLE part_note (
  part_id bigint NOT NULL REFERENCES paper_part,
  kind text NOT NULL CHECK (kind IN ('replaced', 'maybe_replaced', 'warning')),
  words text NOT NULL CHECK (words <> ''),
  PRIMARY KEY (part_id, kind, words)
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
  INSERT INTO part_note (part_id, kind, words)
  SELECT DISTINCT i, r ->> 'kind', left (trim(r ->> 'words'), 400)
  FROM jsonb_array_elements(COALESCE(x -> 'notes', '[]')) r
  WHERE trim(r ->> 'words') <> '';
  RETURN i;
END
$$;

-- A person who decides that a paper counts has seen that it may be replaced; what is known for sure and every warning stay.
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
      FROM part_not_in n WHERE n.part_id = p),
    'notes', (SELECT COALESCE(jsonb_agg(to_jsonb (o)), '[]') FROM part_note o WHERE o.part_id = p AND o.kind <> 'maybe_replaced')), x.recipe_id, me);
  UPDATE paper_part SET newer = i WHERE id = p;
  PERFORM note_it ('paper_part', i, new_stage || ', because: ' || why, me);
  PERFORM part_feed (array_append((SELECT array_agg(family) FROM part_replaces WHERE part_id = i), x.family), ARRAY[x.place_id]);
  INSERT INTO index_job (hash, why) VALUES (x.hash, 'paper card');
  RETURN 'done';
END
$$;

ALTER FUNCTION part_standing (bigint, date) RENAME TO part_standing_by_cards;

-- The standing by the cards, then what the notes say. A note can only take a paper away or add a warning, never bring one back.
CREATE FUNCTION part_standing (p bigint, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (code text, words text, from_day date, to_day date, by_part bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT CASE WHEN s.code NOT IN ('latest', 'change') OR n.kind IS NULL THEN s.code WHEN n.kind = 'replaced' THEN 'replaced' ELSE 'not_sure' END,
    CASE WHEN s.code NOT IN ('latest', 'change') OR n.kind IS NULL THEN s.words
      WHEN n.kind = 'replaced' THEN 'replaced by: ' || n.words ELSE 'a later edition exists: ' || n.words END || COALESCE('; warning: ' || w.words, ''),
    s.from_day, s.to_day, s.by_part
  FROM part_standing_by_cards (p, d) s
    LEFT JOIN LATERAL (SELECT k.kind, k.words FROM part_note k WHERE k.part_id = p AND k.kind <> 'warning' ORDER BY k.kind DESC, k.words LIMIT 1) n ON TRUE
    LEFT JOIN LATERAL (SELECT string_agg(k.words, ' ' ORDER BY k.words) AS words FROM part_note k WHERE k.part_id = p AND k.kind = 'warning') w ON TRUE
$$;

REVOKE ALL ON part_note FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION add_part, person_says, part_standing, part_standing_by_cards FROM PUBLIC;
GRANT SELECT ON part_note TO forge_worker, forge_checker, forge_tester;
GRANT EXECUTE ON FUNCTION part_standing TO forge_worker, forge_checker;
GRANT EXECUTE ON FUNCTION person_says TO forge_checker;
