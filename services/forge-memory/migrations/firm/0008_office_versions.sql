-- Versions of one thing and which is the newest. "Newest" told only by the day of the file is a guess and hides nothing.

CREATE TABLE office_version (
  item_id bigint PRIMARY KEY REFERENCES item ON DELETE CASCADE,
  grp text NOT NULL,
  newest boolean NOT NULL,
  rank int NOT NULL,
  why text NOT NULL,
  sure real NOT NULL CHECK (sure BETWEEN 0 AND 1)
);

CREATE INDEX ON office_version (grp);

-- All groups at once. Files whose "older" mark changed are put into the search copy again.
CREATE FUNCTION versions_write (groups jsonb)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  was bigint[];
  now_old bigint[];
  changed text[];
BEGIN
  was := ARRAY(SELECT item_id FROM office_version WHERE NOT newest AND sure >= 0.8);
  DELETE FROM office_version;
  INSERT INTO office_version (item_id, grp, newest, rank, why, sure)
  SELECT (f ->> 'item')::bigint, f ->> 'group', (f ->> 'newest')::boolean, (f ->> 'rank')::int, f ->> 'why', (f ->> 'sure')::real
  FROM jsonb_array_elements(groups) f WHERE office_alive ((f ->> 'item')::bigint);
  now_old := ARRAY(SELECT item_id FROM office_version WHERE NOT newest AND sure >= 0.8);
  changed := ARRAY(SELECT DISTINCT v.hash FROM item_version v
    WHERE v.item_id IN ((SELECT unnest(was) EXCEPT SELECT unnest(now_old)) UNION (SELECT unnest(now_old) EXCEPT SELECT unnest(was))));
  IF cardinality(changed) > 0 THEN
    PERFORM index_again(changed, 'version');
  END IF;
  RETURN cardinality(changed);
END
$$;

-- Which letter answers which, and which papers belong to an approval, told by reference numbers and dates.
CREATE TABLE office_link (
  from_item bigint NOT NULL REFERENCES item ON DELETE CASCADE,
  to_item bigint NOT NULL REFERENCES item ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('answers', 'belongs_to_approval')),
  reference text NOT NULL,
  sure real NOT NULL CHECK (sure BETWEEN 0 AND 1),
  PRIMARY KEY (from_item, to_item, kind)
);

CREATE INDEX ON office_link (to_item);

CREATE FUNCTION links_write (links jsonb)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  DELETE FROM office_link;
  INSERT INTO office_link (from_item, to_item, kind, reference, sure)
  SELECT (f ->> 'from_item')::bigint, (f ->> 'to_item')::bigint, f ->> 'kind', f ->> 'reference', (f ->> 'sure')::real
  FROM jsonb_array_elements(links) f WHERE office_alive ((f ->> 'from_item')::bigint) AND office_alive ((f ->> 'to_item')::bigint);
  RETURN (SELECT count(*) FROM office_link);
END
$$;

-- A link is told only to someone who may read both papers.
CREATE FUNCTION office_links_of (pass text, one bigint)
  RETURNS TABLE (from_item bigint, to_item bigint, kind text, reference text, sure real)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY SELECT l.from_item, l.to_item, l.kind, l.reference, l.sure FROM office_link l
  WHERE (l.from_item = one OR l.to_item = one) AND can_item (me, l.from_item) AND can_item (me, l.to_item);
END
$$;

CREATE FUNCTION ai_older ()
  RETURNS TABLE (item_id bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT v.item_id FROM office_version v WHERE NOT v.newest
$$;

REVOKE ALL ON office_version, office_link FROM PUBLIC;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION versions_write, ai_older, links_write TO forge_worker;

GRANT EXECUTE ON FUNCTION office_links_of TO forge_chat;
