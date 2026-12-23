-- When a paper gets a new card, the place and the law in front of its search entries may be wrong. The worker may then take the
-- old entries of the reading in use away and make them again, in one step. Nothing else can be deleted this way.
CREATE FUNCTION drop_views (h text)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  n int;
BEGIN
  DELETE FROM VIEW w
  USING piece p, reading r
  WHERE p.id = w.piece_id AND r.id = p.reading_id AND r.live AND r.hash = h AND w.kind IN ('text', 'row', 'table');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;

REVOKE EXECUTE ON FUNCTION drop_views FROM PUBLIC;

GRANT EXECUTE ON FUNCTION drop_views TO forge_worker;
