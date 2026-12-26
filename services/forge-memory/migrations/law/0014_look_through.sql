-- What the chat may look through beside searching: which papers we hold for a place and how each stands, the headings of a paper,
-- the passages of its pages, and passages that hold exact words. Only names, headings and ids come out here. The words of a rule are
-- always opened through open_rules, so its checks of rights, place and standing count for every way of looking.

CREATE FUNCTION may_look (me text[], h text)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT words_ok (h) AND open_ok (h) AND EXISTS (
    SELECT 1 FROM item_version v JOIN item i ON i.id = v.item_id
    WHERE v.hash = h AND v.status <> 'rejected' AND i.deleted_at IS NULL AND can_item (me, i.id))
$$;

-- Drafts, replaced and unsure papers are named too, with their standing: "we hold it, but it does not count" is an answer.
CREATE FUNCTION list_papers (pass text, asked bigint, d date DEFAULT CURRENT_DATE)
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
  SELECT a.id, a.title, t.name, a.place_id, a.role, s.code, s.words, part_text_day (a), a.page_from, a.page_to
  FROM paper_part a
    JOIN thing t ON t.id = a.place_id
    CROSS JOIN LATERAL part_standing (a.id, d) s
  WHERE a.newer IS NULL AND (a.place_id = ANY (path) OR asked = ANY (place_up (a.place_id))) AND may_look (me, a.hash)
  ORDER BY array_position(path, a.place_id) NULLS LAST, t.name, s.code NOT IN ('latest', 'change'), part_text_day (a) DESC NULLS LAST, a.id;
END
$$;

CREATE FUNCTION paper_contents (pass text, p bigint)
  RETURNS TABLE (page int, heading text, clause text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  WITH of_part AS (
    SELECT e.seq, e.heading AS h, e.clause_key AS c, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = e.id) AS n
    FROM paper_part a
      JOIN reading r ON r.hash = a.hash AND r.live
      JOIN piece e ON e.reading_id = r.id
    WHERE a.id = p AND a.newer IS NULL AND may_look (me, a.hash))
  SELECT min(o.n), o.h, min(o.c)
  FROM of_part o
    JOIN paper_part a ON a.id = p AND o.n BETWEEN a.page_from AND a.page_to
  WHERE o.h <> ''
  GROUP BY o.h
  ORDER BY min(o.seq);
END
$$;

-- The passages that stand on these pages of the paper, in the order of the page.
CREATE FUNCTION pieces_on (pass text, p bigint, first_page int, last_page int)
  RETURNS TABLE (piece_id bigint)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  SELECT e.id
  FROM paper_part a
    JOIN reading r ON r.hash = a.hash AND r.live
    JOIN piece e ON e.reading_id = r.id
  WHERE a.id = p AND a.newer IS NULL AND may_look (me, a.hash)
    AND EXISTS (SELECT 1 FROM piece_place l WHERE l.piece_id = e.id
      AND l.page BETWEEN greatest (first_page, a.page_from) AND least (last_page, a.page_to))
  ORDER BY e.seq
  LIMIT 80;
END
$$;

-- Every one of the words must stand in the passage or its heading, exactly as given. Papers that count on that day only.
CREATE FUNCTION pieces_with (pass text, asked bigint, wanted text[], d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (piece_id bigint)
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
  IF COALESCE(cardinality(wanted), 0) = 0 OR EXISTS (SELECT 1 FROM unnest(wanted) w WHERE length(trim(COALESCE(w, ''))) < 2) THEN
    RAISE EXCEPTION 'which words?';
  END IF;
  RETURN QUERY
  WITH counts AS MATERIALIZED (
    SELECT a.id, a.hash, a.page_from, a.page_to, array_position(path, a.place_id) AS near
    FROM paper_part a
      CROSS JOIN LATERAL part_standing (a.id, d) s
    WHERE a.newer IS NULL AND s.code IN ('latest', 'change') AND (a.place_id = ANY (path) OR asked = ANY (place_up (a.place_id)))
      AND may_look (me, a.hash))
  SELECT e.id
  FROM counts c
    JOIN reading r ON r.hash = c.hash AND r.live
    JOIN piece e ON e.reading_id = r.id
  WHERE NOT EXISTS (
      SELECT 1 FROM unnest(wanted) w WHERE position(lower(trim(w)) IN lower(COALESCE(e.heading, '') || ' ' || e.body)) = 0)
    AND EXISTS (SELECT 1 FROM piece_place l WHERE l.piece_id = e.id AND l.page BETWEEN c.page_from AND c.page_to)
  ORDER BY c.near NULLS LAST, c.id, e.seq
  LIMIT 40;
END
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION list_papers, paper_contents, pieces_on, pieces_with TO forge_chat;
