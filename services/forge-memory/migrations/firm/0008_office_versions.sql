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

REVOKE ALL ON office_version FROM PUBLIC;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION versions_write TO forge_worker;
