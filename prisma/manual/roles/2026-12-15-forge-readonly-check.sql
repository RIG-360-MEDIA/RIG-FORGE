-- OWN-07 proof queries (read-only; run as the owner role). Never prove read-only by
-- attempting a write. psql "$URL" -X -v ON_ERROR_STOP=1 -f <this file>
\echo '== role attributes'
SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication,
       rolbypassrls, rolconnlimit, rolconfig
  FROM pg_roles WHERE rolname = 'forge_readonly';
\echo '== memberships (expect none)'
SELECT r.rolname AS member_of FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid
 WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = 'forge_readonly');
\echo '== relations (tables, views, matviews, foreign) per schema: select / write (expect write = 0)'
SELECT n.nspname, count(*) AS relations,
       count(*) FILTER (WHERE has_table_privilege('forge_readonly', c.oid, 'SELECT')) AS can_select,
       count(*) FILTER (WHERE has_table_privilege('forge_readonly', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
                           OR has_any_column_privilege('forge_readonly', c.oid, 'INSERT,UPDATE,REFERENCES')) AS can_write
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relkind IN ('r','p','v','m','f') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
 GROUP BY 1
HAVING n.nspname IN ('public','dev_perm')
    OR count(*) FILTER (WHERE has_table_privilege('forge_readonly', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
                           OR has_any_column_privilege('forge_readonly', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')) > 0
 ORDER BY 1;
\echo '== sequences usable or updatable, any schema (expect 0)'
SELECT count(*) FROM pg_class c WHERE c.relkind = 'S'
   AND (has_sequence_privilege('forge_readonly', c.oid, 'USAGE') OR has_sequence_privilege('forge_readonly', c.oid, 'UPDATE'));
\echo '== CREATE on any schema (expect 0); database CREATE (expect f); database TEMP (PUBLIC default, t)'
SELECT count(*) FROM pg_namespace WHERE has_schema_privilege('forge_readonly', oid, 'CREATE');
SELECT has_database_privilege('forge_readonly', current_database(), 'CREATE') AS db_create,
       has_database_privilege('forge_readonly', current_database(), 'TEMP') AS db_temp;
\echo '== SECURITY DEFINER functions it may EXECUTE, per non-system schema (residual if > 0)'
SELECT n.nspname, count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
   AND has_function_privilege('forge_readonly', p.oid, 'EXECUTE')
 GROUP BY 1 ORDER BY 1;
