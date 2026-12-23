-- The passage that comes right after another one in the same paper. "Buildings shall be regulated as under:" is worth nothing without
-- the table below it. Only ids come out; the words are opened through open_rules like everything else.

CREATE FUNCTION pieces_after (pass text, ids bigint[])
  RETURNS TABLE (for_piece bigint, piece_id bigint)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF COALESCE(cardinality(ids), 0) > 40 THEN
    RAISE EXCEPTION 'too many passages at once';
  END IF;
  RETURN QUERY
  SELECT e.id, n.id
  FROM piece e
    JOIN reading r ON r.id = e.reading_id AND r.live
    CROSS JOIN LATERAL (
      SELECT x.id FROM piece x WHERE x.reading_id = e.reading_id AND x.seq > e.seq AND x.kind <> 'page' ORDER BY x.seq LIMIT 1) n
  WHERE e.id = ANY (ids) AND may_look (me, r.hash);
END
$$;

REVOKE EXECUTE ON FUNCTION pieces_after FROM PUBLIC;

GRANT EXECUTE ON FUNCTION pieces_after TO forge_chat;
