-- What a table is for often stands only in the sentence above it: "With bought rights two more floors may be built, with these setbacks:". The table never comes without it.
CREATE FUNCTION lead_ins (pass text, ids bigint[])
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
      SELECT q.body, q.seq FROM piece q WHERE q.reading_id = p.reading_id AND q.seq BETWEEN p.seq - 6 AND p.seq - 1 AND q.kind NOT IN ('page', 'table')
      ORDER BY q.seq DESC LIMIT 1) b
  WHERE may_look (me, r.hash)
    AND NOT EXISTS (SELECT 1 FROM piece q WHERE q.reading_id = p.reading_id AND q.seq > b.seq AND q.seq < p.seq AND q.kind <> 'table')
    AND right(btrim(b.body), 200) ~* '([:：-]\s*$|\m(below|following|under|namely|as given|as per|table)\M|निम्न|नीचे|तालिका|सारणी)';
END
$$;

REVOKE EXECUTE ON FUNCTION lead_ins FROM PUBLIC;

GRANT EXECUTE ON FUNCTION lead_ins TO forge_chat;
