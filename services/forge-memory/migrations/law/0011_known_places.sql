-- The search side may see which places the library knows and where they lie, nothing more.
CREATE FUNCTION known_places ()
  RETURNS TABLE (id bigint, name text, inside bigint, papers bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT t.id, t.name, i.inside, (SELECT count(*) FROM paper_part p WHERE p.place_id = t.id AND p.stage = 'final')
  FROM thing t
  LEFT JOIN place_in i ON i.place_id = t.id
  WHERE t.kind = 'place'
$$;

REVOKE EXECUTE ON FUNCTION known_places FROM PUBLIC;

GRANT EXECUTE ON FUNCTION known_places TO forge_chat;
