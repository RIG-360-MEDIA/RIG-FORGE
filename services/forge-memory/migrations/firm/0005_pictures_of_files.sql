-- The small picture out of a drawing, a model or a film hangs on that file. The search copy learns what kind of file each picture comes from,
-- and a file that was found by its words can show its picture.

DROP FUNCTION pictures_seen (bigint, int);

CREATE FUNCTION pictures_seen (after bigint, most int)
  RETURNS TABLE (id bigint, meaning bytea, model text, who text[], ending text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT p.id, p.meaning, p.model, ARRAY(SELECT DISTINCT a.who FROM item_place l JOIN source s ON s.id = l.source_id AND s.kind = 'office_drive'
    JOIN item_access a ON a.item_id = l.item_id AND a.allow WHERE l.source_key = p.folder AND l.gone_at IS NULL ORDER BY a.who),
    lower(substring(p.name FROM '\.([^.]+)$'))
  FROM picture p WHERE p.state = 'seen' AND p.id > after ORDER BY p.id LIMIT least(most, 2000)
$$;

CREATE INDEX picture_hash ON picture (hash);

CREATE FUNCTION pictures_of (pass text, hashes text[])
  RETURNS TABLE (id bigint, hash text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY SELECT p.id, p.hash FROM picture p WHERE p.hash = ANY (hashes[1:200]) AND p.state = 'seen' AND may_see_folder (me, p.folder);
END
$$;

REVOKE EXECUTE ON FUNCTION pictures_seen, pictures_of FROM PUBLIC;

GRANT EXECUTE ON FUNCTION pictures_seen TO forge_worker;

GRANT EXECUTE ON FUNCTION pictures_of TO forge_chat;
