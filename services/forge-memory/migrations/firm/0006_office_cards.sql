-- A card for every office file: what it is, its drawing details, its figures. Every value says where it came from and how sure it is.
-- Below 0.8 a value is a guess and is never shown as a fact. Nothing here gives anyone a right: a card is read only by who may read the file.

-- Files of kinds that are neither read nor told one by one are told in one entry of their folder.
UPDATE prop_def SET choices = choices || '{list}'::text[] WHERE item_type = 'office.file' AND name = 'kind';

INSERT INTO format (id, label, endings, state) VALUES ('list', 'Other files of a folder', '{}', 'store_only') ON CONFLICT DO NOTHING;

CREATE TABLE office_card (
  item_id bigint PRIMARY KEY REFERENCES item ON DELETE CASCADE,
  hash text NOT NULL,
  line text NOT NULL DEFAULT '',  -- stands in front of each passage in the search copy; facts only
  built_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ON office_card (hash);

-- The card program asks for the places of one file at a time.
CREATE INDEX ON item_place (item_id);

CREATE TABLE office_field (
  item_id bigint NOT NULL REFERENCES office_card ON DELETE CASCADE,
  name text NOT NULL,
  value text NOT NULL CHECK (length(value) BETWEEN 1 AND 200),
  source text NOT NULL CHECK (source IN ('name', 'folder', 'title block', 'letter head', 'inside a zip', 'words inside', 'drive list', 'fingerprint',
    'program', 'app list', 'a person', 'ai guess', 'from the folder')),
  quote text NOT NULL DEFAULT '',  -- the words a model took the value from
  sure real NOT NULL CHECK (sure BETWEEN 0 AND 1),
  page int,
  guess boolean GENERATED ALWAYS AS (sure < 0.8 OR source IN ('ai guess', 'from the folder')) STORED,
  PRIMARY KEY (item_id, name)
);

-- The files that are alive and open to somebody: only those get a card.
CREATE FUNCTION office_alive (i bigint)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SET search_path = public, pg_temp
  AS $$
  SELECT EXISTS (SELECT 1 FROM item t WHERE t.id = i AND t.type_id = 'office.file' AND t.deleted_at IS NULL)
    AND EXISTS (SELECT 1 FROM item_access a WHERE a.item_id = i AND a.allow)
$$;

-- What the program that writes the cards reads, some files at a time.
CREATE FUNCTION card_input (after bigint, most int)
  RETURNS TABLE (item bigint, title text, kind text, folder text, hash text, changed timestamptz, bytes bigint, place text, places bigint, copies bigint,
    pages jsonb, not_read bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
  SELECT i.id, i.title, i.details ->> 'kind', coalesce(i.details ->> 'folder', ''), v.hash, v.file_date, o.bytes, o.place,
    (SELECT count(*) FROM item_place p WHERE p.item_id = i.id AND p.gone_at IS NULL),
    (SELECT count(DISTINCT x.item_id) FROM item_version x WHERE x.hash = v.hash AND office_alive (x.item_id)),
    (SELECT coalesce(jsonb_agg(jsonb_build_array(q.page, q.body) ORDER BY q.seq), '[]') FROM (
       SELECT c.seq, c.body, coalesce((SELECT min(l.page) FROM piece_place l WHERE l.piece_id = c.id), 1) AS page
       FROM reading r JOIN piece c ON c.reading_id = r.id WHERE r.hash = v.hash AND r.live ORDER BY c.seq LIMIT 8) q),
    (SELECT count(*) FROM reading r JOIN page g ON g.reading_id = r.id WHERE r.hash = v.hash AND r.live AND g.how = 'not_read')
  FROM item i
    CROSS JOIN LATERAL (SELECT n.hash, n.file_date FROM item_version n WHERE n.item_id = i.id AND n.status <> 'rejected' ORDER BY n.id DESC LIMIT 1) v
    JOIN original o ON o.hash = v.hash
  WHERE i.id > after AND office_alive (i.id)
  ORDER BY i.id LIMIT least(most, 2000)
$$;

-- One card, whole. TRUE when the line in front of its passages changed; then the file is put into the search copy again.
CREATE FUNCTION card_write (i bigint, h text, said text, fields jsonb)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  before text;
BEGIN
  IF NOT office_alive (i) THEN
    RETURN FALSE;
  END IF;
  SELECT line INTO before FROM office_card WHERE item_id = i;
  INSERT INTO office_card (item_id, hash, line) VALUES (i, h, said)
  ON CONFLICT (item_id) DO UPDATE SET hash = excluded.hash, line = excluded.line, built_at = now();
  DELETE FROM office_field WHERE item_id = i;
  INSERT INTO office_field (item_id, name, value, source, sure, page, quote)
  SELECT i, f ->> 'name', f ->> 'value', f ->> 'source', (f ->> 'sure')::real, (f ->> 'page')::int, coalesce(f ->> 'quote', '') FROM jsonb_array_elements(fields) f;
  IF coalesce(before, '') <> said THEN
    PERFORM index_again(ARRAY[h], 'card');
    RETURN TRUE;
  END IF;
  RETURN FALSE;
END
$$;

-- Cards of files that are gone, or that nobody may open any more, are taken away. No program deletes rows by itself.
CREATE FUNCTION cards_purge ()
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  n int;
BEGIN
  DELETE FROM office_card c WHERE NOT office_alive (c.item_id);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;

-- The card of a file, for a person who may read the file.
CREATE FUNCTION office_card_of (pass text, ids bigint[])
  RETURNS TABLE (item bigint, name text, value text, source text, sure real, guess boolean, page int, quote text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY SELECT f.item_id, f.name, f.value, f.source, f.sure, f.guess, f.page, f.quote
  FROM office_field f WHERE f.item_id = ANY (ids[1:200]) AND can_item (me, f.item_id)
  ORDER BY f.item_id, f.name;
END
$$;

-- What a model on our own server said, kept apart so that writing the cards again does not lose it. Kept by fingerprint: copies share it.
-- Every answer has the words it was taken from; a program checked that they stand in the file or its path.
CREATE TABLE office_ai (
  hash text NOT NULL,
  name text NOT NULL,
  value text NOT NULL,
  quote text NOT NULL,
  sure real NOT NULL CHECK (sure BETWEEN 0 AND 0.75),
  PRIMARY KEY (hash, name)
);

CREATE TABLE office_ai_folder (
  folder text NOT NULL,
  name text NOT NULL,
  value text NOT NULL,
  quote text NOT NULL,
  sure real NOT NULL CHECK (sure BETWEEN 0 AND 0.75),
  PRIMARY KEY (folder, name)
);

-- What has been asked, also when nothing came of it.
CREATE TABLE office_ai_asked (
  key text PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION ai_write (h text, fields jsonb)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  INSERT INTO office_ai (hash, name, value, quote, sure)
  SELECT h, f ->> 'name', f ->> 'value', f ->> 'quote', (f ->> 'sure')::real FROM jsonb_array_elements(fields) f
  ON CONFLICT (hash, name) DO UPDATE SET value = excluded.value, quote = excluded.quote, sure = excluded.sure;
  INSERT INTO office_ai_asked (key) VALUES (h) ON CONFLICT (key) DO UPDATE SET at = now()
$$;

CREATE FUNCTION ai_folder_write (f text, fields jsonb)
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  INSERT INTO office_ai_folder (folder, name, value, quote, sure)
  SELECT f, x ->> 'name', x ->> 'value', x ->> 'quote', (x ->> 'sure')::real FROM jsonb_array_elements(fields) x
  ON CONFLICT (folder, name) DO UPDATE SET value = excluded.value, quote = excluded.quote, sure = excluded.sure;
  INSERT INTO office_ai_asked (key) VALUES (f) ON CONFLICT (key) DO UPDATE SET at = now()
$$;

CREATE FUNCTION ai_answers ()
  RETURNS TABLE (hash text, name text, value text, sure real, quote text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT a.hash, a.name, a.value, a.sure, a.quote FROM office_ai a
$$;

CREATE FUNCTION ai_folders ()
  RETURNS TABLE (folder text, name text, value text, sure real, quote text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT a.folder, a.name, a.value, a.sure, a.quote FROM office_ai_folder a
$$;

CREATE FUNCTION ai_asked ()
  RETURNS TABLE (key text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT a.key FROM office_ai_asked a
$$;

-- The small picture of a drawing or model, if we hold one; never of a private one.
CREATE FUNCTION ai_picture (h text)
  RETURNS bytea
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT p.small FROM picture p WHERE p.hash = h AND p.state <> 'private' AND p.small IS NOT NULL LIMIT 1
$$;

REVOKE ALL ON office_card, office_field, office_ai, office_ai_folder, office_ai_asked FROM PUBLIC;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION card_input, card_write, cards_purge, ai_write, ai_folder_write, ai_answers, ai_folders, ai_asked, ai_picture TO forge_worker;

GRANT EXECUTE ON FUNCTION office_card_of TO forge_chat;
