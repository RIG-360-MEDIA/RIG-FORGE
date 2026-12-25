-- "They apply to the whole State excluding the Sampleton Municipal Area": the reader finds such a sentence, and the place gets no rule from that book.
CREATE FUNCTION save_not_in (p bigint, rows_ jsonb)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  x paper_part;
  n int;
BEGIN
  SELECT * INTO x FROM paper_part WHERE id = p AND newer IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no such card, or a newer one exists';
  END IF;
  INSERT INTO part_not_in (part_id, place_id, page, words)
  SELECT DISTINCT ON ((r ->> 'place')::bigint) p, (r ->> 'place')::bigint, (r ->> 'page')::int, left(r ->> 'words', 400)
  FROM jsonb_array_elements(rows_) r
  -- only a place that lies inside the place of the paper can be left out of it
  WHERE (r ->> 'place')::bigint <> x.place_id AND x.place_id = ANY (place_up ((r ->> 'place')::bigint)) AND COALESCE(r ->> 'words', '') <> ''
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    PERFORM part_feed (ARRAY[x.family], ARRAY[x.place_id]);
  END IF;
  RETURN n;
END
$$;

REVOKE EXECUTE ON FUNCTION save_not_in FROM PUBLIC;

GRANT EXECUTE ON FUNCTION save_not_in, place_up TO forge_worker;

-- which town lies in which state, to read
GRANT SELECT ON place_in TO forge_worker;
