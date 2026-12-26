-- What a reading model proposed and words on the pages proved about the place of an instruction. It is kept by the words of the instruction, not by the number of a
-- piece: a new reading of the paper does not lose it. "result" also holds what the tie was before. Nothing is deleted; "dropped" takes a whole run back.
CREATE TABLE tie_read (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hash text NOT NULL REFERENCES original,
  name text NOT NULL,
  result jsonb NOT NULL CHECK (result ->> 'how' LIKE 'read|%' AND result ? 'was'),
  by_whom text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  dropped boolean NOT NULL DEFAULT FALSE
);

CREATE INDEX ON tie_read (name, id) WHERE NOT dropped;

CREATE TRIGGER no_loss
  BEFORE DELETE OR TRUNCATE ON tie_read
  FOR EACH STATEMENT
  EXECUTE FUNCTION no_loss ();

REVOKE ALL ON tie_read FROM PUBLIC;

GRANT SELECT ON tie_read TO forge_worker, forge_checker, forge_tester;

GRANT INSERT (hash, name, result, by_whom), UPDATE (dropped) ON tie_read TO forge_worker;

-- By what a tie is known: "number|words", "read|number" ...
ALTER TABLE change_tie ADD COLUMN how text NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION save_links (h text, points jsonb, ties jsonb)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  live_one bigint;
  made int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('links' || h));
  SELECT id INTO live_one FROM reading WHERE hash = h AND live;
  IF live_one IS NULL THEN
    RAISE EXCEPTION 'this paper is not read yet';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (SELECT (x ->> 'piece')::bigint AS i FROM jsonb_array_elements(points) x UNION SELECT (x ->> 'piece')::bigint FROM jsonb_array_elements(ties) x) q
      LEFT JOIN piece p ON p.id = q.i AND p.reading_id = live_one
    WHERE p.id IS NULL) THEN
    RAISE EXCEPTION 'a link starts in another paper';
  END IF;
  DELETE FROM refers f USING piece p WHERE p.id = f.from_piece AND p.reading_id = live_one;
  DELETE FROM change_tie t USING piece p WHERE p.id = t.piece_id AND p.reading_id = live_one;
  INSERT INTO refers (from_piece, said, to_item, to_clause)
  SELECT DISTINCT ON ((x ->> 'piece')::bigint, left(x ->> 'said', 200)) (x ->> 'piece')::bigint, left(x ->> 'said', 200), (x ->> 'item')::bigint, x ->> 'label'
  FROM jsonb_array_elements(points) x;
  GET DIAGNOSTICS made = ROW_COUNT;
  INSERT INTO refers_to (from_piece, said, to_piece, place, other_paper)
  SELECT (x ->> 'piece')::bigint, left(x ->> 'said', 200), (t ->> 0)::bigint, min((t ->> 1)::int), COALESCE((x ->> 'other')::boolean, FALSE)
  FROM jsonb_array_elements(points) x CROSS JOIN LATERAL jsonb_array_elements(x -> 'to') t
    JOIN piece p ON p.id = (t ->> 0)::bigint
  GROUP BY 1, 2, 3, 5
  ON CONFLICT DO NOTHING;
  WITH new AS (
    INSERT INTO change_tie (piece_id, kind, number, action, said, certain, how)
    SELECT DISTINCT ON ((x ->> 'piece')::bigint, x ->> 'kind', x ->> 'number') (x ->> 'piece')::bigint, x ->> 'kind', x ->> 'number', x ->> 'action', left(x ->> 'said', 200), COALESCE((x ->> 'certain')::boolean, FALSE), COALESCE(x ->> 'how', '')
    FROM jsonb_array_elements(ties) x
    RETURNING id, piece_id, kind, number)
  INSERT INTO change_tie_to (tie_id, to_piece)
  SELECT DISTINCT n.id, p.id
  FROM jsonb_array_elements(ties) x
    JOIN new n ON n.piece_id = (x ->> 'piece')::bigint AND n.kind = x ->> 'kind' AND n.number = x ->> 'number'
    CROSS JOIN LATERAL jsonb_array_elements_text(x -> 'to') t
    JOIN piece p ON p.id = t::bigint;
  RETURN made + jsonb_array_length(ties);
END
$$;
