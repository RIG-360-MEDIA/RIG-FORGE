-- The passages of a paper that say where, and for which buildings, it counts. With them an answer can be held against the place that was asked about.
-- Only ids come out; the words are opened through open_rules like everything else.

CREATE FUNCTION pieces_on_extent (pass text, files text[])
  RETURNS TABLE (hash text, piece_id bigint)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF COALESCE(cardinality(files), 0) > 6 THEN
    RAISE EXCEPTION 'too many papers at once';
  END IF;
  RETURN QUERY
  SELECT f.h, e.id
  FROM (SELECT DISTINCT unnest(files) AS h) f
    CROSS JOIN LATERAL (
      SELECT x.id
      FROM reading r
        JOIN piece x ON x.reading_id = r.id
      WHERE r.hash = f.h AND r.live AND x.kind <> 'page'
        AND (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = x.id) <= 30
        AND x.body ~* '\m(apply|applies|applicable|extends?)\M.{0,40}\m(to|in|within|only|throughout|for)\M|shall come into force in|लागू|विस्तार'
      ORDER BY (COALESCE(x.heading, '') || ' ' || left(x.body, 120)) ~* '\m(extent|applicab\w*|application|short title|jurisdiction)\M|विस्तार|संक्षिप्त नाम' DESC, x.seq
      LIMIT 3) e
  WHERE may_look (me, f.h);
END
$$;

REVOKE EXECUTE ON FUNCTION pieces_on_extent FROM PUBLIC;

GRANT EXECUTE ON FUNCTION pieces_on_extent TO forge_chat;
