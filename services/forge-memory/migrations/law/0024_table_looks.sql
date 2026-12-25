-- A table read a second time, from the picture of its page, and compared with the words that stand there. It lies beside the piece; the piece is never changed.
-- state: good = two readers or a reader and the page itself agree on every cell. differs = the cells named in "open" are not settled. picture only = look at the page, not at these cells. no table = running text.
CREATE TABLE table_look (
  piece_id bigint PRIMARY KEY REFERENCES piece ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('good', 'differs', 'picture only', 'no table')),
  title text NOT NULL DEFAULT '',
  only_for text NOT NULL DEFAULT '',
  unit text NOT NULL DEFAULT '',
  intro text NOT NULL DEFAULT '',
  notes text[] NOT NULL DEFAULT '{}',
  readers text[] NOT NULL DEFAULT '{}',
  why text NOT NULL DEFAULT '',
  faults text[] NOT NULL DEFAULT '{}',
  part_of bigint REFERENCES piece ON DELETE CASCADE,
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 60000),
  cells jsonb NOT NULL DEFAULT '{}',
  way text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  CHECK (state <> 'good' OR (cardinality(readers) >= 2 AND body <> '' AND coalesce(jsonb_array_length(cells -> 'open'), 0) = 0)),
  CHECK (state <> 'differs' OR body <> ''),
  CHECK (state NOT IN ('differs', 'picture only') OR why <> ''),
  CHECK (part_of IS NULL OR part_of <> piece_id)
);

CREATE INDEX table_look_doubt ON table_look (state, piece_id) WHERE state IN ('differs', 'picture only');

GRANT SELECT, INSERT, UPDATE ON table_look TO forge_worker;

CREATE FUNCTION table_looks (pass text, ids bigint[])
  RETURNS TABLE (piece_id bigint, state text, title text, only_for text, unit text, intro text, notes text[], readers text[], why text, part_of bigint, body text, cells jsonb)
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
  SELECT p.id, k.state, k.title, k.only_for, k.unit, k.intro, k.notes, k.readers, k.why, k.part_of, k.body, k.cells
  FROM (SELECT DISTINCT unnest(ids) AS i) u
    JOIN piece p ON p.id = u.i
    JOIN table_look k ON k.piece_id = p.id
    JOIN reading r ON r.id = p.reading_id AND r.live
  WHERE may_look (me, r.hash);
END
$$;

REVOKE EXECUTE ON FUNCTION table_looks FROM PUBLIC;

GRANT EXECUTE ON FUNCTION table_looks TO forge_chat;

-- The named list of tables that are not settled, paper by paper.
CREATE FUNCTION doubtful_tables (pass text, after_piece bigint DEFAULT 0, most integer DEFAULT 100)
  RETURNS TABLE (piece_id bigint, hash text, page integer, title text, state text, why text)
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
  SELECT p.id, r.hash, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.id), k.title, k.state, k.why
  FROM table_look k
    JOIN piece p ON p.id = k.piece_id
    JOIN reading r ON r.id = p.reading_id AND r.live
  WHERE k.state IN ('differs', 'picture only') AND k.piece_id > after_piece AND may_look (me, r.hash)
  ORDER BY k.piece_id
  LIMIT least(greatest(most, 1), 1000);
END
$$;

REVOKE EXECUTE ON FUNCTION doubtful_tables FROM PUBLIC;

GRANT EXECUTE ON FUNCTION doubtful_tables TO forge_chat;
