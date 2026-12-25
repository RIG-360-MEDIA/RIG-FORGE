-- Who asks for the filled copy of a table gets the second look when it is settled, with a mark in each open cell. For "picture only" there is no such copy: table_looks says why.
CREATE OR REPLACE FUNCTION filled_tables (pass text, ids bigint[])
  RETURNS TABLE (piece_id bigint, body text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  SELECT p.id, coalesce(k.body, f.body)
  FROM (SELECT DISTINCT unnest(ids) AS i) u
    JOIN piece p ON p.id = u.i
    JOIN reading r ON r.id = p.reading_id AND r.live
    LEFT JOIN table_look k ON k.piece_id = p.id AND k.state IN ('good', 'differs')
    LEFT JOIN filled_table f ON f.piece_id = p.id
  WHERE coalesce(k.body, f.body) IS NOT NULL AND may_look (me, r.hash);
END
$$;
