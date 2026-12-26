-- Packs, sources, originals, readings, things, items and who may see them.

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- a function added later is closed until someone opens it
CREATE TABLE firm_info (
  one boolean PRIMARY KEY DEFAULT TRUE CHECK (one),
  firm_id text NOT NULL CHECK (firm_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  core_version int NOT NULL
);

-- UNLOGGED on purpose: Postgres leaves these rows out of every backup and out of the change stream.
-- The key is loaded from a file at each start. When it is not there, every door stays shut.
CREATE UNLOGGED TABLE pass_key (
  one boolean PRIMARY KEY DEFAULT TRUE CHECK (one),
  secret text NOT NULL
);

-- Groups with special powers. No program may put one in a pass until a person has opened it for this database.
CREATE TABLE special_group (
  who text PRIMARY KEY CHECK (who ~ '^group:.+'),
  open boolean NOT NULL DEFAULT FALSE,
  may text NOT NULL
);

INSERT INTO special_group (who, may)
VALUES ('group:checkers', 'sign facts, statuses and index switches'),
('group:erasers', 'erase an item for ever'),
('group:admins', 'change who may see an item');
-- PACKS. Names carry the pack name, so two packs never clash.
CREATE TABLE pack (
  id text PRIMARY KEY,
  version int NOT NULL
);

CREATE TABLE item_type (
  id text PRIMARY KEY,
  pack_id text NOT NULL REFERENCES pack,
  label text NOT NULL,
  authority text NOT NULL CHECK (authority IN ('law', 'record', 'agreement',
    'guidance', 'model', 'talk')),
  CHECK (id LIKE pack_id || '.%')
);

CREATE TABLE fact_type (
  id text PRIMARY KEY,
  pack_id text NOT NULL REFERENCES pack,
  label text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('rule', 'reading')), -- rule: one answer at a date; reading: many over time
  unit text NOT NULL,
  min_ok numeric,
  max_ok numeric,
  proof_from text[] NOT NULL,
  CHECK (id LIKE pack_id || '.%')
);

CREATE TABLE condition_type (
  fact_type text REFERENCES fact_type,
  name text,
  kind text NOT NULL CHECK (kind IN ('range', 'choice')),
  unit text,
  choices text[],
  required boolean NOT NULL DEFAULT FALSE,
  PRIMARY KEY (fact_type, name)
);

CREATE TABLE link_type (
  id text PRIMARY KEY,
  pack_id text NOT NULL REFERENCES pack,
  label text NOT NULL,
  CHECK (id LIKE pack_id || '.%')
);

CREATE TABLE word (
  pack_id text NOT NULL REFERENCES pack,
  lang text,
  said text,
  means text,
  PRIMARY KEY (pack_id, lang, said, means)
);

-- hints only
-- 1 SOURCES, ORIGINALS (stored once by fingerprint), READINGS of an original
CREATE TABLE source (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL,
  name text NOT NULL,
  last_checked timestamptz
);

CREATE TABLE original (
  hash text PRIMARY KEY,
  place text NOT NULL,
  media text NOT NULL,
  bytes bigint
);

CREATE TABLE reading (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hash text NOT NULL REFERENCES original ON DELETE CASCADE,
  reader text NOT NULL,
  reader_version text NOT NULL,
  pages_in_file int,
  live boolean NOT NULL DEFAULT FALSE,
  again int NOT NULL DEFAULT 0,
  UNIQUE (hash, reader, reader_version, again)
);

-- again: read once more with the same reader, for example after a protection label was taken off
CREATE UNIQUE INDEX one_live_reading ON reading (hash)
WHERE
  live;

-- 2 THINGS and ITEMS
CREATE TABLE thing (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL,
  name text NOT NULL,
  app_ref text UNIQUE
);

CREATE TABLE item (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type_id text NOT NULL REFERENCES item_type,
  title text NOT NULL,
  parent_item bigint REFERENCES item ON DELETE CASCADE,
  translation_of bigint REFERENCES item ON DELETE SET NULL,
  official_text boolean, -- parent: a sheet of a drawing set, an attachment of an email
  details jsonb NOT NULL DEFAULT '{}',
  outside_ai_ok boolean NOT NULL DEFAULT FALSE,
  deleted_at timestamptz,
  deleted_by text
);

CREATE TABLE item_place (
  source_id bigint REFERENCES source,
  source_key text,
  item_id bigint NOT NULL REFERENCES item ON DELETE CASCADE,
  gone_at timestamptz,
  added_at timestamptz NOT NULL DEFAULT now(),
  missed int NOT NULL DEFAULT 0,
  missed_at timestamptz,
  PRIMARY KEY (source_id, source_key)
);

CREATE TABLE item_version (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id bigint NOT NULL REFERENCES item ON DELETE CASCADE,
  hash text NOT NULL REFERENCES original,
  seen_at timestamptz NOT NULL DEFAULT now(),
  file_date timestamptz,
  in_force daterange,
  status text NOT NULL DEFAULT 'unchecked' CHECK (status IN ('unchecked', 'current',
    'replaced', 'withdrawn', 'draft', 'rejected')),
  EXCLUDE USING gist (item_id WITH =, in_force WITH &&)
WHERE (status IN ('current', 'replaced'))
);

CREATE UNIQUE INDEX one_current ON item_version (item_id)
WHERE
  status = 'current';

CREATE INDEX ON item_version (hash);

CREATE INDEX ON item_version (item_id);

CREATE INDEX ON item (parent_item);

CREATE TABLE item_scope (
  item_id bigint REFERENCES item ON DELETE CASCADE,
  thing_id bigint REFERENCES thing,
  PRIMARY KEY (item_id, thing_id)
);

-- which state / city a law covers
CREATE TABLE item_access (
  item_id bigint REFERENCES item ON DELETE CASCADE,
  who text CHECK (who ~ '^(user|group):.+'),
  allow boolean NOT NULL,
  given_by text NOT NULL,
  until timestamptz,
  PRIMARY KEY (item_id, who)
);

CREATE TABLE thing_access (
  thing_id bigint REFERENCES thing ON DELETE CASCADE,
  who text CHECK (who ~ '^(user|group):.+'),
  allow boolean NOT NULL,
  given_by text NOT NULL,
  until timestamptz,
  PRIMARY KEY (thing_id, who)
);
