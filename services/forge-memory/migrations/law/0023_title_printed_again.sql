-- A long table repeats its title on every page. That title is not the sentence above the table: "Table 17 shall be substituted" stands before the first part.
CREATE FUNCTION is_title_again (reading bigint, n integer)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SET search_path = public, pg_temp
  AS $$
  SELECT
    EXISTS (
      SELECT 1 FROM piece q JOIN piece t ON t.reading_id = q.reading_id AND t.seq = q.seq - 1 AND t.kind = 'table'
      WHERE q.reading_id = reading AND q.seq = n AND q.kind <> 'table' AND length(btrim(q.body)) BETWEEN 1 AND 200
        AND starts_with (regexp_replace(lower(t.body), '\s', '', 'g'), regexp_replace(lower(q.body), '\s', '', 'g')))
$$;

REVOKE EXECUTE ON FUNCTION is_title_again FROM PUBLIC;

CREATE OR REPLACE FUNCTION lead_ins (pass text, ids bigint[])
  RETURNS TABLE (piece_id bigint, words text)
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
  SELECT p.id, regexp_replace(btrim(right(b.body, 600)), '[ \t]+', ' ', 'g')
  FROM (SELECT DISTINCT unnest(ids) AS i) u
    JOIN piece p ON p.id = u.i AND p.kind = 'table'
    JOIN reading r ON r.id = p.reading_id AND r.live
    CROSS JOIN LATERAL (  -- a long table stands in several pieces: the words are above the first one
      SELECT q.body, q.seq FROM piece q WHERE q.reading_id = p.reading_id AND q.seq BETWEEN p.seq - 6 AND p.seq - 1 AND q.kind NOT IN ('page', 'table') AND NOT is_title_again (q.reading_id, q.seq)
      ORDER BY q.seq DESC LIMIT 1) b
  WHERE may_look (me, r.hash)
    AND NOT EXISTS (SELECT 1 FROM piece q WHERE q.reading_id = p.reading_id AND q.seq > b.seq AND q.seq < p.seq AND q.kind <> 'table' AND NOT is_title_again (q.reading_id, q.seq))
    AND right(btrim(b.body), 200) ~* '([:：-]\s*$|\m(below|following|under|namely|as given|as per|table)\M|निम्न|नीचे|तालिका|सारणी)';
END
$$;
