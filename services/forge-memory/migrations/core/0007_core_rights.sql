-- Who may do what in the core tables. The group roles are made by the runner, once per server.

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION get_pieces, get_fact, get_readings, find_items, find_rows, get_grid, get_card TO forge_chat;

GRANT EXECUTE ON FUNCTION make_pass, set_access, save_answer, save_feedback TO forge_app;

-- the app server signs passes; it cannot read the secret or any file text
GRANT INSERT ON original, item, item_version, item_place, item_scope, clause_change TO forge_loader;

GRANT SELECT ON original, item, item_version, item_place, item_type, prop_def, source TO forge_loader;

GRANT UPDATE (title, details) ON item TO forge_loader;

GRANT EXECUTE ON FUNCTION end_sweep, source_access, still_ok TO forge_loader;

GRANT INSERT ON reading, piece, piece_place, page, grid, grid_col, grid_cell, recipe, card, VIEW, refers,
  fact, fact_condition TO forge_worker;

GRANT SELECT ON original, reading, piece, piece_place, page, grid, grid_col, grid_cell, recipe, card, VIEW,
  item, item_version, index_job, fact, step_def TO forge_worker;

GRANT UPDATE (done_at, tries) ON index_job TO forge_worker;

GRANT EXECUTE ON FUNCTION take_work, still_working, finish_work, use_reading, numbers, search_confirms,
  still_ok TO forge_worker;

GRANT INSERT (name, search_model, made_from) ON index_build TO forge_worker;

GRANT INSERT ON library_seen TO forge_worker;

GRANT SELECT ON test_question, question_set, question_in, index_build TO forge_tester;

GRANT INSERT ON test_run, test_result TO forge_tester;

GRANT SELECT ON test_run TO forge_tester;

GRANT EXECUTE ON FUNCTION replace_fact, try_again, approve_fact, approve_version, approve_change,
  allow_sweep, go_live, go_back, erase_item TO forge_checker;

GRANT SELECT ON control_room TO forge_checker;
