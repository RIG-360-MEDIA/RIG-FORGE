-- A later paper changes this rule, and we could not find which clause it means. rule_changes stays silent then: the number stands nowhere in the main text, or the
-- change is of a table or an annexure we could not find. The reader must hear of it all the same. One row for each such paper: its first instruction of that kind.
CREATE FUNCTION unplaced_changes (pass text, ids bigint[], d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (for_piece bigint, piece_id bigint, places int)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
BEGIN
  PERFORM who_is (pass);
  IF COALESCE(cardinality(ids), 0) > 200 THEN
    RAISE EXCEPTION 'too many passages at once';
  END IF;
  RETURN QUERY
  WITH mine AS MATERIALIZED (
    SELECT p.id AS piece, a.id AS part, r.id AS reading, a.family, a.place_id AS place, a.page_from, a.page_to, part_text_day (a) AS day
    FROM (SELECT DISTINCT unnest(ids) AS i) u
      JOIN piece p ON p.id = u.i
      JOIN reading r ON r.id = p.reading_id AND r.live
      JOIN paper_part a ON a.id = part_at (r.hash, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.id))
    WHERE a.role IN ('main', 'consolidated')),
  laws AS MATERIALIZED (
    SELECT DISTINCT m.part, m.reading, m.family, m.place, m.day FROM mine m),
  keys AS MATERIALIZED (
    SELECT DISTINCT l.part, p.clause_key AS key FROM laws l JOIN piece p ON p.reading_id = l.reading WHERE p.clause_key IS NOT NULL),
  changer AS MATERIALIZED (
    SELECT l.part, c.id, c.hash, z.id AS reading
    FROM laws l
      JOIN paper_part c ON c.newer IS NULL AND c.role = 'change' AND c.family = l.family AND c.place_id = l.place AND c.id <> l.part
      JOIN reading z ON z.hash = c.hash AND z.live
      CROSS JOIN LATERAL part_standing (c.id, d) s
    WHERE s.code = 'change' AND COALESCE(part_text_day (c) > l.day, TRUE) AND same_edition (l.part, c.id)),
  lost AS MATERIALIZED (
    SELECT c.part, c.id AS change, t.piece_id AS piece, q.seq
    FROM changer c
      JOIN piece q ON q.reading_id = c.reading
      JOIN change_tie t ON t.piece_id = q.id AND t.action <> 'new_text'
    WHERE NOT EXISTS (SELECT 1 FROM change_tie_to x WHERE x.tie_id = t.id)
      AND part_at (c.hash, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = q.id)) = c.id
      AND NOT (t.kind = 'clause' AND EXISTS (SELECT 1 FROM keys k WHERE k.part = c.part AND touches (t.number, k.key)))
    UNION ALL
    -- a changing paper in which no instruction at all was recognised, and whose card names no clause of this rule
    SELECT c.part, c.id, q.id, q.seq
    FROM changer c
      JOIN paper_part a ON a.id = c.id
      CROSS JOIN LATERAL (
        SELECT p.id, p.seq FROM piece p JOIN piece_place l ON l.piece_id = p.id
        WHERE p.reading_id = c.reading AND l.page BETWEEN a.page_from AND a.page_to ORDER BY p.seq LIMIT 1) q
    WHERE NOT EXISTS (SELECT 1 FROM change_tie t JOIN piece p ON p.id = t.piece_id WHERE p.reading_id = c.reading)
      AND NOT EXISTS (SELECT 1 FROM part_touch t JOIN keys k ON k.part = c.part AND touches (t.clause, k.key) WHERE t.part_id = c.id)),
  papers AS (
    SELECT l.part, l.change, (array_agg(l.piece ORDER BY l.seq))[1] AS piece, count(*)::int AS n FROM lost l GROUP BY 1, 2)
  SELECT m.piece, w.piece, w.n
  FROM mine m JOIN papers w ON w.part = m.part JOIN paper_part c ON c.id = w.change
  ORDER BY m.piece, part_text_day (c) DESC NULLS LAST, w.piece;
END
$$;

REVOKE EXECUTE ON FUNCTION unplaced_changes FROM PUBLIC;

GRANT EXECUTE ON FUNCTION unplaced_changes TO forge_chat;
