-- A table as its drawn lines give it: a figure that stands once beside four rows is written into all four, and a table that goes on over the page keeps its headings.
-- The piece itself is never changed. This copy only holds words that stand in the piece or in the part of the same table before it, and can be made again at any time.
CREATE TABLE filled_table (
  piece_id bigint PRIMARY KEY REFERENCES piece ON DELETE CASCADE,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 60000),
  way text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON filled_table TO forge_worker;

CREATE FUNCTION filled_tables (pass text, ids bigint[])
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
  SELECT p.id, f.body
  FROM (SELECT DISTINCT unnest(ids) AS i) u
    JOIN piece p ON p.id = u.i
    JOIN filled_table f ON f.piece_id = p.id
    JOIN reading r ON r.id = p.reading_id AND r.live
  WHERE may_look (me, r.hash);
END
$$;

REVOKE EXECUTE ON FUNCTION filled_tables FROM PUBLIC;

GRANT EXECUTE ON FUNCTION filled_tables TO forge_chat;
