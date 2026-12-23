-- The office's own drive: what one of its files is called here, which kinds there are, and which project it belongs to.

INSERT INTO pack (id, version) VALUES ('office', 1);

INSERT INTO item_type (id, pack_id, label, authority) VALUES ('office.file', 'office', 'File of the office', 'record');

INSERT INTO prop_def (item_type, name, label, kind, choices, can_filter) VALUES
('office.file', 'kind', 'Kind of file', 'choice', '{pdf,word,excel,slides,text,old}', TRUE),
('office.file', 'folder', 'Folder', 'text', NULL, FALSE),
('office.file', 'dated', 'Day it was last changed', 'date', NULL, TRUE),
('office.file', 'pages', 'Pages', 'number', NULL, FALSE),
('office.file', 'waiting', 'Pages that still have to be read from their picture', 'number', NULL, TRUE);

INSERT INTO format (id, label, endings, state) VALUES
('pdf', 'PDF', '{pdf}', 'read'),
('word', 'Word', '{docx,docm,dotx}', 'read'),
('excel', 'Excel', '{xlsx,xlsm,xltx}', 'read'),
('slides', 'Slides', '{pptx,pptm}', 'read'),
('text', 'Plain text', '{txt,md,csv}', 'read'),
('old', 'Older office file', '{doc,dot,rtf,xls,ppt,pps,ppsx}', 'store_only')
ON CONFLICT DO NOTHING;

INSERT INTO source (kind, name) VALUES ('office_drive', 'office drive');

-- The reading half beside the drive may know a stricter rule than the loading half. It is kept, so a later look at all rights never opens more.
-- who is empty when there is no such limit; told is when the reading half said so: an older packet never changes what a newer one said.
CREATE TABLE office_limit (
  item_id bigint PRIMARY KEY REFERENCES item ON DELETE CASCADE,
  who text[],
  told timestamptz NOT NULL
);

-- A project folder of the drive. Its name is told to those who may see the folder. A project the app made keeps the rights the app gave it.
CREATE FUNCTION office_project (ref text, called text, ws text[])
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  t bigint;
BEGIN
  IF ref NOT LIKE 'drive:%' THEN
    SELECT id INTO t FROM thing WHERE app_ref = ref AND kind = 'project';
    RETURN t;
  END IF;
  INSERT INTO thing (kind, name, app_ref) VALUES ('project', called, ref) ON CONFLICT (app_ref) DO UPDATE SET name = called
    WHERE thing.name <> called;
  SELECT id INTO STRICT t FROM thing WHERE app_ref = ref;
  DELETE FROM thing_access WHERE thing_id = t AND given_by = 'source' AND NOT who = ANY (ws);
  INSERT INTO thing_access (thing_id, who, allow, given_by) SELECT t, w, TRUE, 'source' FROM unnest(ws) w ON CONFLICT DO NOTHING;
  RETURN t;
END
$$;

-- The project of one file of the drive; no number takes it out of its project. Nothing is written when nothing changes.
CREATE FUNCTION office_scope (i bigint, t bigint)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM item WHERE id = i AND type_id = 'office.file') THEN
    RAISE EXCEPTION 'not a file of the drive';
  END IF;
  DELETE FROM item_scope s USING thing g WHERE s.item_id = i AND g.id = s.thing_id AND g.kind = 'project' AND s.thing_id IS DISTINCT FROM t;
  IF t IS NOT NULL THEN
    INSERT INTO item_scope (item_id, thing_id) VALUES (i, t) ON CONFLICT DO NOTHING;
  END IF;
END
$$;

-- Where a file lies on the drive. A place that held another file before now belongs to this one.
CREATE FUNCTION office_place (i bigint, ks text[])
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  s bigint;
BEGIN
  SELECT id INTO STRICT s FROM source WHERE kind = 'office_drive';
  IF NOT EXISTS (SELECT 1 FROM item WHERE id = i AND type_id = 'office.file') THEN
    RAISE EXCEPTION 'not a file of the drive';
  END IF;
  INSERT INTO item_place AS p (source_id, source_key, item_id) SELECT s, k, i FROM unnest(ks) k ORDER BY k
  ON CONFLICT (source_id, source_key) DO UPDATE SET item_id = i, gone_at = NULL, missed = 0 WHERE p.item_id <> i;
END
$$;

-- source_access for a file of the drive, and an answer: did anything change? What a person has decided by hand stays.
-- only_less: for a moment when the list of the drive is in doubt. A file that is closed then stays closed.
CREATE FUNCTION office_access (i bigint, ws text[], only_less boolean DEFAULT FALSE)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM item WHERE id = i AND type_id = 'office.file') THEN
    RAISE EXCEPTION 'not a file of the drive';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM item_access WHERE item_id = i AND given_by = 'source' AND NOT who = ANY (ws))
    AND NOT EXISTS (SELECT 1 FROM unnest(ws) w WHERE NOT EXISTS (SELECT 1 FROM item_access a WHERE a.item_id = i AND a.who = w)) THEN
    RETURN FALSE;
  END IF;
  IF only_less AND NOT EXISTS (SELECT 1 FROM item_access WHERE item_id = i AND given_by = 'source') THEN
    RETURN FALSE;
  END IF;
  PERFORM source_access (i, ws);
  RETURN TRUE;
END
$$;

REVOKE ALL ON office_limit FROM PUBLIC;

REVOKE EXECUTE ON FUNCTION office_project, office_scope, office_place, office_access FROM PUBLIC;

GRANT EXECUTE ON FUNCTION office_project, office_scope, office_place, office_access TO forge_loader;

GRANT SELECT, INSERT, UPDATE ON office_limit TO forge_loader;
