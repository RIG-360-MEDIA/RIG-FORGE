-- Places, official sites, every line seen on them, the register of laws and their events.

-- 0 PLACES know what they lie in: city > district > state
CREATE TABLE place_in (
  place_id bigint PRIMARY KEY REFERENCES thing,
  inside bigint NOT NULL REFERENCES thing,
  CHECK (place_id <> inside)
);

CREATE FUNCTION place_up (
  p bigint
)
  RETURNS bigint[]
  LANGUAGE sql
  STABLE
  AS $$
  WITH RECURSIVE u AS (
    SELECT
      p AS id,
      1 AS n
    WHERE
      p IS NOT NULL
    UNION
    SELECT
      i.inside,
      u.n + 1
    FROM
      place_in i
      JOIN u ON i.place_id = u.id
    WHERE
      u.n < 10
)
  SELECT
    COALESCE(array_agg(id), '{}')
  FROM
    u
$$;

-- 1 SITES. A source is one page or search. Read only when a person has allowed it and approved its reader.
CREATE TABLE law_site (
  source_id bigint PRIMARY KEY REFERENCES source,
  url text NOT NULL CHECK (url ~ '^https?://'),
  place_id bigint REFERENCES thing,
  role text NOT NULL CHECK (ROLE IN ('department', 'gazette', 'orders', 'authority',
    'second_copy', 'lead_only')),
  way text NOT NULL CHECK (way IN ('list', 'search', 'browser', 'by_hand')),
  rolling boolean NOT NULL DEFAULT FALSE,
  file_hosts text[] NOT NULL DEFAULT '{}',
  person text, -- rolling: shows only the latest few. person: who does a by-hand site
  rights text NOT NULL DEFAULT 'unknown' CHECK (rights IN ('unknown', 'ok',
    'ask_first', 'refused')),
  rights_proof text,
  paused boolean NOT NULL DEFAULT FALSE,
  first_ok_by text,
  added_at timestamptz NOT NULL DEFAULT now(),
  every interval NOT NULL DEFAULT '1 day',
  next_due timestamptz NOT NULL DEFAULT now(),
  last_try timestamptz,
  last_good timestamptz,
  bad_in_row int NOT NULL DEFAULT 0,
  CHECK (rights <> 'ok' OR rights_proof IS NOT NULL),
  CHECK (way <> 'by_hand' OR person IS NOT NULL)
);

CREATE TABLE site_reader (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id bigint NOT NULL REFERENCES law_site,
  settings jsonb NOT NULL,
  made_by text NOT NULL,
  tests_passed boolean NOT NULL DEFAULT FALSE,
  ok_by text,
  live boolean NOT NULL DEFAULT FALSE,
  CHECK (NOT live OR (tests_passed AND ok_by IS NOT NULL))
);

CREATE UNIQUE INDEX one_live_reader ON site_reader (source_id)
WHERE
  live;

-- 2 EVERY LINE EVER SEEN. Never deleted.
CREATE TABLE found (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id bigint NOT NULL REFERENCES law_site,
  key text NOT NULL,
  title text NOT NULL,
  title_from text NOT NULL,
  listed_date text,
  first_seen timestamptz NOT NULL DEFAULT now(),
  gone_at timestamptz,
  gone_why text,
  sort text NOT NULL DEFAULT 'unsorted' CHECK (sort IN ('unsorted', 'law',
    'maybe', 'other')),
  sorted_by text,
  sorted_at timestamptz,
  other_checked_by text,
  next_ask timestamptz NOT NULL DEFAULT now(),
  last_full timestamptz,
  UNIQUE (source_id, key)
);

CREATE TABLE found_title (
  found_id bigint NOT NULL REFERENCES found,
  title text NOT NULL,
  listed_date text,
  until timestamptz NOT NULL DEFAULT now()
);

-- what the site called it before
CREATE TABLE found_file (
  found_id bigint REFERENCES found,
  hash text REFERENCES original,
  host text NOT NULL,
  got_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (found_id, hash)
);

CREATE TABLE site_check (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id bigint NOT NULL REFERENCES law_site,
  at timestamptz NOT NULL DEFAULT now(),
  answer int,
  handed int NOT NULL,
  lines int NOT NULL,
  fresh int NOT NULL,
  gone int NOT NULL,
  keys text[] NOT NULL DEFAULT '{}',
  verdict text NOT NULL CHECK (verdict IN ('first', 'new', 'unchanged',
    'changed', 'suspect', 'broken')),
  why text NOT NULL,
  page_copy text
);

-- 3 THE REGISTER: every law we know exists
CREATE TABLE dept_name (
  said text PRIMARY KEY,
  means text NOT NULL
);

CREATE TABLE law (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  place_id bigint NOT NULL REFERENCES thing,
  name text NOT NULL,
  authority text,
  number text,
  made_on date,
  changes_law bigint REFERENCES law,
  layer text NOT NULL DEFAULT 'unknown' CHECK (layer IN ('unknown', 'national',
    'state', 'authority', 'plan', 'overlay', 'order')),
  by_itself text NOT NULL DEFAULT 'unknown' CHECK (by_itself IN ('unknown', 'yes',
    'needs_adoption')), -- a model rule is law only where adopted
  no_gazette_why text,
  binding_language text,
  changes_entered int,
  changes_by text,
  item_id bigint UNIQUE REFERENCES item,
  known_from text NOT NULL,
  objections_until date,
  state text NOT NULL DEFAULT 'missing' CHECK (state IN ('missing', 'held',
    'to_buy', 'ask_first', 'not_online')),
  CHECK ((state = 'held') = (item_id IS NOT NULL))
);

CREATE TABLE law_changes (
  amendment bigint NOT NULL REFERENCES law,
  main_law bigint NOT NULL REFERENCES law,
  entered int,
  entered_by text,
  PRIMARY KEY (amendment, main_law),
  CHECK (amendment <> main_law)
);

-- one paper may change many laws
CREATE FUNCTION law_changes_from ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW.changes_law IS NOT NULL THEN
    INSERT INTO law_changes (
      amendment,
      main_law)
    VALUES (
      NEW.id,
      NEW.changes_law)
  ON CONFLICT
    DO NOTHING;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER law_changes_from
  AFTER INSERT OR UPDATE OF changes_law ON law
  FOR EACH ROW
  EXECUTE FUNCTION law_changes_from ();

CREATE TABLE law_over (
  upper_law bigint REFERENCES law,
  lower_law bigint REFERENCES law,
  how text NOT NULL CHECK (how IN ('replaces', 'adds', 'stricter_wins')),
  place_id bigint NOT NULL REFERENCES thing,
  proof_hash text NOT NULL REFERENCES original,
  PRIMARY KEY (upper_law, lower_law, place_id)
);

CREATE TABLE place_list_signed (
  place_id bigint PRIMARY KEY REFERENCES thing,
  signed_by text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL
);

-- a person wrote the list of laws this place should have
CREATE FUNCTION plain_digits (
  t text
)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT
    translate(t, '०१२३४५६७८९০১২৩৪৫৬৭৮৯૦૧૨૩૪૫૬૭૮૯੦੧੨੩੪੫੬੭੮੯୦୧୨୩୪୫୬୭୮୯௦௧௨௩௪௫௬௭௮௯౦౧౨౩౪౫౬౭౮౯೦೧೨೩೪೫೬೭೮೯൦൧൨൩൪൫൬൭൮൯', repeat('0123456789', 9))
$$;

CREATE FUNCTION tidy_no (
  t text
)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT
    NULLIF (regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(plain_digits (translate(t, U&'\2044\2215\FF0F', '///'))),
      '\mf\.?\s*no\M|\m(no|number|nos|sankhya)\M|संख्या|क्रमांक|सं\.|नं\.?', '','g'),'\s+of\s+','/','g'),'[\s.():,]+','', 'g'), '[/–—-]+(20)?(\d\d)$', '/20\2'), '')
$$;

-- Sites put "NEW" badges and file sizes next to a title. That is not a new title.
CREATE FUNCTION tidy_title (
  t text
)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT
    trim(regexp_replace(regexp_replace(regexp_replace(lower(t), '\(?\s*(pdf)?\s*[0-9.]+\s*(kb|mb)\s*\)?', ' ', 'g'),
      '(^|[\s(\[*!-]+)(new|नया|नई)[\s)\]*!.-]*$', '', 'g'), '\s+', ' ', 'g'))
$$;

CREATE FUNCTION tidy_clause (
  t text
)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT
    NULLIF ((
      SELECT
        string_agg(m[1], '.' ORDER BY o)
      FROM regexp_matches(regexp_replace(lower(plain_digits (t)), '\m(clause|rule|regulation|bye-?law|section|sub-?clause|sub-?rule|para|no)s?\M|नियम|खंड|उपविधि', '','g'),'([0-9]+|[^\W\d_]+)','g') WITH ORDINALITY x(m,o)),'')
$$;

-- "Clause 5(2)", "5.2" and "5-2" are one; "5-A" = "5A"
CREATE FUNCTION touches (
  a text,
  b text
)
  RETURNS boolean
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT
    tidy_clause (a) = tidy_clause (b)
    OR tidy_clause (a)
    LIKE tidy_clause (b) || '.%'
    OR tidy_clause (b)
    LIKE tidy_clause (a) || '.%'
$$;

CREATE FUNCTION tidy_dept (
  t text
)
  RETURNS text
  LANGUAGE sql
  STABLE
  AS $$
  SELECT
    COALESCE((
      SELECT
        means
      FROM dept_name
      WHERE
        said = lower(trim(t))), lower(trim(t)))
$$;

CREATE UNIQUE INDEX law_once ON law (place_id, COALESCE(authority, ''), number, made_on)
WHERE
  number IS NOT NULL AND made_on IS NOT NULL;

CREATE UNIQUE INDEX law_once_name ON law (place_id, lower(name), COALESCE(made_on, '0001-01-01'))
WHERE
  number IS NULL;

CREATE FUNCTION law_tidy ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  NEW.number := tidy_no (NEW.number);
  NEW.authority := tidy_dept (NEW.authority);
  RETURN NEW;
END
$$;

CREATE TRIGGER law_tidy
  BEFORE INSERT OR UPDATE ON law
  FOR EACH ROW
  EXECUTE FUNCTION law_tidy ();

-- 4 EVENTS
CREATE TABLE law_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  law_id bigint NOT NULL REFERENCES law,
  kind text NOT NULL CHECK (kind IN ('draft', 'cabinet_ok', 'notified', 'starts',
    'postponed', 'replaced', 'withdrawn', 'revived', 'stayed', 'stay_lifted',
    'struck_down', 'restored', 'adopted', 'not_adopted', 'corrected',
    'expired')), -- postponed: on_date is the NEW start
  on_date date,
  how text NOT NULL CHECK (how IN ('stated', 'read_by_person', 'worked_out', 'unknown')),
  how_note text,
  clauses text[] CHECK (cardinality(clauses) > 0),
  place_id bigint REFERENCES thing,
  ends_event bigint REFERENCES law_event,
  saved text,
  proof_hash text NOT NULL REFERENCES original,
  proof_page int NOT NULL,
  printed text NOT NULL,
  learned_at timestamptz NOT NULL DEFAULT now(),
  ok_by text[],
  dropped boolean NOT NULL DEFAULT FALSE,
  CHECK ((on_date IS NULL) = (how = 'unknown')),
  CHECK (kind NOT IN ('adopted', 'not_adopted') OR place_id IS NOT NULL),
  CHECK ((kind IN ('stay_lifted', 'restored')) = (ends_event IS NOT NULL)),
  CHECK (how <> 'worked_out' OR length(trim(COALESCE(how_note, ''))) >= 10)
);

CREATE INDEX ON law_event (law_id);

CREATE INDEX ON law (changes_law);

CREATE INDEX ON law (place_id);

CREATE INDEX ON site_check (source_id, id);

CREATE INDEX ON law_event (ends_event);

CREATE FUNCTION no_loss ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'the law library never deletes this; mark it instead';
END
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY '{found,found_title,law_event,law,site_check}'::text[] LOOP
    EXECUTE format('CREATE TRIGGER no_loss BEFORE DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION no_loss()', t);
  END LOOP;
END
$$;

CREATE FUNCTION event_guard ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
DECLARE
  o text[] := '{ok_by,dropped}';
BEGIN
  IF TG_OP = 'INSERT' AND (NEW.ok_by IS NOT NULL OR NEW.dropped) THEN
    RAISE EXCEPTION 'events start unapproved';
  END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb (NEW) - o) <> (to_jsonb (OLD) - o) THEN
    RAISE EXCEPTION 'an event is never edited; drop it and add a new one';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER event_guard
  BEFORE INSERT OR UPDATE ON law_event
  FOR EACH ROW
  EXECUTE FUNCTION event_guard ();

CREATE VIEW good_event AS
SELECT
  *
FROM
  law_event
WHERE
  ok_by IS NOT NULL
  AND NOT dropped;
