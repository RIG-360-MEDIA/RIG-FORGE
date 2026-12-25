-- Always the last file. Forge locks every table of its own the same way: without row security, Supabase's public keys
-- could read a table as soon as somebody grants them anything. Forge and the worker sign in as the owner and are not held up.
-- Safe to run again; a new table is locked the next time this runs.
DO $$
DECLARE t record; r text;
BEGIN
  FOR t IN SELECT c.oid::regclass AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relkind = 'r' AND c.relname LIKE 'Coworker%'
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t.name);
    FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
      EXECUTE format('REVOKE ALL ON TABLE %s FROM %I', t.name, r);
    END LOOP;
  END LOOP;
END $$;
