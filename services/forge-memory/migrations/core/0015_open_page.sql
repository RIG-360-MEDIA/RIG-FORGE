-- The page behind a passage: where the original lies and which pages the passage stands on. Only for someone who may read the file.
CREATE FUNCTION open_page (pass text, pid bigint)
  RETURNS TABLE (hash text, place text, media text, pages int[])
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  SELECT o.hash, o.place, o.media, (SELECT array_agg(DISTINCT l.page ORDER BY l.page) FROM piece_place l WHERE l.piece_id = p.id)
  FROM piece p
    JOIN reading r ON r.id = p.reading_id AND r.live
    JOIN original o ON o.hash = r.hash
  WHERE p.id = pid AND words_ok (o.hash) AND can_file (me, o.hash);
END
$$;

REVOKE EXECUTE ON FUNCTION open_page FROM PUBLIC;

GRANT EXECUTE ON FUNCTION open_page TO forge_chat;
