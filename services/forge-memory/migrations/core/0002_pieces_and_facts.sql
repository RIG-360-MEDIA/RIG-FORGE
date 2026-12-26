-- Pieces of a file, links, facts with proof, history, and the list of changes for the search index.

-- 3 PIECES: belong to a reading. A parent is always in the same reading.
CREATE TABLE piece (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reading_id bigint NOT NULL REFERENCES reading ON DELETE CASCADE,
  parent_id bigint,
  seq int NOT NULL,
  kind text NOT NULL,
  clause_key text,
  heading text,
  body text NOT NULL,
  cells jsonb,
  picture text,
  lang text,
  read_quality real,
  UNIQUE (reading_id, seq),
  UNIQUE (reading_id, id),
  FOREIGN KEY (reading_id, parent_id) REFERENCES piece (reading_id, id) ON DELETE CASCADE
);

CREATE INDEX ON piece (parent_id);

CREATE TABLE piece_place (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  piece_id bigint NOT NULL REFERENCES piece ON DELETE CASCADE,
  page int,
  box numeric[],
  sheet text,
  cell_range text,
  second_from numeric,
  second_to numeric,
  CHECK (page IS NOT NULL OR sheet IS NOT NULL OR second_from IS NOT NULL)
);

CREATE INDEX ON piece_place (piece_id);

-- one clause changed by a later amendment
CREATE TABLE clause_change (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  law_item bigint NOT NULL REFERENCES item ON DELETE CASCADE,
  clause_key text NOT NULL,
  action text NOT NULL CHECK (action IN ('replace', 'insert', 'delete')),
  new_text text,
  by_hash text NOT NULL REFERENCES original,
  by_page int NOT NULL,
  from_date date NOT NULL,
  approved boolean NOT NULL DEFAULT FALSE,
  UNIQUE (law_item, clause_key, from_date)
);

CREATE TABLE link (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type_id text NOT NULL REFERENCES link_type,
  from_item bigint REFERENCES item ON DELETE CASCADE,
  from_thing bigint REFERENCES thing ON DELETE CASCADE,
  to_item bigint REFERENCES item ON DELETE CASCADE,
  to_thing bigint REFERENCES thing ON DELETE CASCADE,
  amount numeric,
  true_during daterange,
  proof_hash text REFERENCES original,
  CHECK (num_nonnulls (from_item, from_thing) = 1 AND num_nonnulls (to_item, to_thing) = 1)
);

-- 4 FACTS. Proof is kept as fingerprint + page + printed words, so a better re-reading never loses it.
CREATE TABLE fact (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type_id text NOT NULL REFERENCES fact_type,
  about_thing bigint NOT NULL REFERENCES thing ON DELETE CASCADE,
  num numeric,
  txt text,
  printed text NOT NULL,
  unit text NOT NULL,
  true_during daterange,
  at timestamptz,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved',
    'replaced', 'wrong', 'rejected')),
  proof_hash text REFERENCES original,
  proof_page int,
  library_ref jsonb,
  app_record text,
  said_by text,
  proof_clause text,
  CHECK (num_nonnulls (num, txt) = 1),
  CHECK (num_nonnulls (proof_hash, library_ref, app_record, said_by) = 1),
  CHECK (proof_hash IS NULL OR proof_page IS NOT NULL),
  CHECK (library_ref IS NULL OR library_ref ?& ARRAY['library', 'item', 'hash', 'page'])
);

CREATE INDEX ON fact (about_thing, type_id);

CREATE INDEX ON fact (proof_hash);

CREATE TABLE fact_condition (
  fact_id bigint REFERENCES fact ON DELETE CASCADE,
  name text,
  rng numrange CHECK (NOT isempty(rng)),
  choice text,
  PRIMARY KEY (fact_id, name),
  CHECK (num_nonnulls (rng, choice) = 1)
);

-- 5 CHECKING and HISTORY
CREATE TABLE review (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  what text NOT NULL,
  what_id bigint NOT NULL,
  decision text NOT NULL,
  who text NOT NULL CHECK (who LIKE 'user:%'),
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE answer_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  who text NOT NULL,
  asked text,
  answered text,
  model text,
  index_build bigint,
  at timestamptz NOT NULL DEFAULT now(),
  erased_at timestamptz
);

CREATE TABLE answer_used (
  answer_id bigint REFERENCES answer_log ON DELETE CASCADE,
  hash text NOT NULL,
  page int,
  library text,
  PRIMARY KEY (answer_id, hash)
);

-- fingerprint stays as the trail
CREATE INDEX ON answer_used (hash);

CREATE TABLE erased (
  hash text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  by_who text NOT NULL
);

-- 6 SEARCH INDEX builds and the to-do list that keeps the index in step
CREATE TABLE index_build (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text UNIQUE NOT NULL,
  search_model text NOT NULL,
  made_from text NOT NULL UNIQUE,
  live boolean NOT NULL DEFAULT FALSE
);

-- made_from: fingerprint of data, reader, model, settings; worked out by the builder
CREATE UNIQUE INDEX one_live_build ON index_build (live)
WHERE
  live;

CREATE TABLE index_job (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hash text NOT NULL,
  why text NOT NULL,
  tries int NOT NULL DEFAULT 0,
  at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz
);

-- a job says "look again at this file"; the worker compares with the database and fixes the index. No add/remove guess.
CREATE FUNCTION q ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  r jsonb := to_jsonb (COALESCE(NEW, OLD));
BEGIN
  IF TG_TABLE_NAME IN ('item_version', 'reading') THEN
    INSERT INTO index_job (
      hash,
      why)
    VALUES (
      r ->> 'hash',
      TG_TABLE_NAME);
  ELSIF TG_TABLE_NAME = 'piece' THEN
    INSERT INTO index_job (
      hash,
      why)
    SELECT
      hash,
      'piece'
    FROM
      reading
    WHERE
      id = (r ->> 'reading_id')::bigint;
  ELSE
    INSERT INTO index_job (
      hash,
      why)
    SELECT
      hash,
      TG_TABLE_NAME
    FROM
      item_version
    WHERE
      item_id = COALESCE(r ->> 'item_id', r ->> 'law_item', r ->> 'id')::bigint;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER q
  AFTER INSERT OR UPDATE OR DELETE ON item_version
  FOR EACH ROW
  EXECUTE FUNCTION q ();

CREATE TRIGGER q
  AFTER INSERT OR UPDATE OR DELETE ON reading
  FOR EACH ROW
  EXECUTE FUNCTION q ();

CREATE TRIGGER q
  AFTER UPDATE OR DELETE ON piece
  FOR EACH ROW
  EXECUTE FUNCTION q ();

CREATE TRIGGER q
  AFTER UPDATE ON item
  FOR EACH ROW
  EXECUTE FUNCTION q ();

CREATE TRIGGER q
  AFTER INSERT OR UPDATE OR DELETE ON item_access
  FOR EACH ROW
  EXECUTE FUNCTION q ();

CREATE TRIGGER q
  AFTER INSERT OR UPDATE OR DELETE ON item_scope
  FOR EACH ROW
  EXECUTE FUNCTION q ();

CREATE TRIGGER q
  AFTER INSERT OR UPDATE OR DELETE ON clause_change
  FOR EACH ROW
  EXECUTE FUNCTION q ();
