-- Names that stand in the papers of a place. A person writes a town in Hindi or with a slip, and our model may put it into the wrong state:
-- the papers know better, because the rules of a state name its towns. Only single words with a capital letter that never stand in small
-- letters, from papers that everyone may open.

CREATE TABLE name_in_papers (
  word text NOT NULL CHECK (char_length(word) BETWEEN 4 AND 40),
  place_id bigint NOT NULL REFERENCES thing (id),
  times int NOT NULL CHECK (times > 0),
  PRIMARY KEY (word, place_id)
);

CREATE FUNCTION count_names ()
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  n int;
BEGIN
  DELETE FROM name_in_papers;
  WITH body AS (
    SELECT DISTINCT ON (e.id) e.id, a.place_id, e.body
    FROM paper_part a
      JOIN reading r ON r.hash = a.hash AND r.live
      JOIN piece e ON e.reading_id = r.id
      JOIN piece_place l ON l.piece_id = e.id AND l.page BETWEEN a.page_from AND a.page_to
    WHERE a.newer IS NULL AND words_ok (a.hash) AND open_ok (a.hash)
    ORDER BY e.id, a.id
  ),
  word AS (
    SELECT b.place_id, m[1] AS w, count(*) AS n
    FROM body b, regexp_matches(b.body, '\m([A-Za-z][a-z]{3,39})\M', 'g') m
    GROUP BY 1, 2
  )
  INSERT INTO name_in_papers (word, place_id, times)
  SELECT w.w, w.place_id, w.n
  FROM word w
  WHERE w.w ~ '^[A-Z]' AND NOT EXISTS (SELECT 1 FROM word s WHERE s.w = lower(w.w));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;

CREATE FUNCTION names_in_papers ()
  RETURNS TABLE (word text, place bigint, times int)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT word, place_id, times FROM name_in_papers
$$;

REVOKE ALL ON name_in_papers FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION count_names, names_in_papers FROM PUBLIC;
GRANT EXECUTE ON FUNCTION count_names TO forge_worker;
GRANT EXECUTE ON FUNCTION names_in_papers TO forge_chat;

SELECT count_names ();
