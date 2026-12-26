-- A table that runs over a page turn is stored in several pieces, and only the first one has its title and headings. Whoever finds one of them needs the others:
-- the tables right before and right after, with nothing between them but a title that was printed again. Whether they are one table is decided by who reads this (search/torn.py).
CREATE FUNCTION table_run (pass text, ids bigint[])
  RETURNS TABLE (for_piece bigint, piece_id bigint, step int, page_from int, page_to int, body text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF COALESCE(cardinality(ids), 0) > 400 THEN
    RAISE EXCEPTION 'too many passages at once';
  END IF;
  RETURN QUERY
  SELECT e.id, x.id, (x.seq - e.seq)::int, w.lowest, w.highest, coalesce(k.body, f.body, x.body)
  FROM (SELECT DISTINCT unnest(ids) AS i) u
    JOIN piece e ON e.id = u.i AND e.kind = 'table'
    JOIN reading r ON r.id = e.reading_id AND r.live
    JOIN piece x ON x.reading_id = e.reading_id AND x.seq BETWEEN e.seq - 6 AND e.seq + 6 AND x.kind = 'table'
    CROSS JOIN LATERAL (SELECT min(l.page)::int AS lowest, max(l.page)::int AS highest FROM piece_place l WHERE l.piece_id = x.id) w
    LEFT JOIN table_look k ON k.piece_id = x.id AND k.state IN ('good', 'differs')
    LEFT JOIN filled_table f ON f.piece_id = x.id
  WHERE may_look (me, r.hash)
    AND NOT EXISTS (
      SELECT 1 FROM piece q WHERE q.reading_id = e.reading_id AND q.seq > least(e.seq, x.seq) AND q.seq < greatest(e.seq, x.seq)
        AND q.kind NOT IN ('table', 'page') AND NOT is_title_again (q.reading_id, q.seq))
  ORDER BY e.id, x.seq;
END
$$;

REVOKE EXECUTE ON FUNCTION table_run FROM PUBLIC;

GRANT EXECUTE ON FUNCTION table_run TO forge_chat;
