-- A change of the rules of 2019 is no change of the rules of 2011, though both have one name. Where both titles say a year, it must be the same one.
CREATE FUNCTION law_year (p bigint)
  RETURNS text
  LANGUAGE sql
  STABLE
  SET search_path = public, pg_temp
  AS $$
  SELECT substring(split_part(title, ': ' || role, 1) FROM '(?:19|20)\d\d(?!-\d\d-\d\d)') FROM paper_part WHERE id = p
$$;

CREATE FUNCTION same_edition (one bigint, other bigint)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SET search_path = public, pg_temp
  AS $$
  SELECT COALESCE(law_year (one) = law_year (other), TRUE)
$$;

CREATE OR REPLACE FUNCTION rule_changes (pass text, ids bigint[], d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (for_piece bigint, piece_id bigint, clause text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
BEGIN
  PERFORM who_is (pass);
  RETURN QUERY
  WITH mine AS MATERIALIZED (
    SELECT p.id AS piece, r.hash AS file,
      -- "10" inside Annexure IX is not rule 10; a passage there answers to its annexure only
      CASE WHEN p.heading ~* '(^|> )\W*(annexures?|appendix|schedule|form|परिशिष्ट|अनुसूची|अनुलग्नक|प्ररूप)\W{0,6}(no\.?\W{0,3})?([ivx]+|[a-z]|[0-9०-९]+)\M' THEN NULL
      ELSE COALESCE(p.clause_key, (
        SELECT b.clause_key FROM piece b
        WHERE b.reading_id = p.reading_id AND b.seq < p.seq AND b.clause_key IS NOT NULL
        ORDER BY b.seq DESC LIMIT 1)) END AS key,
      a.id AS part, a.family, a.place_id AS place, a.role, part_text_day (a) AS day
    FROM (SELECT DISTINCT unnest(ids) AS i) u
      JOIN piece p ON p.id = u.i
      JOIN reading r ON r.id = p.reading_id AND r.live
      JOIN paper_part a ON a.id = part_at (r.hash, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.id))
    WHERE a.role IN ('main', 'consolidated', 'change')),
  laws AS MATERIALIZED (
    SELECT DISTINCT m.part, m.family, m.place, m.day FROM mine m),
  changer AS MATERIALIZED (
    SELECT l.part, c.id, c.hash, c.page_from, z.id AS reading,
      EXISTS (SELECT 1 FROM change_tie t JOIN piece q ON q.id = t.piece_id WHERE q.reading_id = z.id) AS tied
    FROM laws l
      JOIN paper_part c ON c.newer IS NULL AND c.role = 'change' AND c.family = l.family AND c.place_id = l.place AND c.id <> l.part
      JOIN reading z ON z.hash = c.hash AND z.live
      CROSS JOIN LATERAL part_standing (c.id, d) s
    WHERE s.code = 'change' AND COALESCE(part_text_day (c) > l.day, TRUE)
      AND (same_edition (l.part, c.id) OR EXISTS (  -- the change cites this other edition itself
        SELECT 1 FROM piece q JOIN change_tie t ON t.piece_id = q.id JOIN change_tie_to x ON x.tie_id = t.id JOIN piece m ON m.id = x.to_piece JOIN reading n ON n.id = m.reading_id
        WHERE q.reading_id = z.id AND n.hash = (SELECT o.hash FROM paper_part o WHERE o.id = l.part)))),
  own AS MATERIALIZED (
    SELECT m.piece, m.part, 'clause'::text AS kind, m.key AS number FROM mine m WHERE m.role <> 'change' AND m.key IS NOT NULL
    UNION
    SELECT m.piece, m.part, t.kind, t.number FROM mine m JOIN change_tie t ON t.piece_id = m.piece WHERE m.role = 'change'),
  ties AS MATERIALIZED (
    SELECT c.part, t.id, t.piece_id AS piece, t.kind, t.number, t.said, l.page
    FROM changer c JOIN piece q ON q.reading_id = c.reading JOIN change_tie t ON t.piece_id = q.id
      CROSS JOIN LATERAL (SELECT min(x.page) AS page FROM piece_place x WHERE x.piece_id = q.id) l
    WHERE c.tied AND part_at (c.hash, l.page) = c.id),
  old_way AS MATERIALIZED (
    SELECT DISTINCT m.piece, c.reading, t.page AS n, t.clause AS touched
    FROM mine m JOIN changer c ON c.part = m.part AND NOT c.tied JOIN part_touch t ON t.part_id = c.id
    WHERE m.role <> 'change' AND m.key IS NOT NULL AND touches (t.clause, m.key))
  SELECT o.piece, t.piece, t.said
  FROM own o JOIN ties t ON t.part = o.part AND t.kind = o.kind AND CASE WHEN o.kind = 'clause' THEN touches (t.number, o.number) ELSE t.number = o.number END
  UNION
  SELECT m.piece, t.piece, t.said
  FROM mine m JOIN change_tie_to x ON x.to_piece = m.piece JOIN ties t ON t.id = x.tie_id AND t.part = m.part
  WHERE t.kind <> 'clause'
  UNION
  SELECT w.piece, q.id, w.touched
  FROM old_way w JOIN piece q ON q.reading_id = w.reading JOIN piece_place l ON l.piece_id = q.id AND l.page = w.n;
END
$$;

CREATE OR REPLACE FUNCTION later_changes (h text, clause text, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (hash text, page int, clause text, action text, title text, dated date)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT c.hash, COALESCE(t.page, c.page_from), t.clause, COALESCE(t.action, 'unknown'), c.title, c.dated
  FROM paper_part m
    JOIN paper_part c ON c.newer IS NULL AND c.role = 'change' AND c.family = m.family AND c.place_id = m.place_id
    LEFT JOIN part_touch t ON t.part_id = c.id
    CROSS JOIN LATERAL part_standing (c.id, d) s
  WHERE m.hash = later_changes.h AND m.newer IS NULL AND m.role IN ('main', 'consolidated') AND s.code = 'change'
    AND COALESCE(part_text_day (c) > part_text_day (m), TRUE)
    AND same_edition (m.id, c.id)
    AND (t.clause IS NULL OR later_changes.clause IS NULL OR touches (t.clause, later_changes.clause))
  ORDER BY c.dated, t.page
$$;

REVOKE EXECUTE ON FUNCTION law_year, same_edition FROM PUBLIC;
