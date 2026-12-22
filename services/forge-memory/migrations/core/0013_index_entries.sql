-- What the search index may hold about a file: numbers and filter fields, never the words themselves.

-- A library with its own rules (place, dates, draft or final) replaces this function and adds its fields.
CREATE FUNCTION index_extra (h text, pid bigint)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  AS $$
  SELECT '{}'::jsonb
$$;

-- "who" only helps the search to skip what a person may not see. The door checks the real rights again when it opens.
CREATE FUNCTION index_entries (h text)
  RETURNS TABLE (view_id bigint, piece_id bigint, kind text, look text, body_hash text, fields jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  WITH held AS (
    SELECT array_agg(DISTINCT i.id ORDER BY i.id) AS items,
      array_agg(DISTINCT i.role ORDER BY i.role) AS roles
    FROM item_version v
      JOIN item i ON i.id = v.item_id
    WHERE v.hash = h AND v.status <> 'rejected' AND i.deleted_at IS NULL),
  tops AS (
    WITH RECURSIVE up AS (
      SELECT i.id, i.parent_item FROM item i WHERE i.id IN (SELECT unnest(items) FROM held)
      UNION
      SELECT i.id, i.parent_item FROM item i JOIN up ON i.id = up.parent_item)
    SELECT id FROM up WHERE parent_item IS NULL),
  seen_by AS (
    SELECT COALESCE(array_agg(DISTINCT a.who ORDER BY a.who), '{}') AS who
    FROM item_access a
    WHERE a.item_id IN (SELECT id FROM tops) AND a.allow),
  care_now AS (SELECT ai_limit (h) AS may, open_ok (h) AS open)
  SELECT w.id, p.id, w.kind, w.look, w.body_hash,
    jsonb_build_object('piece', p.id, 'items', held.items, 'roles', held.roles, 'who', seen_by.who, 'lang', COALESCE(w.lang, p.lang),
      'page', (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.id)) || index_extra (h, p.id)
  FROM reading r
    JOIN piece p ON p.reading_id = r.id
    JOIN view w ON w.piece_id = p.id
    CROSS JOIN held
    CROSS JOIN seen_by
    CROSS JOIN care_now c
  WHERE r.hash = h AND r.live AND held.items IS NOT NULL AND c.open
    AND (c.may = 'describe' OR (c.may = 'quote_only' AND w.kind IN ('text', 'row', 'table')))
$$;

-- For the nightly compare: which files should this build hold, and how many entries each?
CREATE FUNCTION index_files (b bigint)
  RETURNS TABLE (hash text, n bigint, done_n bigint, entries int)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT f.hash, f.n, d.n, d.entries
  FROM index_file f
    LEFT JOIN index_done d ON d.build_id = b AND d.hash = f.hash
$$;

CREATE FUNCTION index_files_one (h text)
  RETURNS TABLE (n bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT f.n FROM index_file f WHERE f.hash = h
$$;

-- Which firm is this? The index is marked with it, so a copy of the database cannot write to another one's index.
CREATE FUNCTION index_home ()
  RETURNS TABLE (firm_id text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT f.firm_id FROM firm_info f
$$;

-- Vectors by text and model. Not in backups: they can always be made again.
CREATE UNLOGGED TABLE vector_cache (
  model text NOT NULL,
  body_hash text NOT NULL,
  v real[] NOT NULL,
  PRIMARY KEY (model, body_hash)
);

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT SELECT, INSERT ON vector_cache TO forge_worker;

GRANT EXECUTE ON FUNCTION take_index, finish_index, fail_index, index_may_empty, index_open, index_again,
  index_entries, index_files, index_files_one, index_home TO forge_worker;

GRANT EXECUTE ON FUNCTION allow_emptying, index_open TO forge_checker;

REVOKE UPDATE (done_at, tries) ON index_job FROM forge_worker;
