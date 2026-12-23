-- Office files at the door: the passage with its page, its box, its project and how good the copy is. One call, one check of rights.

-- What the search copy holds besides the core fields: the projects (and other things) a file belongs to.
CREATE OR REPLACE FUNCTION index_extra (h text, pid bigint)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  AS $$
  WITH RECURSIVE up AS (
    SELECT i.id, i.parent_item FROM item_version v JOIN item i ON i.id = v.item_id
    WHERE v.hash = h AND v.status <> 'rejected' AND i.deleted_at IS NULL
    UNION
    SELECT i.id, i.parent_item FROM item i JOIN up ON i.id = up.parent_item)
  SELECT jsonb_build_object('things', COALESCE(jsonb_agg(DISTINCT s.thing_id ORDER BY s.thing_id), '[]'))
  FROM up JOIN item_scope s ON s.item_id = up.id
$$;

CREATE FUNCTION open_office (pass text, ids bigint[], d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (id bigint, hash text, page int, spots jsonb, title text, dated date, heading text, clause text, kind text, body text,
    how text, state text, item bigint, type_id text, projects text)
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
  SELECT p.id, r.hash, w.page, w.spots, s.title,
    (SELECT max(v.file_date)::date FROM item_version v WHERE v.item_id = s.item_id AND v.hash = r.hash),
    p.heading, p.clause_key, p.kind, p.body, z.how, s.state, s.item_id, i.type_id,
    (WITH RECURSIVE up AS (
        SELECT a.id, a.parent_item FROM item a WHERE a.id = s.item_id
        UNION
        SELECT a.id, a.parent_item FROM item a JOIN up ON a.id = up.parent_item)
      SELECT string_agg(DISTINCT t.name, ', ') FROM up JOIN item_scope c ON c.item_id = up.id JOIN thing t ON t.id = c.thing_id
      WHERE t.kind = 'project' AND can_thing (me, t.id))
  FROM (SELECT DISTINCT unnest(ids) AS n) u
    JOIN piece p ON p.id = u.n
    JOIN reading r ON r.id = p.reading_id AND r.live
    CROSS JOIN LATERAL state_of (me, r.hash, p.id, d) s
    JOIN item i ON i.id = s.item_id
    CROSS JOIN LATERAL (
      SELECT min(l.page) AS page, jsonb_agg(jsonb_build_object('page', l.page, 'box', l.box) ORDER BY l.page) AS spots
      FROM piece_place l WHERE l.piece_id = p.id) w
    LEFT JOIN page z ON z.reading_id = r.id AND z.n = w.page
  WHERE words_ok (r.hash);
END
$$;

-- The projects a person may see, to turn "the villa in the north" or an app number into the right one.
CREATE FUNCTION my_projects (pass text)
  RETURNS TABLE (id bigint, name text, app_ref text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY SELECT t.id, t.name, t.app_ref FROM thing t WHERE t.kind = 'project' AND can_thing (me, t.id) ORDER BY t.name, t.id;
END
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION open_office, my_projects TO forge_chat;
