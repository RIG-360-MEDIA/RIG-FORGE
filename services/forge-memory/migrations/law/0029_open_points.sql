-- What nobody has settled about a rulebook: which of two texts counts, a change we do not hold, a court case. Until it is settled the answer says so.
CREATE TABLE open_point (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  place_id bigint NOT NULL REFERENCES thing, -- the state
  kind text NOT NULL CHECK (kind IN ('which_counts', 'missing', 'court', 'reach', 'reading', 'source')),
  weight text NOT NULL CHECK (weight IN ('high', 'middle', 'low')),
  means text NOT NULL CHECK (means <> ''), -- the sentence that stands under the answer
  settle text NOT NULL DEFAULT '', -- what would settle it
  recipe_id bigint NOT NULL REFERENCES recipe,
  settled boolean NOT NULL DEFAULT FALSE,
  UNIQUE (place_id, means)
);

CREATE TABLE open_point_paper (
  point_id bigint NOT NULL REFERENCES open_point,
  hash text NOT NULL,
  PRIMARY KEY (point_id, hash)
);

CREATE INDEX ON open_point_paper (hash);

-- The whole list of one state. A point that is no longer on it is settled; nothing is deleted.
CREATE FUNCTION save_open_points (state bigint, rows_ jsonb, recipe bigint)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  r jsonb;
  i bigint;
  n int := 0;
BEGIN
  UPDATE open_point SET settled = TRUE WHERE place_id = state AND NOT settled;
  FOR r IN SELECT * FROM jsonb_array_elements(rows_) LOOP
    INSERT INTO open_point (place_id, kind, weight, means, settle, recipe_id)
    VALUES (state, r ->> 'kind', r ->> 'weight', r ->> 'means', COALESCE(r ->> 'settle', ''), recipe)
    ON CONFLICT (place_id, means) DO UPDATE SET kind = excluded.kind, weight = excluded.weight, settle = excluded.settle, recipe_id = excluded.recipe_id, settled = FALSE
    RETURNING id INTO i;
    INSERT INTO open_point_paper (point_id, hash)
    SELECT DISTINCT i, h FROM jsonb_array_elements_text(COALESCE(r -> 'papers', '[]')) h
    ON CONFLICT DO NOTHING;
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;

-- What is open about these papers, or about another paper of the same law in the same place. Without papers: what is missing for the state as a whole.
CREATE FUNCTION open_points_for (pass text, files text[], asked bigint, most int DEFAULT 3)
  RETURNS TABLE (hash text, kind text, weight text, means text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF COALESCE(cardinality(files), 0) > 60 THEN
    RAISE EXCEPTION 'too many papers at once';
  END IF;
  RETURN QUERY
  WITH mine AS (
    SELECT DISTINCT a.hash AS file, a.family, a.place_id
    FROM paper_part a
    WHERE a.hash = ANY (files) AND a.newer IS NULL AND may_look (me, a.hash)),
  hit AS (
    SELECT DISTINCT ON (o.id) o.id, m.file, o.kind AS k, o.weight AS w, o.means AS s, l.hash = m.file AS direct
    FROM mine m
      JOIN open_point_paper l ON l.hash = m.file OR EXISTS (
        SELECT 1 FROM paper_part b WHERE b.hash = l.hash AND b.newer IS NULL AND b.family = m.family AND b.place_id = m.place_id)
      JOIN open_point o ON o.id = l.point_id AND NOT o.settled
    ORDER BY o.id, l.hash = m.file DESC
  ),
  of_state AS (
    SELECT o.id, NULL::text, o.kind, o.weight, o.means, FALSE
    FROM open_point o
    WHERE COALESCE(cardinality(files), 0) = 0 AND NOT o.settled AND o.place_id = ANY (place_up (asked)) AND o.kind = 'missing'
      AND NOT EXISTS (SELECT 1 FROM open_point_paper l WHERE l.point_id = o.id))
  SELECT x.file, x.k, x.w, x.s
  FROM (SELECT * FROM hit UNION ALL SELECT * FROM of_state) x
  ORDER BY array_position(ARRAY['high', 'middle', 'low'], x.w), x.direct DESC, x.id
  LIMIT least(greatest(most, 1), 20);
END
$$;

REVOKE ALL ON open_point, open_point_paper FROM PUBLIC;

GRANT SELECT ON open_point, open_point_paper TO forge_worker, forge_checker, forge_tester;

REVOKE EXECUTE ON FUNCTION save_open_points, open_points_for FROM PUBLIC;

GRANT EXECUTE ON FUNCTION save_open_points TO forge_worker;

GRANT EXECUTE ON FUNCTION open_points_for TO forge_chat;
