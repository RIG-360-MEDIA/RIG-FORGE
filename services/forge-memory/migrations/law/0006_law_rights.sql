-- Who may do what in the law library.

-- 13 WHO MAY DO WHAT
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

REVOKE EXECUTE ON FUNCTION approve_version_core, approve_change_core, approve_fact_core, replace_fact_core
  FROM forge_checker;

REVOKE EXECUTE ON FUNCTION get_fact_core FROM forge_chat;

REVOKE EXECUTE ON FUNCTION end_sweep FROM forge_loader;

GRANT EXECUTE ON FUNCTION get_fact, law_on, layers_at TO forge_chat;

GRANT SELECT ON coverage TO forge_chat;

GRANT EXECUTE ON FUNCTION due_sites, end_check, add_file, due_files, add_place, add_place_link TO forge_loader;

GRANT SELECT ON law_site, found, found_file TO forge_loader;

GRANT EXECUTE ON FUNCTION cited, sort_line TO forge_worker;

GRANT SELECT ON law_event TO forge_worker;

GRANT INSERT (law_id, kind, on_date, how, how_note, clauses, place_id, ends_event, saved, proof_hash,
  proof_page, printed) ON law_event TO forge_worker;

GRANT INSERT ON clause_change TO forge_worker;

GRANT INSERT (source_id, settings, made_by) ON site_reader TO forge_worker;

GRANT SELECT ON law, found TO forge_worker;

GRANT EXECUTE ON FUNCTION tests_ok TO forge_tester;

GRANT EXECUTE ON FUNCTION approve_event, drop_event, approve_version, approve_change, approve_fact,
  replace_fact, changes_done, add_site, set_rights, pause_site, approve_reader, confirm_first,
  accept_new_layout, hand_check, add_law, mend_law, link_change, link_place, name_dept, set_over,
  sign_status, take_back, set_law, hold_law, sign_list, seen_changed_file, other_is_right, law_on, layers_at TO
  forge_checker;

GRANT SELECT ON law_alarm, coverage, law, law_event, law_site, site_check, found, found_title, found_file,
  possible_double, law_status, law_changes, law_over TO forge_checker;

CREATE INDEX ON law_changes (main_law);

CREATE INDEX ON law_over (lower_law);

CREATE INDEX ON law_status (law_id);

CREATE INDEX IF NOT EXISTS clause_change_law ON clause_change (law_item);

CREATE INDEX IF NOT EXISTS item_version_hash ON item_version (hash);

CREATE INDEX ON law_site (place_id);

GRANT EXECUTE ON FUNCTION not_simple, history_mark, all_changes TO forge_checker, forge_chat;
