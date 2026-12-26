-- A town may now lie in its district, and a district in its state. A program that names a town of a state must find it there, and not make it a second time.
CREATE OR REPLACE FUNCTION add_place (
  place_name text,
  inside_ bigint,
  said_in text
)
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  nm text := trim(regexp_replace(place_name, '\s+', ' ', 'g'));
  i bigint;
  in_a_state boolean := EXISTS (
    SELECT 1 FROM place_in WHERE place_id = inside_);
BEGIN
  IF COALESCE(length(nm), 0) < 2 THEN
    RAISE EXCEPTION 'a place needs a name';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('place_in'));
  SELECT t.id INTO i
  FROM thing t
    LEFT JOIN place_in x ON x.place_id = t.id
  WHERE t.kind = 'place'
    AND lower(t.name) = lower(nm)
    AND (x.inside IS NOT DISTINCT FROM inside_
      OR (in_a_state AND t.id <> inside_ AND inside_ = ANY (place_up (t.id))))
  ORDER BY x.inside IS NOT DISTINCT FROM inside_ DESC, t.id
  LIMIT 1;
  IF i IS NOT NULL THEN
    RETURN i;
  END IF;
  INSERT INTO thing (kind, name)
  VALUES ('place', nm)
  RETURNING id INTO i;
  IF inside_ IS NOT NULL THEN
    PERFORM add_place_link (i, inside_, said_in);
  END IF;
  RETURN i;
END
$$;
