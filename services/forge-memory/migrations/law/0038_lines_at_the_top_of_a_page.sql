-- The line that a gazette prints on top of every page ("GOVT. GAZ., SEPTEMBER 10, 2021") stood between the two halves of a table and parted them.
-- Like a title that was printed again it says nothing, so table_run and lead_ins now look past it. It is known by its letters: the same ones stand alone on three pages or more.
CREATE FUNCTION bare_letters (words text)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  SET search_path = public, pg_temp
  AS $$
  SELECT regexp_replace(lower(words), '[0-9०-९[:punct:][:space:]]', '', 'g')
$$;

REVOKE EXECUTE ON FUNCTION bare_letters FROM PUBLIC;

CREATE OR REPLACE FUNCTION is_title_again (reading bigint, n integer)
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
    OR EXISTS (
      SELECT 1 FROM piece q
      WHERE q.reading_id = reading AND q.seq = n AND q.kind NOT IN ('table', 'page') AND length(q.body) <= 160 AND length(bare_letters (q.body)) >= 6
        AND q.body !~* '(table|annex|schedule|appendix|\mnote|\mform\M|तालिका|सारणी|अनुसूची|टिप्पणी)'
        AND (SELECT count(*) FROM (SELECT 1 FROM piece o WHERE o.reading_id = reading AND o.kind NOT IN ('table', 'page') AND length(o.body) <= 160
               AND bare_letters (o.body) = bare_letters (q.body) LIMIT 3) same) = 3)
$$;
