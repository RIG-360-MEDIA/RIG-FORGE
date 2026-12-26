-- What the chat may ask the library: the places above a place, opened passages with their standing, their later changes,
-- and known drafts by name. The search index only suggests ids; everything is decided again here.

CREATE FUNCTION place_path (p bigint)
  RETURNS bigint[]
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT place_up (p)
$$;

-- only_in: the passage counts only in this place inside the asked one. Codes as in part_standing.
CREATE FUNCTION open_rules (pass text, ids bigint[], asked bigint, d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (id bigint, hash text, page int, spots jsonb, paper text, dated date, heading text, clause text, kind text,
    body text, how text, read_quality real, code text, words text, only_in text, by_person boolean)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
  path bigint[] := place_up (asked);
BEGIN
  IF asked IS NULL THEN
    RAISE EXCEPTION 'which place?';
  END IF;
  RETURN QUERY
  SELECT p.id, r.hash, w.page, w.spots, a.title, part_text_day (a), p.heading, p.clause_key, p.kind, p.body, g.how, p.read_quality,
    s.code, s.words, CASE WHEN a.place_id = ANY (path) THEN NULL ELSE t.name END, a.said_by IS NOT NULL
  FROM piece p
    JOIN reading r ON r.id = p.reading_id AND r.live
    CROSS JOIN LATERAL (
      SELECT min(l.page) AS page, jsonb_agg(jsonb_build_object('page', l.page, 'box', l.box) ORDER BY l.page) AS spots
      FROM piece_place l WHERE l.piece_id = p.id) w
    JOIN paper_part a ON a.id = part_at (r.hash, w.page)
    LEFT JOIN thing t ON t.id = a.place_id
    LEFT JOIN page g ON g.reading_id = r.id AND g.n = w.page
    CROSS JOIN LATERAL part_standing (a.id, d) s
  WHERE p.id = ANY (ids) AND words_ok (r.hash) AND open_ok (r.hash) AND (a.place_id = ANY (path) OR asked = ANY (place_up (a.place_id)))
    AND EXISTS (SELECT 1 FROM item_version v JOIN item i ON i.id = v.item_id
      WHERE v.hash = r.hash AND v.status <> 'rejected' AND i.deleted_at IS NULL AND can_item (me, i.id));
END
$$;

-- For opened passages: the passages of later papers that change the same clause.
CREATE FUNCTION rule_changes (pass text, ids bigint[], d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (for_piece bigint, piece_id bigint, clause text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  PERFORM who_is (pass);
  RETURN QUERY
  SELECT DISTINCT p.id, q.id, c.clause
  FROM piece p
    JOIN reading r ON r.id = p.reading_id AND r.live
    CROSS JOIN LATERAL later_changes (r.hash, p.clause_key, d) c
    JOIN reading z ON z.hash = c.hash AND z.live
    JOIN piece q ON q.reading_id = z.id
    JOIN piece_place l ON l.piece_id = q.id AND l.page = c.page
  WHERE p.id = ANY (ids) AND p.clause_key IS NOT NULL AND c.clause IS NOT NULL;
END
$$;

-- "There is a draft, not used here": only its name, never its words.
CREATE FUNCTION known_drafts (pass text, asked bigint)
  RETURNS TABLE (hash text, title text, dated date, page int)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  SELECT p.hash, p.title, p.dated, p.page_from
  FROM paper_part p
  WHERE p.newer IS NULL AND p.stage = 'draft' AND p.place_id = ANY (place_up (asked)) AND open_ok (p.hash)
    AND EXISTS (SELECT 1 FROM item_version v WHERE v.hash = p.hash AND can_item (me, v.item_id))
    AND NOT EXISTS (
      SELECT 1 FROM paper_part f
      WHERE part_sure (f) AND f.role IN ('main', 'consolidated') AND f.family = p.family AND f.place_id = p.place_id
        AND part_text_day (f) >= p.dated)
  ORDER BY p.dated DESC NULLS LAST;
END
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION place_path, open_rules, rule_changes, known_drafts TO forge_chat;
