-- Which project a file belongs to. The list of projects comes from the app. A tie that is only a guess helps the search, and is never shown as a fact.
-- A file may belong to several projects or to none ("office general"). Where folder, client, address and title block disagree, a person decides once per folder.

CREATE TABLE office_app_project (
  thing_id bigint PRIMARY KEY REFERENCES thing ON DELETE CASCADE,
  data jsonb NOT NULL,
  listed boolean NOT NULL DEFAULT TRUE
);

CREATE TABLE office_item_project (
  item_id bigint NOT NULL REFERENCES item ON DELETE CASCADE,
  thing_id bigint NOT NULL REFERENCES thing ON DELETE CASCADE,
  source text NOT NULL,
  sure real NOT NULL CHECK (sure BETWEEN 0 AND 1),
  PRIMARY KEY (item_id, thing_id)
);

CREATE TABLE office_decision (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  folder text NOT NULL UNIQUE,
  candidates jsonb NOT NULL,  -- app ref -> how many files speak for it
  files int NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'answered', 'gone')),
  answer jsonb,  -- {"refs": [...]} (none: office general) or {"by_file": true}
  answered_by text,
  answered_at timestamptz
);

-- The whole list of the app. Projects that are no longer in it stay, marked, and tie nothing new.
CREATE FUNCTION app_projects_load (projects jsonb)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  p jsonb;
  t bigint;
  seen bigint[] := '{}';
  ws text[];
BEGIN
  FOR p IN SELECT * FROM jsonb_array_elements(projects) LOOP
    IF p ->> 'ref' NOT LIKE 'app:%' THEN
      RAISE EXCEPTION 'a project of the app needs a ref like app:1';
    END IF;
    INSERT INTO thing (kind, name, app_ref) VALUES ('project', p ->> 'name', p ->> 'ref')
    ON CONFLICT (app_ref) DO UPDATE SET name = excluded.name WHERE thing.name <> excluded.name;
    SELECT id INTO STRICT t FROM thing WHERE app_ref = p ->> 'ref';
    INSERT INTO office_app_project (thing_id, data) VALUES (t, p) ON CONFLICT (thing_id) DO UPDATE SET data = excluded.data, listed = TRUE;
    ws := ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'who', '[]')));
    DELETE FROM thing_access WHERE thing_id = t AND given_by = 'app' AND NOT who = ANY (ws);
    INSERT INTO thing_access (thing_id, who, allow, given_by) SELECT t, w, TRUE, 'app' FROM unnest(ws) w ON CONFLICT DO NOTHING;
    seen := seen || t;
  END LOOP;
  UPDATE office_app_project SET listed = FALSE WHERE NOT thing_id = ANY (seen);
  RETURN cardinality(seen);
END
$$;

CREATE FUNCTION app_projects_kept ()
  RETURNS TABLE (data jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT a.data FROM office_app_project a WHERE a.listed ORDER BY a.thing_id
$$;

-- All ties of one file, [{"ref", "source", "sure"}]. Only the ties made here are taken away; a folder named in the drive rules stays.
CREATE FUNCTION office_tie (i bigint, ties jsonb)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  before jsonb;
  after jsonb;
BEGIN
  IF NOT office_alive (i) THEN
    RETURN FALSE;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_array(thing_id, sure >= 0.8) ORDER BY thing_id), '[]') INTO before FROM office_item_project WHERE item_id = i;
  DELETE FROM item_scope s USING office_item_project o WHERE o.item_id = i AND s.item_id = i AND s.thing_id = o.thing_id;
  DELETE FROM office_item_project WHERE item_id = i;
  INSERT INTO office_item_project (item_id, thing_id, source, sure)
  SELECT i, t.id, x ->> 'source', (x ->> 'sure')::real FROM jsonb_array_elements(ties) x JOIN thing t ON t.app_ref = x ->> 'ref' AND t.kind = 'project'
  ON CONFLICT DO NOTHING;
  INSERT INTO item_scope (item_id, thing_id) SELECT item_id, thing_id FROM office_item_project WHERE item_id = i AND sure >= 0.8 ON CONFLICT DO NOTHING;
  SELECT coalesce(jsonb_agg(jsonb_build_array(thing_id, sure >= 0.8) ORDER BY thing_id), '[]') INTO after FROM office_item_project WHERE item_id = i;
  IF before <> after THEN
    PERFORM index_again(ARRAY(SELECT hash FROM item_version WHERE item_id = i), 'project');
    RETURN TRUE;
  END IF;
  RETURN FALSE;
END
$$;

-- The folders a person has to decide about, as of now. What a person has answered stays.
CREATE FUNCTION decisions_write (folders jsonb)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  INSERT INTO office_decision (folder, candidates, files)
  SELECT f ->> 'folder', f -> 'candidates', (f ->> 'files')::int FROM jsonb_array_elements(folders) f
  ON CONFLICT (folder) DO UPDATE SET candidates = excluded.candidates, files = excluded.files,
    state = CASE WHEN office_decision.state = 'answered' THEN 'answered' ELSE 'open' END;
  UPDATE office_decision SET state = 'gone' WHERE state = 'open' AND NOT folder IN (SELECT f ->> 'folder' FROM jsonb_array_elements(folders) f);
  RETURN (SELECT count(*) FROM office_decision WHERE state = 'open');
END
$$;

CREATE FUNCTION decision_answers ()
  RETURNS TABLE (folder text, answer jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT d.folder, d.answer FROM office_decision d WHERE d.state = 'answered'
$$;

-- The list for the person who decides: folders and their projects. Folder names are office words, so only a checker sees it.
CREATE FUNCTION decisions_open (pass text)
  RETURNS TABLE (id bigint, folder text, candidates jsonb, files int)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  PERFORM checker (pass);
  RETURN QUERY SELECT d.id, d.folder, d.candidates, d.files FROM office_decision d WHERE d.state = 'open' ORDER BY d.files DESC, d.folder;
END
$$;

CREATE FUNCTION decide (pass text, one bigint, said jsonb)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  u text := checker (pass);
BEGIN
  IF NOT (said = '{"by_file": true}'::jsonb OR (jsonb_typeof(said -> 'refs') = 'array' AND said - 'refs' = '{}'::jsonb)) THEN
    RAISE EXCEPTION 'say {"refs": [...]} or {"by_file": true}';
  END IF;
  UPDATE office_decision SET state = 'answered', answer = said, answered_by = u, answered_at = now() WHERE id = one;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no such folder';
  END IF;
  INSERT INTO review (what, what_id, decision, who) VALUES ('project_folder', one, 'answered', u);
END
$$;

-- Files of the app's listed projects, for the model to read where their folder said nothing.
CREATE FUNCTION ai_app_items ()
  RETURNS TABLE (item_id bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT DISTINCT o.item_id FROM office_item_project o JOIN office_app_project p ON p.thing_id = o.thing_id AND p.listed WHERE o.sure >= 0.8
$$;

REVOKE ALL ON office_app_project, office_item_project, office_decision FROM PUBLIC;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app_projects_load TO forge_loader;

GRANT EXECUTE ON FUNCTION app_projects_kept, office_tie, decisions_write, decision_answers TO forge_worker;

GRANT EXECUTE ON FUNCTION ai_app_items TO forge_worker;

GRANT EXECUTE ON FUNCTION decisions_open, decide TO forge_checker;
