-- A later paper that names no clause in a way a program understands often prints the sentence of the rule again, with its new figure. Those pairs are kept here, apart from
-- the instructions (change_tie): they say "may change it", or "changes it" when the paper also cites the rule and the clause has the same number.
-- They hang on the live reading, as all links do: read.again writes them after reading.
CREATE TABLE printed_again (
  piece_id bigint NOT NULL REFERENCES piece ON DELETE CASCADE,
  to_piece bigint NOT NULL REFERENCES piece ON DELETE CASCADE,
  shared int NOT NULL CHECK (shared > 0), -- so many rows of four words stand in both
  sure boolean NOT NULL,
  PRIMARY KEY (piece_id, to_piece)
);

CREATE INDEX ON printed_again (to_piece);

REVOKE ALL ON printed_again FROM PUBLIC;

GRANT SELECT ON printed_again TO forge_worker, forge_checker, forge_tester;

CREATE FUNCTION save_printed_again (h text, pairs jsonb)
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
    SELECT 1 FROM jsonb_array_elements(pairs) x LEFT JOIN piece p ON p.id = (x ->> 'piece')::bigint AND p.reading_id = live_one WHERE p.id IS NULL) THEN
    RAISE EXCEPTION 'a link starts in another paper';
  END IF;
  DELETE FROM printed_again a USING piece p WHERE p.id = a.piece_id AND p.reading_id = live_one;
  INSERT INTO printed_again (piece_id, to_piece, shared, sure)
  SELECT (x ->> 'piece')::bigint, p.id, (x ->> 'shared')::int, (x ->> 'sure')::boolean
  FROM jsonb_array_elements(pairs) x JOIN piece p ON p.id = (x ->> 'to')::bigint
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS made = ROW_COUNT;
  RETURN made;
END
$$;

-- For passages of a rule: the passages of later papers in force that print them again.
CREATE FUNCTION printed_later (pass text, ids bigint[], d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (for_piece bigint, piece_id bigint, sure boolean)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF COALESCE(cardinality(ids), 0) > 200 THEN
    RAISE EXCEPTION 'too many passages at once';
  END IF;
  RETURN QUERY
  SELECT a.to_piece, a.piece_id, a.sure
  FROM printed_again a
    JOIN piece m ON m.id = a.to_piece
    JOIN reading r ON r.id = m.reading_id AND r.live
    JOIN piece q ON q.id = a.piece_id
    JOIN reading z ON z.id = q.reading_id AND z.live
    JOIN paper_part l ON l.id = part_at (r.hash, (SELECT min(x.page) FROM piece_place x WHERE x.piece_id = m.id))
    JOIN paper_part c ON c.id = part_at (z.hash, (SELECT min(x.page) FROM piece_place x WHERE x.piece_id = q.id))
    CROSS JOIN LATERAL part_standing (c.id, d) s
  WHERE a.to_piece = ANY (ids) AND c.role = 'change' AND s.code = 'change' AND COALESCE(part_text_day (c) > part_text_day (l), TRUE)
    AND may_look (me, r.hash) AND may_look (me, z.hash)
  ORDER BY 1, part_text_day (c) DESC NULLS LAST, 2;
END
$$;

REVOKE EXECUTE ON FUNCTION save_printed_again, printed_later FROM PUBLIC;

GRANT EXECUTE ON FUNCTION save_printed_again TO forge_worker;

GRANT EXECUTE ON FUNCTION printed_later TO forge_chat;
