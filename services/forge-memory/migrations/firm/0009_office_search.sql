-- The search copy uses the card: the projects of a file (guessed ones too, to find it), a mark for an older version,
-- and the one line of facts that stands in front of each passage.

CREATE OR REPLACE FUNCTION index_extra (h text, pid bigint)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  AS $$
  WITH RECURSIVE up AS (
    SELECT i.id, i.parent_item FROM item_version v JOIN item i ON i.id = v.item_id
    WHERE v.hash = h AND v.status <> 'rejected' AND i.deleted_at IS NULL
    UNION
    SELECT i.id, i.parent_item FROM item i JOIN up ON i.id = up.parent_item),
  things AS (
    SELECT s.thing_id FROM up JOIN item_scope s ON s.item_id = up.id
    UNION
    SELECT o.thing_id FROM up JOIN office_item_project o ON o.item_id = up.id)
  SELECT jsonb_build_object('things', COALESCE((SELECT jsonb_agg(thing_id ORDER BY thing_id) FROM things), '[]'))
    -- older only when every file with these words is an older one; a single current copy keeps it in
    || CASE WHEN (SELECT bool_and(COALESCE(NOT o.newest AND o.sure >= 0.8, FALSE))
                  FROM item_version v JOIN item i ON i.id = v.item_id LEFT JOIN office_version o ON o.item_id = v.item_id
                  WHERE v.hash = h AND v.status <> 'rejected' AND i.deleted_at IS NULL)
       THEN '{"old": true}'::jsonb ELSE '{}'::jsonb END
    || COALESCE((SELECT jsonb_build_object('front', min(c.line)) FROM office_card c JOIN item i ON i.id = c.item_id
                 WHERE c.hash = h AND i.deleted_at IS NULL AND c.line <> '' HAVING count(*) > 0), '{}'::jsonb)
$$;

-- As before, but the text that is put into numbers begins with the line of the card, so its fingerprint does too.
CREATE OR REPLACE FUNCTION index_entries (h text)
  RETURNS TABLE (view_id bigint, piece_id bigint, kind text, look text, body_hash text, fields jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  WITH held AS (
    SELECT array_agg(DISTINCT i.id ORDER BY i.id) AS items,
      array_agg(DISTINCT i.role ORDER BY i.role) AS roles
    FROM item_version v
      JOIN item i ON i.id = v.item_id
    WHERE v.hash = h AND v.status <> 'rejected' AND i.deleted_at IS NULL),
  tops AS (
    WITH RECURSIVE up AS (
      SELECT i.id, i.parent_item FROM item i WHERE i.id IN (SELECT unnest(items) FROM held)
      UNION
      SELECT i.id, i.parent_item FROM item i JOIN up ON i.id = up.parent_item)
    SELECT id FROM up WHERE parent_item IS NULL),
  seen_by AS (
    SELECT COALESCE(array_agg(DISTINCT a.who ORDER BY a.who), '{}') AS who
    FROM item_access a
    WHERE a.item_id IN (SELECT id FROM tops) AND a.allow),
  care_now AS (SELECT ai_limit (h) AS may, open_ok (h) AS open)
  SELECT w.id, p.id, w.kind, w.look,
    CASE WHEN x.f ? 'front' THEN encode(sha256(convert_to((x.f ->> 'front') || E'\n' || w.body, 'UTF8')), 'hex') ELSE w.body_hash END,
    jsonb_build_object('piece', p.id, 'items', held.items, 'roles', held.roles, 'who', seen_by.who, 'lang', COALESCE(w.lang, p.lang),
      'page', (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.id)) || x.f
  FROM reading r
    JOIN piece p ON p.reading_id = r.id
    JOIN view w ON w.piece_id = p.id
    CROSS JOIN LATERAL (SELECT index_extra (h, p.id) AS f) x
    CROSS JOIN held
    CROSS JOIN seen_by
    CROSS JOIN care_now c
  WHERE r.hash = h AND r.live AND held.items IS NOT NULL AND c.open
    AND (c.may = 'describe' OR (c.may = 'quote_only' AND w.kind IN ('text', 'row', 'table')))
$$;

-- The projects a person may see, with their other names and codes, to notice when a question means one.
CREATE FUNCTION my_project_names (pass text)
  RETURNS TABLE (id bigint, ref text, name text, also text[], codes text[])
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY SELECT t.id, t.app_ref, t.name,
    ARRAY(SELECT jsonb_array_elements_text(coalesce(a.data -> 'also_called', '[]'))),
    ARRAY(SELECT jsonb_array_elements_text(coalesce(a.data -> 'codes', '[]')))
  FROM thing t LEFT JOIN office_app_project a ON a.thing_id = t.id
  WHERE t.kind = 'project' AND can_thing (me, t.id) ORDER BY t.id;
END
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION index_entries TO forge_worker;

GRANT EXECUTE ON FUNCTION my_project_names TO forge_chat;
