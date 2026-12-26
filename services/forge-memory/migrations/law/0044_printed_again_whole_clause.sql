-- A long clause is cut into several passages: its text, then its table. The search may find the second one, while the later paper prints the first one again.
-- So the pair counts for every passage of that clause, not only for the one with the sentence.
CREATE OR REPLACE FUNCTION printed_later (pass text, ids bigint[], d date DEFAULT CURRENT_DATE)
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
  WITH mine AS MATERIALIZED (
    SELECT DISTINCT p.id AS piece, t.id AS told, r.hash, p.reading_id
    FROM piece p
      JOIN reading r ON r.id = p.reading_id AND r.live
      JOIN piece t ON t.reading_id = p.reading_id AND t.seq BETWEEN p.seq - 6 AND p.seq + 6
        AND (t.id = p.id OR (t.clause_key = p.clause_key AND t.heading IS NOT DISTINCT FROM p.heading))
    WHERE p.id = ANY (ids) AND may_look (me, r.hash))
  SELECT m.piece, a.piece_id, bool_or(a.sure)
  FROM mine m
    JOIN printed_again a ON a.to_piece = m.told
    JOIN piece q ON q.id = a.piece_id
    JOIN reading z ON z.id = q.reading_id AND z.live
    JOIN paper_part l ON l.id = part_at (m.hash, (SELECT min(x.page) FROM piece_place x WHERE x.piece_id = m.told))
    JOIN paper_part c ON c.id = part_at (z.hash, (SELECT min(x.page) FROM piece_place x WHERE x.piece_id = q.id))
    CROSS JOIN LATERAL part_standing (c.id, d) s
  WHERE c.role = 'change' AND s.code = 'change' AND COALESCE(part_text_day (c) > part_text_day (l), TRUE) AND may_look (me, z.hash)
  GROUP BY m.piece, a.piece_id, part_text_day (c)
  ORDER BY 1, part_text_day (c) DESC NULLS LAST, 2;
END
$$;
