-- A passage that lost its own number (after a table or a chapter heading) still belongs to the last numbered clause before it.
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
    SELECT p.id AS piece, r.hash AS file, COALESCE(p.clause_key, (
      SELECT b.clause_key FROM piece b
      WHERE b.reading_id = p.reading_id AND b.seq < p.seq AND b.clause_key IS NOT NULL
      ORDER BY b.seq DESC LIMIT 1)) AS key
    FROM (SELECT DISTINCT unnest(ids) AS i) u
      JOIN piece p ON p.id = u.i
      JOIN reading r ON r.id = p.reading_id AND r.live),
  later AS MATERIALIZED (
    SELECT f.file, c.hash AS changer, c.page AS n, c.clause AS touched
    FROM (SELECT DISTINCT mine.file FROM mine) f
      CROSS JOIN LATERAL later_changes (f.file, NULL, d) c
    WHERE c.clause IS NOT NULL),
  hit AS MATERIALIZED (
    SELECT DISTINCT m.piece, l.changer, l.n, l.touched
    FROM mine m JOIN later l ON l.file = m.file AND touches (l.touched, m.key)
    WHERE m.key IS NOT NULL),
  there AS MATERIALIZED (
    SELECT DISTINCT h.changer, h.n, q.id AS piece
    FROM (SELECT DISTINCT hit.changer, hit.n FROM hit) h
      JOIN reading z ON z.hash = h.changer AND z.live
      JOIN piece q ON q.reading_id = z.id
      JOIN piece_place l ON l.piece_id = q.id AND l.page = h.n)
  SELECT DISTINCT h.piece, t.piece, h.touched
  FROM hit h JOIN there t ON t.changer = h.changer AND t.n = h.n;
END
$$;

-- The number and name of a table often stand in the text above it. A later paper speaks of "Table 13", so the table must carry it.
CREATE FUNCTION captions (pass text, ids bigint[])
  RETURNS TABLE (piece_id bigint, caption text)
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
  SELECT p.id, left(regexp_replace(btrim(c.found), '\s+', ' ', 'g'), 200)
  FROM (SELECT DISTINCT unnest(ids) AS i) u
    JOIN piece p ON p.id = u.i AND p.kind = 'table'
    JOIN reading r ON r.id = p.reading_id AND r.live
    JOIN piece b ON b.reading_id = p.reading_id AND b.seq = p.seq - 1 AND b.kind <> 'page'
    CROSS JOIN LATERAL (
      SELECT m.found[1] AS found
      FROM regexp_matches(right(b.body, 400), '((?:\mtable|\mannexure|\mschedule|तालिका|सारणी|अनुसूची)[\s.:–—-]*[0-9IVXivx]+[^\n]*(?:\n[^\n]{0,120})?)', 'gi') WITH ORDINALITY AS m (found, n)
      ORDER BY m.n DESC
      LIMIT 1) c
  WHERE may_look (me, r.hash);
END
$$;

REVOKE EXECUTE ON FUNCTION captions FROM PUBLIC;

GRANT EXECUTE ON FUNCTION captions TO forge_chat;
