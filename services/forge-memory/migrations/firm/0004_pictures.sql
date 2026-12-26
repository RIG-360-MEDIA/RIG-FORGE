-- Pictures of the office drive: a small copy, how it looks (numbers of a picture model), and the entry of its folder, which decides who may see it.

CREATE TABLE picture (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  place text NOT NULL UNIQUE,  -- server and path, as in item_place
  folder text NOT NULL,        -- place of the entry of its folder ("Pictures in this folder")
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  name text NOT NULL,
  taken date,
  changed date NOT NULL,
  wide int NOT NULL CHECK (wide > 0),
  high int NOT NULL CHECK (high > 0),
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'seen', 'private')),
  small bytea,
  meaning bytea,
  model text,
  added_at timestamptz NOT NULL DEFAULT now(),
  CHECK (CASE state WHEN 'new' THEN small IS NOT NULL AND meaning IS NULL WHEN 'seen' THEN small IS NOT NULL AND meaning IS NOT NULL AND model IS NOT NULL
    ELSE small IS NULL AND meaning IS NULL END)
);

CREATE INDEX picture_new ON picture (id) WHERE state = 'new';

COMMENT ON COLUMN picture.state IS 'new: nobody has looked at it, it is shown to nobody. private: it looks like an identity or bank paper; only its place is kept, so that it is not fetched again.';

ALTER TABLE picture ENABLE ROW LEVEL SECURITY;

ALTER TABLE picture ALTER COLUMN small SET STORAGE EXTERNAL;

CREATE POLICY loader_all ON picture TO forge_loader USING (TRUE) WITH CHECK (TRUE);

GRANT SELECT (id, place) ON picture TO forge_loader;

-- Keep one picture, or its new content. TRUE when something changed; then it has to be looked at again.
CREATE FUNCTION keep_picture (its_place text, its_folder text, its_hash text, its_name text, its_taken date, its_changed date, its_wide int, its_high int, its_small bytea)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  INSERT INTO picture AS p (place, folder, hash, name, taken, changed, wide, high, small)
  VALUES (its_place, its_folder, its_hash, its_name, its_taken, its_changed, its_wide, its_high, its_small)
  ON CONFLICT (place) DO UPDATE SET folder = excluded.folder, hash = excluded.hash, name = excluded.name, taken = excluded.taken, changed = excluded.changed,
    wide = excluded.wide, high = excluded.high, small = excluded.small, state = 'new', meaning = NULL, model = NULL
  WHERE p.hash <> excluded.hash;
  RETURN FOUND;
END
$$;

-- The one rule of who may see a picture: whoever may see the entry of its folder, and only after it was looked at.
-- It takes no whole row: that would read the picture itself just to look at its folder.
CREATE FUNCTION may_see_folder (me text[], f text)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  AS $$
  SELECT EXISTS (
    SELECT 1 FROM item_place l JOIN source s ON s.id = l.source_id AND s.kind = 'office_drive'
    WHERE l.source_key = f AND l.gone_at IS NULL AND can_item (me, l.item_id))
$$;

CREATE FUNCTION open_pictures (pass text, ids bigint[])
  RETURNS TABLE (id bigint, hash text, place text, name text, taken date, changed date, wide int, high int)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY SELECT p.id, p.hash, p.place, p.name, p.taken, p.changed, p.wide, p.high FROM picture p WHERE p.id = ANY (ids) AND p.state = 'seen' AND may_see_folder (me, p.folder);
END
$$;

-- Pictures whose name or folder holds one of these words; those with the most of them.
CREATE FUNCTION pictures_named (pass text, words text[], most int DEFAULT 3000)
  RETURNS TABLE (id bigint, held int)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  WITH hit AS (
    SELECT p.id AS i, p.folder AS f, (SELECT count(*)::int FROM unnest(words[1:12]) w WHERE position(lower(w) IN lower(p.place)) > 0) AS n
    FROM picture p WHERE p.state = 'seen'),
  mine AS MATERIALIZED (SELECT d.f FROM (SELECT DISTINCT h.f FROM hit h WHERE h.n > 0) d WHERE may_see_folder (me, d.f)),
  best AS (SELECT h.i, h.n, max(h.n) OVER () AS top FROM hit h JOIN mine ON mine.f = h.f WHERE h.n > 0)
  SELECT b.i, b.n FROM best b WHERE b.n = b.top ORDER BY b.i DESC LIMIT least(most, 5000);
END
$$;

CREATE FUNCTION small_picture (pass text, one bigint)
  RETURNS bytea
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN (SELECT p.small FROM picture p WHERE p.id = one AND p.state = 'seen' AND may_see_folder (me, p.folder));
END
$$;

-- For the one that looks at them.
CREATE FUNCTION pictures_to_see (most int)
  RETURNS TABLE (id bigint, small bytea)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT p.id, p.small FROM picture p WHERE p.state = 'new' ORDER BY p.id LIMIT least(most, 500)
$$;

CREATE FUNCTION picture_seen (one bigint, looks bytea, by_model text, is_private boolean)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  UPDATE picture SET state = CASE WHEN is_private THEN 'private' ELSE 'seen' END, small = CASE WHEN is_private THEN NULL ELSE small END,
    meaning = CASE WHEN is_private THEN NULL ELSE looks END, model = by_model WHERE id = one AND state = 'new'
$$;

-- What the search copy should hold: numbers and who may see it, no name.
CREATE FUNCTION pictures_seen (after bigint, most int)
  RETURNS TABLE (id bigint, meaning bytea, model text, who text[])
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT p.id, p.meaning, p.model, ARRAY(SELECT DISTINCT a.who FROM item_place l JOIN source s ON s.id = l.source_id AND s.kind = 'office_drive'
    JOIN item_access a ON a.item_id = l.item_id AND a.allow WHERE l.source_key = p.folder AND l.gone_at IS NULL ORDER BY a.who)
  FROM picture p WHERE p.state = 'seen' AND p.id > after ORDER BY p.id LIMIT least(most, 2000)
$$;

-- No program deletes rows by itself; pictures that left the drive, or have other rights than their folder now, go through here.
CREATE FUNCTION pictures_out (ids bigint[])
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  n int;
BEGIN
  DELETE FROM picture WHERE id = ANY (ids);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION open_pictures, pictures_named, small_picture TO forge_chat;

GRANT EXECUTE ON FUNCTION pictures_to_see, picture_seen, pictures_seen TO forge_worker;

GRANT EXECUTE ON FUNCTION pictures_out, keep_picture TO forge_loader;
