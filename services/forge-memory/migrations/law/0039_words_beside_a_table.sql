-- A table often stands in the middle of the passage before it, not under it. Then the last line of the passage ("Cinema halls: the norms shall be as under") belongs to
-- the next table, and this one ("Each plot shall have a minimum size as given below") is named by a line further up. Where it stands on the page decides.
CREATE FUNCTION words_above (words text, passage numeric[], beside numeric[])
  RETURNS text
  LANGUAGE plpgsql
  IMMUTABLE
  SET search_path = public, pg_temp
  AS $$
DECLARE
  part numeric;  -- how far down in the passage the table stands, from 0 to 1
  line text;
  place integer := 0;
  gap numeric;
  best numeric;
  found text;
BEGIN
  IF passage IS NULL OR beside IS NULL OR cardinality(passage) <> 4 OR cardinality(beside) <> 4 OR beside[2] < passage[2] - 2 THEN
    RETURN words;  -- under it, as usual
  END IF;
  IF beside[2] > passage[4] - 2 THEN
    RETURN '';  -- over it: the passage says nothing about the table
  END IF;
  part := greatest(0, passage[4] - beside[4]) / greatest(1, (passage[4] - passage[2]) - (least(beside[4], passage[4]) - beside[2]));
  FOREACH line IN ARRAY string_to_array(words, E'\n') LOOP
    place := place + length(line) + 1;
    gap := abs(least(1, place::numeric / greatest(1, length(words))) - part);
    IF right(btrim(line), 200) ~* '([:：-]\s*$|\m(below|following|under|namely|as given|as per|table)\M|निम्न|नीचे|तालिका|सारणी)' AND (best IS NULL OR gap < best) THEN
      best := gap;
      found := left(words, place - 1);
    END IF;
  END LOOP;
  RETURN coalesce(found, '');
END
$$;

REVOKE EXECUTE ON FUNCTION words_above FROM PUBLIC;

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
  SELECT p.id, regexp_replace(btrim(right(w.words, 600)), '[ \t]+', ' ', 'g')
  FROM (SELECT DISTINCT unnest(ids) AS i) u
    JOIN piece p ON p.id = u.i AND p.kind = 'table'
    JOIN reading r ON r.id = p.reading_id AND r.live
    CROSS JOIN LATERAL (  -- a long table stands in several pieces: the words are above the first one
      SELECT q.id, q.body, q.seq FROM piece q WHERE q.reading_id = p.reading_id AND q.seq BETWEEN p.seq - 6 AND p.seq - 1 AND q.kind NOT IN ('page', 'table') AND NOT is_title_again (q.reading_id, q.seq)
      ORDER BY q.seq DESC LIMIT 1) b
    LEFT JOIN LATERAL (SELECT l.page, l.box FROM piece_place l WHERE l.piece_id = p.id ORDER BY l.page LIMIT 1) t ON true
    LEFT JOIN LATERAL (SELECT l.box, (SELECT count(*) FROM piece_place o WHERE o.piece_id = b.id) AS pages FROM piece_place l WHERE l.piece_id = b.id AND l.page = t.page LIMIT 1) s ON true
    CROSS JOIN LATERAL (SELECT CASE WHEN s.pages = 1 THEN words_above (b.body, s.box, t.box) ELSE b.body END AS words) w
  WHERE may_look (me, r.hash)
    AND NOT EXISTS (SELECT 1 FROM piece q WHERE q.reading_id = p.reading_id AND q.seq > b.seq AND q.seq < p.seq AND q.kind <> 'table' AND NOT is_title_again (q.reading_id, q.seq))
    AND right(btrim(w.words), 200) ~* '([:：-]\s*$|\m(below|following|under|namely|as given|as per|table)\M|निम्न|नीचे|तालिका|सारणी)';
END
$$;
