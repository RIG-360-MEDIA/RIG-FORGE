-- A paper of the state that says "not in this town" is listed for that town as not counting there. Before, the list said "latest" and the
-- pages then opened empty, because the words of a rule are checked against the town as well.

CREATE OR REPLACE FUNCTION list_papers (pass text, asked bigint, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (part bigint, title text, of_place text, place bigint, role text, code text, words text, dated date, first_page int, last_page int)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
DECLARE
  me text[] := who_is (pass);
  path bigint[] := place_up (asked);
BEGIN
  IF asked IS NULL THEN
    RAISE EXCEPTION 'which place?';
  END IF;
  RETURN QUERY
  SELECT a.id, a.title, t.name, a.place_id, a.role, CASE WHEN o.away THEN 'not_here' ELSE s.code END,
    CASE WHEN o.away THEN 'the paper itself says that it does not count in this place' ELSE s.words END, part_text_day (a), a.page_from, a.page_to
  FROM paper_part a
    JOIN thing t ON t.id = a.place_id
    CROSS JOIN LATERAL part_standing (a.id, d) s
    CROSS JOIN LATERAL (SELECT places_left_out (a.id) && path AS away) o
  WHERE a.newer IS NULL AND (a.place_id = ANY (path) OR asked = ANY (place_up (a.place_id))) AND may_look (me, a.hash)
  ORDER BY array_position(path, a.place_id) NULLS LAST, t.name, o.away, s.code NOT IN ('latest', 'change'), part_text_day (a) DESC NULLS LAST, a.id;
END
$$;
